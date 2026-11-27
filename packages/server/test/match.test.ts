import type { ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  BLUE,
  decode,
  encode,
  INPUT_DOWN,
  INPUT_KICK,
  INPUT_RIGHT,
  PLAYER_FIELDS,
  PROTOCOL_VERSION,
  RED,
  type ClientMessage,
  type ServerMessage,
  type Snapshot,
} from '@hyperhax/shared';
import { spawnServer, stopServer as stopChild } from './spawnServer';

const PORT = 19000 + Math.floor(Math.random() * 1000);
const DATA_DIR = mkdtempSync(join(tmpdir(), 'hyperhax-data-'));
let server: ChildProcess | null = null;

async function startServer(): Promise<void> {
  server = await spawnServer({ PORT: String(PORT), DATA_DIR });
}

async function stopServer(): Promise<void> {
  const s = server;
  server = null;
  // The server saves profiles on SIGTERM.
  await stopChild(s);
}

class Client {
  ws: WebSocket;
  msgs: ServerMessage[] = [];
  id = 0;
  private opened: Promise<void>;
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.opened = new Promise<void>((r) => this.ws.once('open', () => r()));
    this.ws.on('message', (d) => this.msgs.push(decode<ServerMessage>(d as Buffer)));
  }
  async open(name: string, token: string) {
    await this.opened;
    this.id = (await this.wait('welcome')).id;
    this.send({ t: 'hello', v: PROTOCOL_VERSION, name, avatar: '', token });
    return (await this.wait('me')).profile;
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
  latestSnapshot(): Snapshot | null {
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i];
      if (m.t === 's') return decode<Snapshot>(m.s);
    }
    return null;
  }
}

afterAll(async () => {
  await stopServer();
});

describe('a full match', () => {
  it('ends with stats and ratings, which survive a restart; rejoin recreates the room', async () => {
    await startServer();
    const alice = new Client();
    const bob = new Client();
    const aliceProfile = await alice.open('Alice', 'alice-token-0123456789');
    await bob.open('Bob', 'bob-token-0123456789ab');
    expect(aliceProfile.rating).toBe(1000);

    alice.send({ t: 'createRoom', name: 'Cup', password: '', maxPlayers: 4 });
    const roomId = (await alice.wait('joined')).room.id;
    bob.send({ t: 'joinRoom', id: roomId, password: '' });
    await bob.wait('joined');
    alice.send({ t: 'settings', settings: { scoreLimit: 1, timeLimit: 0 }, bestOf3: false });
    alice.send({ t: 'setTeam', id: alice.id, team: RED });
    alice.send({ t: 'setTeam', id: bob.id, team: BLUE });
    await alice.wait('room', (m) => m.room.players.filter((p) => p.team !== 0).length === 2 && m.room.settings.scoreLimit === 1 && !m.room.bestOf3);
    alice.send({ t: 'start' });
    await alice.wait('gameStart');

    // Alice runs at the ball charging a full shot and releases next to it; Bob steps out of the way.
    let seq = 0;
    let released = false;
    const drive = setInterval(() => {
      seq++;
      const snap = alice.latestSnapshot();
      if (snap) {
        const o = Array.from({ length: snap.players.length / PLAYER_FIELDS }, (_, i) => i * PLAYER_FIELDS).find((i) => snap.players[i] === alice.id);
        if (o !== undefined && snap.discs[0] - snap.players[o + 2] < 26) released = true;
      }
      alice.send({ t: 'i', s: seq, b: INPUT_RIGHT | (released ? 0 : INPUT_KICK) });
      bob.send({ t: 'i', s: seq, b: INPUT_DOWN });
    }, 16);
    const end = await alice.wait('matchEnd', () => true, 15000);
    clearInterval(drive);

    const s = end.summary;
    expect(s).toMatchObject({ red: 1, blue: 0, winner: RED, ranked: true, rated: true });
    const a = s.players.find((p) => p.name === 'Alice')!;
    expect(a).toMatchObject({ goals: 1, mvp: true, ratingBefore: 1000, ratingAfter: 1016 });
    expect(a.shotsOnTarget).toBeGreaterThanOrEqual(1);
    expect(a.fastestShot).toBeGreaterThan(50);
    expect(s.players.find((p) => p.name === 'Bob')!.ratingAfter).toBe(984);
    expect((await alice.wait('me', (m) => m.profile.games === 1)).profile.rating).toBe(1016);
    alice.send({ t: 'leaderboard' });
    expect((await alice.wait('leaderboard')).entries.map((e) => e.name)).toEqual(['Alice', 'Bob']);
    alice.ws.close();
    bob.ws.close();

    // Restart: profiles are kept, the room is gone and comes back on rejoin.
    await stopServer();
    await startServer();
    const back = new Client();
    const profile = await back.open('Alice', 'alice-token-0123456789');
    expect(profile).toMatchObject({ id: aliceProfile.id, rating: 1016, wins: 1, goals: 1 });
    back.send({ t: 'rejoin', id: roomId, name: 'Cup', password: '', team: RED });
    const rejoined = await back.wait('joined');
    expect(rejoined.room).toMatchObject({ id: roomId, name: 'Cup', adminId: back.id });
    expect(rejoined.room.players.find((p) => p.id === back.id)!.team).toBe(RED);
    back.ws.close();
  }, 40000);

  it('a rejoin takes over the seat of a connection the server still thinks is alive', async () => {
    await stopServer();
    await startServer();
    const old = new Client();
    const bob = new Client();
    await old.open('Alice', 'alice-token-0123456789');
    await bob.open('Bob', 'bob-token-0123456789ab');
    old.send({ t: 'createRoom', name: 'Duel', password: '', maxPlayers: 2 });
    const roomId = (await old.wait('joined')).room.id;
    bob.send({ t: 'joinRoom', id: roomId, password: '' });
    await bob.wait('joined');
    old.send({ t: 'setTeam', id: old.id, team: RED });
    old.send({ t: 'setTeam', id: bob.id, team: BLUE });
    await old.wait('room', (m) => m.room.players.filter((p) => p.team !== 0).length === 2);
    old.send({ t: 'start' });
    await old.wait('gameStart');

    // The old socket is never closed: the server only learns about the move from the rejoin.
    const back = new Client();
    await back.open('Alice', 'alice-token-0123456789');
    back.send({ t: 'rejoin', id: roomId, name: 'Duel', password: '', team: RED });
    expect((await back.wait('welcome')).id).toBe(old.id);
    const { room } = await back.wait('joined');
    expect(room.players.map((p) => p.id).sort()).toEqual([old.id, bob.id].sort());
    expect(room).toMatchObject({ adminId: old.id, playing: true });
    expect(room.players.find((p) => p.id === old.id)!.team).toBe(RED);
    await back.wait('gameStart');

    // The stale connection is out of the room, and closing it changes nothing.
    const moved = (await old.wait('welcome')).id;
    expect(moved).not.toBe(old.id);
    await old.wait('left');
    old.ws.close();
    await new Promise((r) => setTimeout(r, 100));
    back.msgs.length = 0;
    bob.send({ t: 'chat', text: '/help' });
    await bob.wait('chat');
    const snap = await back.wait('s');
    expect(decode<Snapshot>(snap.s).players.length).toBe(2 * PLAYER_FIELDS);
    back.ws.close();
    bob.ws.close();
  }, 20000);
});
