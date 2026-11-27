import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { BLUE, decode, PHASE_GOAL, RED, type MatchSummary, type ServerMessage } from '@hyperhax/shared';
import { Conn } from '../src/conn';
import { Room } from '../src/room';
import { ProfileStore, START_RATING } from '../src/store';

function player(store: ProfileStore, name: string) {
  const sent: ServerMessage[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (d: Uint8Array) => sent.push(decode<ServerMessage>(d)) };
  const c = new Conn(ws as unknown as WebSocket);
  c.name = name;
  c.profile = store.login(`token-${name}-0123456789`, name, '');
  return { c, sent };
}

function setup() {
  const store = new ProfileStore(join(mkdtempSync(join(tmpdir(), 'hyperhax-')), 'profiles.json'));
  const room = new Room('abcd', 'Cup', '', 4, store, () => {});
  const alice = player(store, 'Alice');
  const bob = player(store, 'Bob');
  room.join(alice.c, RED);
  room.join(bob.c, BLUE);
  return { store, room, alice, bob };
}

/** Ends the running game with the given score and runs the room until the next game starts or the match ends. */
function finishGame(room: Room, red: number, blue: number) {
  const sim = room.sim!;
  sim.red = red;
  sim.blue = blue;
  sim.time = 60;
  sim.phase = PHASE_GOAL;
  sim.timer = 1;
  for (let i = 0; i < 2000 && room.sim === sim; i++) room.tick(false);
  expect(room.sim).not.toBe(sim);
}

const summaryOf = (sent: ServerMessage[]) => (sent.find((m) => m.t === 'matchEnd') as { summary: MatchSummary } | undefined)?.summary;

describe('best of 3', () => {
  it('plays games to 10 with a side switch, then a decider to 5, rated as one match', () => {
    const { store, room, alice, bob } = setup();
    expect(room.bestOf3).toBe(true);
    room.start();
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 10, timeLimit: 10 });
    expect(room.state().series).toEqual({ game: 1, red: 0, blue: 0 });

    // Alice (red) wins game 1; the teams switch colors, and so sides.
    finishGame(room, 10, 4);
    expect(room.teams.get(alice.c.id)).toBe(BLUE);
    expect(room.teams.get(bob.c.id)).toBe(RED);
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 10, timeLimit: 10 });
    expect(room.state().series).toEqual({ game: 2, red: 0, blue: 1 });
    expect(summaryOf(alice.sent)).toBeUndefined();

    // Bob (now red) wins game 2: decider to 5 goals or 5 minutes, sides switched back.
    finishGame(room, 10, 8);
    expect(room.teams.get(alice.c.id)).toBe(RED);
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 5, timeLimit: 5 });
    expect(room.state().series).toEqual({ game: 3, red: 1, blue: 1 });

    // Alice wins the decider.
    finishGame(room, 5, 2);
    expect(room.sim).toBeNull();
    expect(room.state().series).toBeNull();
    const s = summaryOf(alice.sent)!;
    expect(s).toMatchObject({ red: 2, blue: 1, winner: RED, rated: true, duration: 180 });
    expect(s.games).toEqual([
      { red: 10, blue: 4 },
      { red: 8, blue: 10 },
      { red: 5, blue: 2 },
    ]);
    // One rated match: 2-1 between equal ratings moves 16 points.
    expect(s.players.find((p) => p.name === 'Alice')).toMatchObject({ team: RED, ratingAfter: START_RATING + 16 });
    expect(store.get(alice.c.profile!.id)).toMatchObject({ games: 1, wins: 1 });
    expect(store.get(bob.c.profile!.id)).toMatchObject({ games: 1, losses: 1, rating: START_RATING - 16 });
  });

  it('a 2-0 sweep moves ratings more than 2-1, and is shown in the final colors', () => {
    const { store, room, alice, bob } = setup();
    room.start();
    finishGame(room, 10, 3);
    // Alice is blue now and wins again.
    finishGame(room, 6, 10);
    expect(room.sim).toBeNull();
    const s = summaryOf(alice.sent)!;
    expect(s).toMatchObject({ red: 0, blue: 2, winner: BLUE });
    expect(s.games).toEqual([
      { red: 3, blue: 10 },
      { red: 6, blue: 10 },
    ]);
    expect(s.players.find((p) => p.name === 'Alice')!.team).toBe(BLUE);
    expect(store.get(alice.c.profile!.id)!.rating).toBe(START_RATING + 24);
    expect(store.get(bob.c.profile!.id)!.rating).toBe(START_RATING - 24);
  });

  it('uses the limits the admin picked for the games and the decider', () => {
    const { room } = setup();
    room.updateSettings({ scoreLimit: 7, timeLimit: 6, deciderScoreLimit: 3, deciderTimeLimit: 2 });
    room.start();
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 7, timeLimit: 6 });
    finishGame(room, 7, 1);
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 7, timeLimit: 6 });
    finishGame(room, 7, 2);
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 3, timeLimit: 2 });
  });

  it('stopping a series midway rates nothing; a single game still works when turned off', () => {
    const { store, room, alice } = setup();
    room.start();
    finishGame(room, 10, 0);
    room.stop();
    expect(room.state().series).toBeNull();
    expect(store.get(alice.c.profile!.id)!.games).toBe(0);

    room.updateSettings({ scoreLimit: 3, timeLimit: 3 }, undefined, undefined, false);
    room.start();
    expect(room.state().series).toBeNull();
    expect(room.sim!.settings).toMatchObject({ scoreLimit: 3, timeLimit: 3 });
    finishGame(room, 3, 1);
    expect(room.sim).toBeNull();
    expect(summaryOf(alice.sent)).toMatchObject({ games: null, red: 3, blue: 1 });
  });
});
