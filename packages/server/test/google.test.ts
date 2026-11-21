import type { ChildProcess } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { decode, encode, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '@hyperhax/shared';
import { spawnServer, stopServer } from './spawnServer';

const PORT = 20000 + Math.floor(Math.random() * 1000);
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
let keys: Server;
let server: ChildProcess | null = null;

/** An ID token as Google's sign-in button would hand it over. */
function idToken(claims: Record<string, unknown>, key = privateKey): string {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${b64({ iss: 'https://accounts.google.com', aud: CLIENT_ID, iat: now, exp: now + 3600, ...claims })}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const alice = { sub: '1001', email: 'alice@example.com', given_name: 'Alice' };

class Client {
  ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  msgs: ServerMessage[] = [];
  private opened = new Promise<void>((r) => this.ws.once('open', () => r()));
  constructor() {
    this.ws.on('message', (d) => this.msgs.push(decode<ServerMessage>(d as Buffer)));
  }
  async welcome() {
    await this.opened;
    return this.wait('welcome');
  }
  send(m: ClientMessage) {
    this.ws.send(encode(m));
  }
  async wait<T extends ServerMessage['t']>(t: T, pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true, ms = 5000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const i = this.msgs.findIndex((m) => m.t === t && pred(m as Extract<ServerMessage, { t: T }>));
      if (i >= 0) return this.msgs.splice(0, i + 1)[i] as Extract<ServerMessage, { t: T }>;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timeout waiting for ${t}`);
  }
}

beforeAll(async () => {
  keys = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' });
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }));
  });
  await new Promise<void>((r) => keys.listen(0, '127.0.0.1', r));
  const jwks = `http://127.0.0.1:${(keys.address() as AddressInfo).port}/certs`;
  server = await spawnServer({
    PORT: String(PORT),
    DATA_DIR: mkdtempSync(join(tmpdir(), 'hyperhax-data-')),
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_JWKS_URL: jwks,
  });
}, 20000);

afterAll(async () => {
  await stopServer(server);
  keys?.close();
});

describe('Google sign-in', () => {
  it('moves a profile to a new device, which takes over its seat in a room', async () => {
    const laptop = new Client();
    expect((await laptop.welcome()).googleClientId).toBe(CLIENT_ID);
    laptop.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alice', avatar: 'A', token: 'laptop-token-0123456789' });
    const guest = (await laptop.wait('me')).profile;
    expect((await laptop.wait('account')).email).toBeNull();

    laptop.send({ t: 'googleSignIn', credential: idToken(alice), token: 'ignored-the-session-exists' });
    expect((await laptop.wait('me')).profile.id).toBe(guest.id);
    expect(await laptop.wait('account')).toMatchObject({ email: 'alice@example.com', signedIn: true });
    laptop.send({ t: 'createRoom', name: 'Room', password: '', maxPlayers: 4 });
    const room = (await laptop.wait('joined')).room;

    // A phone that never played: sign-in straight from the welcome screen, then hello as usual.
    const phone = new Client();
    await phone.welcome();
    phone.send({ t: 'googleSignIn', credential: idToken(alice), token: 'phone-token-0123456789' });
    expect((await phone.wait('me')).profile).toMatchObject({ id: guest.id, name: 'Alice', avatar: 'A' });
    await phone.wait('account', (m) => m.email === 'alice@example.com');
    phone.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alice', avatar: 'A', token: 'phone-token-0123456789' });
    expect((await phone.wait('me')).profile.id).toBe(guest.id);

    phone.send({ t: 'joinRoom', id: room.id, password: '' });
    const joined = await phone.wait('joined');
    expect(joined.room.players.filter((p) => p.profileId === guest.id)).toHaveLength(1);
    expect((await laptop.wait('left')).reason).toMatch(/another device/);

    // Signing out ends the phone's session only.
    phone.send({ t: 'signOut' });
    await phone.wait('account', (m) => m.email === null);
    phone.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Guest', avatar: '', token: 'phone-token-0123456789' });
    expect((await phone.wait('me')).profile.id).not.toBe(guest.id);

    laptop.ws.close();
    phone.ws.close();
  });

  it('rejects tokens that are forged, for another app or expired', async () => {
    const c = new Client();
    await c.welcome();
    const bad = [
      idToken(alice, stranger),
      idToken({ ...alice, aud: 'someone-else.apps.googleusercontent.com' }),
      idToken({ ...alice, iss: 'https://evil.example.com' }),
      idToken({ ...alice, exp: Math.floor(Date.now() / 1000) - 3600 }),
      'not-a-jwt',
    ];
    for (const credential of bad) {
      c.send({ t: 'googleSignIn', credential, token: 'mallory-token-0123456789' });
      await c.wait('error', (m) => /Google sign-in failed/.test(m.message));
    }
    expect(c.msgs.some((m) => m.t === 'account' || m.t === 'me')).toBe(false);
    c.ws.close();
  });
});
