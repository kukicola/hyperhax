import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CareerStats, ProfileSummary } from '@hyperhax/shared';

export const START_RATING = 1000;
/** How much one match can move a rating. */
const K_FACTOR = 32;

interface StoredProfile extends ProfileSummary {
  tokenHash: string;
  created: number;
  lastSeen: number;
}

interface FileShape {
  version: 1;
  profiles: StoredProfile[];
}

export interface MatchResult {
  winner: 1 | 2;
  /** Players on a team when the match ended, with their team. */
  teams: { profileId: string; team: 1 | 2 }[];
  /** Per-profile totals to add to careers (anyone who played, including leavers). */
  stats: Map<string, Partial<CareerStats>>;
  mvp: string | null;
}

const emptyCareer = (): CareerStats => ({ games: 0, wins: 0, losses: 0, goals: 0, assists: 0, ownGoals: 0, saves: 0, shots: 0, mvps: 0 });

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Persistent player profiles in a JSON file. Small scale (a group of friends), so no database. */
export class ProfileStore {
  private byId = new Map<string, StoredProfile>();
  private byToken = new Map<string, StoredProfile>();
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8')) as FileShape;
        for (const p of data.profiles ?? []) this.index({ ...emptyCareer(), ...p });
      } catch (e) {
        console.error(`Could not read ${file}, starting with no profiles`, e);
      }
    }
  }

  private index(p: StoredProfile): void {
    this.byId.set(p.id, p);
    this.byToken.set(p.tokenHash, p);
  }

  /** Profile for a browser token, created on first sight. The name and avatar follow the latest used. */
  login(token: string, name: string, avatar: string): ProfileSummary {
    const tokenHash = hashToken(token);
    let p = this.byToken.get(tokenHash);
    if (!p) {
      let id: string;
      do id = randomBytes(4).toString('hex');
      while (this.byId.has(id));
      p = { id, tokenHash, name, avatar, rating: START_RATING, created: Date.now(), lastSeen: Date.now(), ...emptyCareer() };
      this.index(p);
    }
    p.name = name;
    p.avatar = avatar;
    p.lastSeen = Date.now();
    this.scheduleSave();
    return this.summary(p);
  }

  get(id: string): ProfileSummary | undefined {
    const p = this.byId.get(id);
    return p && this.summary(p);
  }

  rating(id: string): number {
    return this.byId.get(id)?.rating ?? START_RATING;
  }

  leaderboard(limit = 50): ProfileSummary[] {
    return [...this.byId.values()]
      .filter((p) => p.games > 0)
      .sort((a, b) => b.rating - a.rating || b.wins - a.wins)
      .slice(0, limit)
      .map((p) => this.summary(p));
  }

  /**
   * Elo with team averages: each player's change depends on how their team's average rating
   * compared with the other team's. Returns the new ratings.
   */
  applyMatch(result: MatchResult, rated: boolean): Map<string, { before: number; after: number }> {
    const changes = new Map<string, { before: number; after: number }>();
    for (const [id, add] of rated ? result.stats : []) {
      const p = this.byId.get(id);
      if (!p) continue;
      for (const key of Object.keys(add) as (keyof CareerStats)[]) p[key] += add[key] ?? 0;
    }
    const avg = (team: 1 | 2) => {
      const r = result.teams.filter((t) => t.team === team).map((t) => this.rating(t.profileId));
      return r.length ? r.reduce((a, b) => a + b, 0) / r.length : START_RATING;
    };
    const red = avg(1);
    const blue = avg(2);
    for (const { profileId, team } of result.teams) {
      const p = this.byId.get(profileId);
      if (!p) continue;
      const before = p.rating;
      if (rated) {
        const own = team === 1 ? red : blue;
        const other = team === 1 ? blue : red;
        const expected = 1 / (1 + 10 ** ((other - own) / 400));
        const won = team === result.winner;
        p.rating = Math.round(p.rating + K_FACTOR * ((won ? 1 : 0) - expected));
        p.games++;
        if (won) p.wins++;
        else p.losses++;
        if (result.mvp === profileId) p.mvps++;
      }
      changes.set(profileId, { before, after: p.rating });
    }
    this.scheduleSave();
    return changes;
  }

  /** Adds profiles from another server, skipping identities already known here. Returns how many were added. */
  importProfiles(profiles: unknown[]): number {
    let added = 0;
    for (const raw of profiles) {
      const p = raw as StoredProfile;
      if (typeof p?.id !== 'string' || typeof p.tokenHash !== 'string' || typeof p.rating !== 'number') continue;
      if (this.byToken.has(p.tokenHash) || this.byId.has(p.id)) continue;
      this.index({ ...emptyCareer(), ...p });
      added++;
    }
    this.scheduleSave();
    return added;
  }

  private summary(p: StoredProfile): ProfileSummary {
    const { id, name, avatar, rating, games, wins, losses, goals, assists, ownGoals, saves, shots, mvps } = p;
    return { id, name, avatar, rating, games, wins, losses, goals, assists, ownGoals, saves, shots, mvps };
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 2000);
  }

  /** Writes to a temp file and renames it, so a crash never leaves a half-written file. */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const data: FileShape = { version: 1, profiles: [...this.byId.values()] };
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, this.file);
  }
}
