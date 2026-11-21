import { mkdtempSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProfileStore, SEASON, START_RATING } from '../src/store';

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

  it('a new season clears ratings and stats but keeps players and their sign-ins', () => {
    const f = file();
    const hash = (t: string) => createHash('sha256').update(t).digest('hex');
    const veteran = {
      id: 'bbbb0001', tokenHashes: [hash('token-veteran-00000')], google: { sub: 'g-1', email: 'v@example.com' },
      name: 'Veteran', avatar: 'V', rating: 1234, created: 1, lastSeen: 1, rev: 7, season: SEASON - 1,
      games: 40, wins: 30, losses: 10, goals: 55, assists: 12, ownGoals: 1, saves: 9, shots: 80, mvps: 11,
    };
    writeFileSync(f, JSON.stringify({ version: 1, profiles: [veteran, { ...veteran, id: 'bbbb0002', tokenHashes: [], google: undefined, season: undefined }] }));

    const s = new ProfileStore(f);
    expect(s.get('bbbb0001')).toMatchObject({ name: 'Veteran', avatar: 'V', rating: START_RATING, games: 0, wins: 0, goals: 0, mvps: 0 });
    expect(s.get('bbbb0002')).toMatchObject({ rating: START_RATING, games: 0 });
    expect(s.leaderboard()).toEqual([]);
    expect(s.account('token-veteran-00000')).toBe('v@example.com');
    expect(s.login('token-veteran-00000', 'Veteran', 'V').id).toBe('bbbb0001');

    // Saved right away, and only once: a match in the new season survives the next restart.
    s.applyMatch({ winner: 1, teams: [{ profileId: 'bbbb0001', team: 1 }], stats: new Map(), mvp: null }, true);
    s.flush();
    expect(new ProfileStore(f).get('bbbb0001')).toMatchObject({ games: 1, wins: 1 });
  });

  it('does not change anything for unrated matches', () => {
    const s = new ProfileStore(file());
    const a = s.login('token-aaaaaaaaaaaa', 'Alice', '');
    s.applyMatch({ winner: 1, teams: [{ profileId: a.id, team: 1 }], stats: new Map([[a.id, { goals: 3 }]]), mvp: a.id }, false);
    expect(s.get(a.id)).toMatchObject({ rating: START_RATING, games: 0, goals: 0, mvps: 0 });
  });

  describe('Google accounts', () => {
    const alice = { sub: 'google-alice', email: 'alice@example.com', name: 'Alice G' };
    const win = (s: ProfileStore, id: string) =>
      s.applyMatch({ winner: 1, teams: [{ profileId: id, team: 1 }], stats: new Map([[id, { goals: 1 }]]), mvp: null }, true);

    it('the first sign-in keeps the browser profile, other devices then share it', () => {
      const s = new ProfileStore(file());
      const laptop = s.login('token-laptop-000000', 'Alice', 'A');
      win(s, laptop.id);
      expect(s.account('token-laptop-000000')).toBeNull();

      const linked = s.signInWithGoogle('token-laptop-000000', alice);
      expect(linked).toMatchObject({ id: laptop.id, name: 'Alice', games: 1 });
      expect(s.account('token-laptop-000000')).toBe('alice@example.com');

      // A fresh phone signs in before it ever had a profile of its own.
      const phone = s.signInWithGoogle('token-phone-0000000', alice);
      expect(phone).toMatchObject({ id: laptop.id, name: 'Alice', avatar: 'A', games: 1 });
      expect(s.login('token-phone-0000000', 'Alice', 'A').id).toBe(laptop.id);
    });

    it('merges a guest profile into the account, keeping the rating of the one with more games', () => {
      const s = new ProfileStore(file());
      const main = s.login('token-laptop-000000', 'Alice', '');
      for (let i = 0; i < 3; i++) win(s, main.id);
      s.signInWithGoogle('token-laptop-000000', alice);
      const guest = s.login('token-tablet-000000', 'Ali', '');
      win(s, guest.id);

      const merged = s.signInWithGoogle('token-tablet-000000', alice);
      expect(merged).toMatchObject({ id: main.id, games: 4, wins: 4, goals: 4, rating: s.get(main.id)!.rating });
      expect(s.get(guest.id)).toBeUndefined();
      expect(s.leaderboard().map((p) => p.id)).toEqual([main.id]);

      // Merging the other way round: the guest has more games, so its rating wins.
      const t = new ProfileStore(file());
      const fresh = t.login('token-new-00000000', 'Bob', '');
      t.signInWithGoogle('token-new-00000000', { sub: 'google-bob', email: 'bob@example.com', name: 'Bob' });
      const veteran = t.login('token-old-00000000', 'Bob', '');
      win(t, veteran.id);
      win(t, veteran.id);
      const rating = t.get(veteran.id)!.rating;
      expect(t.signInWithGoogle('token-old-00000000', { sub: 'google-bob', email: 'bob@example.com', name: 'Bob' })).toMatchObject({ id: fresh.id, rating, games: 2 });
    });

    it('a browser switching Google accounts moves to the other profile without merging', () => {
      const s = new ProfileStore(file());
      const a = s.signInWithGoogle('token-shared-000000', alice);
      const b = s.signInWithGoogle('token-shared-000000', { sub: 'google-bob', email: 'bob@example.com', name: 'A very long Google name' });
      expect(b.id).not.toBe(a.id);
      expect(b.name).toBe('A very long Google n');
      expect(s.get(a.id)).toBeDefined();
      expect(s.signInWithGoogle('token-other-0000000', alice).id).toBe(a.id);
    });

    it('signing out ends only that browser session', () => {
      const s = new ProfileStore(file());
      const a = s.signInWithGoogle('token-laptop-000000', alice);
      s.signInWithGoogle('token-phone-0000000', alice);
      s.signOut('token-phone-0000000');
      expect(s.account('token-phone-0000000')).toBeNull();
      expect(s.login('token-phone-0000000', 'Guest', '').id).not.toBe(a.id);
      expect(s.login('token-laptop-000000', 'Alice', '').id).toBe(a.id);
    });

    it('persists accounts, reads old single-token files and never brings back merged profiles', () => {
      const f = file();
      const hash = (t: string) => createHash('sha256').update(t).digest('hex');
      const old = { id: 'aaaa0001', tokenHash: hash('token-legacy-000000'), name: 'Old', avatar: '', rating: 1100, created: 1, lastSeen: 1, rev: 3, season: SEASON, games: 5 };
      const guest = { ...old, id: 'aaaa0002', tokenHash: hash('token-guest-0000000'), name: 'Guest', rating: 990, games: 1 };
      writeFileSync(f, JSON.stringify({ version: 1, profiles: [old, guest] }));

      const s = new ProfileStore(f);
      expect(s.login('token-legacy-000000', 'Old', '').id).toBe('aaaa0001');
      s.signInWithGoogle('token-legacy-000000', alice);
      expect(s.signInWithGoogle('token-guest-0000000', alice)).toMatchObject({ id: 'aaaa0001', games: 6, rating: 1100 });
      s.flush();

      const reloaded = new ProfileStore(f);
      expect(reloaded.get('aaaa0002')).toBeUndefined();
      expect(reloaded.account('token-guest-0000000')).toBe('alice@example.com');
      expect(reloaded.signInWithGoogle('token-another-00000', alice).id).toBe('aaaa0001');
    });
  });
});
