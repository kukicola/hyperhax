import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProfileStore, START_RATING } from '../src/store';

const file = () => join(mkdtempSync(join(tmpdir(), 'hyperhax-')), 'profiles.json');

describe('profile store', () => {
  it('keeps one profile per token and follows the latest name', () => {
    const s = new ProfileStore(file());
    const a = s.login('token-aaaaaaaaaaaa', 'Alice', 'A');
    const again = s.login('token-aaaaaaaaaaaa', 'Alicia', '1');
    expect(again.id).toBe(a.id);
    expect(again.name).toBe('Alicia');
    expect(s.login('token-bbbbbbbbbbbb', 'Bob', '').id).not.toBe(a.id);
  });

  it('applies Elo by team average and persists across restarts', () => {
    const f = file();
    const s = new ProfileStore(f);
    const a = s.login('token-aaaaaaaaaaaa', 'Alice', '');
    const b = s.login('token-bbbbbbbbbbbb', 'Bob', '');
    const c = s.login('token-cccccccccccc', 'Cleo', '');
    const changes = s.applyMatch(
      {
        winner: 1,
        teams: [
          { profileId: a.id, team: 1 },
          { profileId: b.id, team: 2 },
          { profileId: c.id, team: 2 },
        ],
        stats: new Map([[a.id, { goals: 2, assists: 1 }]]),
        mvp: a.id,
      },
      true,
    );
    // Equal ratings: winner gains half the K factor, losers lose it.
    expect(changes.get(a.id)).toEqual({ before: START_RATING, after: START_RATING + 16 });
    expect(changes.get(b.id)!.after).toBe(START_RATING - 16);
    s.flush();

    const reloaded = new ProfileStore(f);
    const alice = reloaded.get(a.id)!;
    expect(alice).toMatchObject({ rating: START_RATING + 16, games: 1, wins: 1, goals: 2, assists: 1, mvps: 1 });
    expect(reloaded.leaderboard().map((p) => p.name)).toEqual(['Alice', 'Bob', 'Cleo']);
  });

  it('a retiring server cannot overwrite newer data (two servers on one file during a deploy)', () => {
    const f = file();
    const seed = new ProfileStore(f);
    const a = seed.login('token-aaaaaaaaaaaa', 'Alice', '');
    seed.flush();

    const retiring = new ProfileStore(f);
    const current = new ProfileStore(f);
    // The new server records a match and saves it.
    current.applyMatch({ winner: 1, teams: [{ profileId: a.id, team: 1 }], stats: new Map([[a.id, { goals: 2 }]]), mvp: a.id }, true);
    const late = current.login('token-bbbbbbbbbbbb', 'Bob', '');
    current.flush();

    // Without changes of its own, the old server does not touch the file at shutdown...
    retiring.flush();
    expect(new ProfileStore(f).get(a.id)).toMatchObject({ games: 1, goals: 2 });

    // ...and with changes, it merges instead of replacing everything.
    retiring.login('token-cccccccccccc', 'Cleo', '');
    retiring.flush();
    const after = new ProfileStore(f);
    expect(after.get(a.id)).toMatchObject({ games: 1, goals: 2 });
    expect(after.get(late.id)?.name).toBe('Bob');
    expect(after.leaderboard().map((p) => p.name)).toEqual(['Alice']);
  });

  it('does not change anything for unrated matches', () => {
    const s = new ProfileStore(file());
    const a = s.login('token-aaaaaaaaaaaa', 'Alice', '');
    s.applyMatch({ winner: 1, teams: [{ profileId: a.id, team: 1 }], stats: new Map([[a.id, { goals: 3 }]]), mvp: a.id }, false);
    expect(s.get(a.id)).toMatchObject({ rating: START_RATING, games: 0, goals: 0, mvps: 0 });
  });
});
