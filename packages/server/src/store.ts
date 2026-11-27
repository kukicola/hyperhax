import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { MAX_NAME, type CareerStats, type ProfileSummary } from '@hyperhax/shared';
import type { GoogleIdentity } from './google';

export const START_RATING = 1000;
/**
 * Raise this to clear the ranking: on the next start every profile from an earlier season goes
 * back to the starting rating with empty career stats. Names, avatars and sign-ins stay.
 * 2: cleared after Google sign-in arrived (November 2026).
 */
export const SEASON = 2;
/** How much one match can move a rating. */
const K_FACTOR = 32;
/** A best-of-3 won 2-0 moves ratings this much more than one won 2-1. */
export const SWEEP_WEIGHT = 1.5;

/** Weight of a series result on ratings: a sweep counts more than a win in the decider. */
export const seriesWeight = (loserWins: number): number => (loserWins === 0 ? SWEEP_WEIGHT : 1);

interface StoredProfile extends ProfileSummary {
  /** Hashes of the session tokens of every browser signed in to this profile. */
  tokenHashes: string[];
  /** The Google account the profile belongs to; without one it lives only in one browser. */
  google?: { sub: string; email: string };
  created: number;
  lastSeen: number;
  /** The ranking season the rating and stats belong to (missing: season 1). */
  season?: number;
  /** Goes up with every change; decides which copy wins when two servers share the file. */
  rev: number;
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
  /** Multiplies the rating change (see seriesWeight); 1 when missing. */
  weight?: number;
}

const emptyCareer = (): CareerStats => ({ games: 0, wins: 0, losses: 0, goals: 0, assists: 0, ownGoals: 0, saves: 0, shots: 0, mvps: 0 });
const CAREER_KEYS = Object.keys(emptyCareer()) as (keyof CareerStats)[];

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Persistent player profiles in a JSON file. Small scale (a group of friends), so no database. */
export class ProfileStore {
  private byId = new Map<string, StoredProfile>();
  private byToken = new Map<string, StoredProfile>();
  private byGoogle = new Map<string, StoredProfile>();
  /** Profiles merged into another one; never brought back from the file. */
  private removed = new Set<string>();
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(private readonly file: string) {
    for (const p of this.readFile()) this.index(p);
    if (this.dirty) this.scheduleSave();
  }

  private readFile(): StoredProfile[] {
    if (!existsSync(this.file)) return [];
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as FileShape;
      return (data.profiles ?? []).map((p) => {
        // Before Google sign-in, a profile had exactly one browser token.
        const { tokenHash, ...rest } = p as StoredProfile & { tokenHash?: string };
        const profile = { ...emptyCareer(), ...rest, tokenHashes: rest.tokenHashes ?? (tokenHash ? [tokenHash] : []), rev: p.rev ?? 0 };
        if ((profile.season ?? 1) < SEASON) {
          Object.assign(profile, emptyCareer(), { rating: START_RATING, season: SEASON, rev: profile.rev + 1 });
          this.dirty = true;
        }
        return profile;
      });
    } catch (e) {
      console.error(`Could not read ${this.file}`, e);
      return [];
    }
  }

  private index(p: StoredProfile): void {
    const old = this.byId.get(p.id);
    if (old) this.unindex(old);
    this.byId.set(p.id, p);
    for (const h of p.tokenHashes) this.byToken.set(h, p);
    if (p.google) this.byGoogle.set(p.google.sub, p);
  }

  private unindex(p: StoredProfile): void {
    this.byId.delete(p.id);
    for (const h of p.tokenHashes) if (this.byToken.get(h) === p) this.byToken.delete(h);
    if (p.google && this.byGoogle.get(p.google.sub) === p) this.byGoogle.delete(p.google.sub);
  }

  private create(fields: Pick<StoredProfile, 'name' | 'avatar' | 'tokenHashes' | 'google'>): StoredProfile {
    let id: string;
    do id = randomBytes(4).toString('hex');
    while (this.byId.has(id) || this.removed.has(id));
    const p: StoredProfile = { id, rating: START_RATING, created: Date.now(), lastSeen: Date.now(), season: SEASON, rev: 0, ...emptyCareer(), ...fields };
    this.index(p);
    return p;
  }

  /** Profile for a browser token, created on first sight. The name and avatar follow the latest used. */
  login(token: string, name: string, avatar: string): ProfileSummary {
    const tokenHash = hashToken(token);
    const p = this.byToken.get(tokenHash) ?? this.create({ name, avatar, tokenHashes: [tokenHash] });
    p.name = name;
    p.avatar = avatar;
    p.lastSeen = Date.now();
    p.rev++;
    this.scheduleSave();
    return this.summary(p);
  }

  /**
   * Signs this browser (its session token) in to the profile of a Google account.
   * - First sign-in with that account: the browser's own profile becomes the account's, so
   *   existing players keep their rating and stats.
   * - The account already has a profile (signed in elsewhere before): the browser switches to
   *   it, and a profile that only lived in this browser is merged into it.
   */
  signInWithGoogle(token: string, who: GoogleIdentity): ProfileSummary {
    const tokenHash = hashToken(token);
    const device = this.byToken.get(tokenHash);
    let account = this.byGoogle.get(who.sub);
    if (!account && device && !device.google) {
      account = device;
      account.google = { sub: who.sub, email: who.email };
      this.index(account);
    }
    account ??= this.create({ name: who.name.slice(0, MAX_NAME) || 'Player', avatar: '', tokenHashes: [], google: { sub: who.sub, email: who.email } });
    if (device && device !== account) {
      this.detach(device, tokenHash);
      if (!device.google) this.absorb(account, device);
    }
    if (!account.tokenHashes.includes(tokenHash)) account.tokenHashes.push(tokenHash);
    this.byToken.set(tokenHash, account);
    account.google!.email = who.email || account.google!.email;
    account.lastSeen = Date.now();
    account.rev++;
    this.scheduleSave();
    return this.summary(account);
  }

  /** Ends this browser's session; the profile stays with the Google account. */
  signOut(token: string): void {
    const tokenHash = hashToken(token);
    const p = this.byToken.get(tokenHash);
    if (!p) return;
    this.detach(p, tokenHash);
    this.scheduleSave();
  }

  /** Email of the Google account the token's profile belongs to, if any. */
  account(token: string): string | null {
    const p = this.byToken.get(hashToken(token));
    return p?.google ? p.google.email : null;
  }

  private detach(p: StoredProfile, tokenHash: string): void {
    p.tokenHashes = p.tokenHashes.filter((h) => h !== tokenHash);
    if (this.byToken.get(tokenHash) === p) this.byToken.delete(tokenHash);
    p.rev++;
  }

  /** Adds a browser-only profile's career to an account's and removes it, keeping the rating of the more experienced one. */
  private absorb(into: StoredProfile, from: StoredProfile): void {
    if (from.games > into.games) into.rating = from.rating;
    for (const k of CAREER_KEYS) into[k] += from[k];
    for (const h of from.tokenHashes) {
      into.tokenHashes.push(h);
      this.byToken.set(h, into);
    }
    from.tokenHashes = [];
    this.unindex(from);
    this.removed.add(from.id);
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
   * compared with the other team's, scaled by the result's weight. Returns the new ratings.
   */
  applyMatch(result: MatchResult, rated: boolean): Map<string, { before: number; after: number }> {
    const changes = new Map<string, { before: number; after: number }>();
    for (const [id, add] of rated ? result.stats : []) {
      const p = this.byId.get(id);
      if (!p) continue;
      for (const key of Object.keys(add) as (keyof CareerStats)[]) p[key] += add[key] ?? 0;
      p.rev++;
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
      p.rev++;
      const before = p.rating;
      if (rated) {
        const own = team === 1 ? red : blue;
        const other = team === 1 ? blue : red;
        const expected = 1 / (1 + 10 ** ((other - own) / 400));
        const won = team === result.winner;
        p.rating = Math.round(p.rating + K_FACTOR * (result.weight ?? 1) * ((won ? 1 : 0) - expected));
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

  private summary(p: StoredProfile): ProfileSummary {
    const { id, name, avatar, rating, games, wins, losses, goals, assists, ownGoals, saves, shots, mvps } = p;
    return { id, name, avatar, rating, games, wins, losses, goals, assists, ownGoals, saves, shots, mvps };
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 2000);
  }

  /**
   * Saves changes, if there are any. During a deploy the old and new container share this
   * file for a while, so anything newer on disk is kept rather than overwritten. Written to a
   * temp file and renamed, so a crash never leaves a half-written file.
   */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.dirty) return;
    this.dirty = false;
    for (const p of this.readFile()) {
      if (this.removed.has(p.id)) continue;
      const mine = this.byId.get(p.id);
      if (!mine || p.rev > mine.rev) this.index(p);
    }
    const data: FileShape = { version: 1, profiles: [...this.byId.values()] };
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, this.file);
  }
}
