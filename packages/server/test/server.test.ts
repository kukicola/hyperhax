import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { decode, encode, PLAYER_FIELDS, PROTOCOL_VERSION, RED, type ClientMessage, type ServerMessage, type Snapshot } from '@hyperhax/shared';
import { spawnServer, stopServer } from './spawnServer';

const PORT = 18000 + Math.floor(Math.random() * 1000);
let server: ChildProcess | null = null;

class Client {
  ws: WebSocket;
  msgs: ServerMessage[] = [];
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.ws.on('message', (d) => this.msgs.push(decode<ServerMessage>(d as Buffer)));
  }
  open() {
    return new Promise<void>((r) => this.ws.once('open', () => r()));
  }
  send(m: ClientMessage) {
    this.ws.send(encode(m));
  }
  async wait<T extends ServerMessage['t']>(t: T, pred: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true, ms = 3000) {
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
  server = await spawnServer({ PORT: String(PORT), DATA_DIR: mkdtempSync(join(tmpdir(), 'hyperhax-data-')) });
}, 20000);

afterAll(async () => {
  await stopServer(server);
});

describe('server', () => {
  it('runs a room: create, join, start, receive snapshots and apply inputs', async () => {
    const a = new Client();
    const b = new Client();
    await Promise.all([a.open(), b.open()]);
    const idA = (await a.wait('welcome')).id;
    a.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alice', avatar: '9' });
    b.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Bob', avatar: '' });
    await a.wait('rooms');
    a.send({ t: 'createRoom', name: 'Test', password: 'pw', maxPlayers: 4 });
    const joined = await a.wait('joined');
    expect(joined.room.adminId).toBe(idA);

    const rooms = await b.wait('rooms', (m) => m.rooms.length > 0);
    b.send({ t: 'joinRoom', id: rooms.rooms[0].id, password: 'bad' });
    await b.wait('error');
    b.send({ t: 'joinRoom', id: rooms.rooms[0].id, password: 'pw' });
    await b.wait('joined');

    expect(joined.room.ranked).toBe(true);
    a.send({ t: 'settings', settings: {}, ranked: false });
    expect((await b.wait('room', (m) => !m.room.ranked)).room.ranked).toBe(false);

    a.send({ t: 'setTeam', id: idA, team: RED });
    a.send({ t: 'start' });
    await a.wait('gameStart');
    // Ranked cannot be switched during a match.
    a.send({ t: 'settings', settings: {}, ranked: true });
    a.send({ t: 'chat', text: 'after-toggle' });
    await b.wait('chat', (m) => m.text === 'after-toggle');
    expect(b.msgs.filter((m) => m.t === 'room').every((m) => m.t === 'room' && !m.room.ranked)).toBe(true);
    const first = await a.wait('s');
    const s0 = decode<Snapshot>(first.s);
    expect(s0.players.length).toBe(PLAYER_FIELDS);
    const x0 = s0.players[2];

    for (let i = 1; i <= 40; i++) a.send({ t: 'i', s: i, b: 8 /* right */ });
    await a.wait('s', (m) => m.a >= 40, 3000);
    // The last input (right) stays applied while no new input arrives.
    await new Promise((r) => setTimeout(r, 400));
    a.msgs = a.msgs.filter((m) => m.t === 's');
    const later = a.msgs[a.msgs.length - 1] as Extract<ServerMessage, { t: 's' }>;
    const s1 = decode<Snapshot>(later.s);
    expect(s1.players[2]).toBeGreaterThan(x0 + 20);

    // Chat commands: admin-only ones are rejected for others.
    b.send({ t: 'chat', text: '/ball' });
    expect((await b.wait('chat', (m) => m.kind === 'system' && m.text.includes('Only the room admin'))).text).toContain('/ball');
    a.send({ t: 'chat', text: '/ball' });
    await b.wait('chat', (m) => m.text.includes('centre spot'));

    // Non-admins cannot stop the game.
    b.send({ t: 'stop' });
    a.send({ t: 'chat', text: 'hello' });
    const chat = await b.wait('chat', (m) => m.kind === 'chat');
    expect(chat.text).toBe('hello');
    a.send({ t: 'stop' });
    await b.wait('gameStop');
    a.send({ t: 'swapTeams' });
    const swapped = await b.wait('room', (m) => m.room.players.some((p) => p.id === idA && p.team === 2));
    expect(swapped.room.players.find((p) => p.id === idA)!.team).toBe(2);

    // A 120 Hz room steps (and sends snapshots) twice as often.
    a.send({ t: 'settings', settings: { tickRate: 120 } });
    await b.wait('room', (m) => m.room.settings.tickRate === 120);
    a.send({ t: 'start' });
    expect((await b.wait('gameStart')).settings.tickRate).toBe(120);
    await b.wait('s');
    b.msgs = [];
    await new Promise((r) => setTimeout(r, 1000));
    const perSecond = b.msgs.filter((m) => m.t === 's').length;
    expect(perSecond).toBeGreaterThan(100);
    expect(perSecond).toBeLessThan(130);
    a.send({ t: 'stop' });
    await b.wait('gameStop');
    a.ws.close();
    b.ws.close();
  }, 15000);
});
