import { Packr } from 'msgpackr';
import type { TeamId } from './constants';
import type { GameSettings } from './settings';

export const PROTOCOL_VERSION = 6;
export const MAX_NAME = 20;
export const MAX_AVATAR = 2;
export const MAX_CHAT = 140;
export const MAX_ROOM_NAME = 40;
export const MAX_MAP_BYTES = 256 * 1024;

export interface RoomSummary {
  id: string;
  name: string;
  players: number;
  maxPlayers: number;
  locked: boolean;
  playing: boolean;
  map: string;
  ranked: boolean;
}

export interface CareerStats {
  games: number;
  wins: number;
  losses: number;
  goals: number;
  assists: number;
  ownGoals: number;
  saves: number;
  shots: number;
  mvps: number;
}

/** Public part of a persistent player profile. */
export interface ProfileSummary extends CareerStats {
  id: string;
  name: string;
  avatar: string;
  rating: number;
}

export interface MatchPlayerStats {
  profileId: string;
  name: string;
  avatar: string;
  team: 1 | 2;
  goals: number;
  assists: number;
  ownGoals: number;
  /** Kicks whose path headed into the opponents' goal. */
  shotsOnTarget: number;
  saves: number;
  touches: number;
  /** Share of the match this player had the ball (0..1). */
  possession: number;
  /** Fastest kick, km/h. */
  fastestShot: number;
  mvp: boolean;
  ratingBefore: number;
  ratingAfter: number;
}

export interface MatchSummary {
  /** Goals, or games won when it was a best-of-3 series. */
  red: number;
  blue: number;
  winner: 1 | 2;
  /** Seconds played. */
  duration: number;
  /** Score of every game of a best-of-3 series (in the final colors); null for a single match. */
  games: { red: number; blue: number }[] | null;
  map: string;
  /** Possession share of red and blue (0..1). */
  possession: [number, number];
  /** The room was set to ranked when the match was played. */
  ranked: boolean;
  /** Whether it counted for ratings: ranked, with players on both teams. */
  rated: boolean;
  players: MatchPlayerStats[];
}

export interface PlayerInfo {
  id: number;
  profileId: string;
  rating: number;
  name: string;
  avatar: string;
  team: TeamId;
  admin: boolean;
  ping: number;
}

/** A best-of-3 series being played. Games won are counted for the colors the teams have now. */
export interface SeriesState {
  /** 1-based number of the game being played. */
  game: number;
  red: number;
  blue: number;
}

export interface RoomState {
  id: string;
  name: string;
  maxPlayers: number;
  locked: boolean;
  adminId: number;
  players: PlayerInfo[];
  settings: GameSettings;
  teamsLocked: boolean;
  /** Matches update ratings and career stats. */
  ranked: boolean;
  /** Start a best-of-3 series (sides switched after every game) instead of a single match. */
  bestOf3: boolean;
  series: SeriesState | null;
  mapId: string;
  mapName: string;
  playing: boolean;
  paused: boolean;
}

export type ClientMessage =
  /** token: the browser's secret session; the server maps it to a profile. */
  | { t: 'hello'; v: number; name: string; avatar: string; token?: string }
  /** credential: an ID token from the Google sign-in button; signs this browser's session in. */
  | { t: 'googleSignIn'; credential: string; token: string }
  | { t: 'signOut' }
  /** Get back into a room after a disconnect or reload; recreates it if the server restarted. */
  | { t: 'rejoin'; id: string; name: string; password: string; team: TeamId }
  | { t: 'leaderboard' }
  | { t: 'balanceTeams' }
  | { t: 'profile'; name: string; avatar: string }
  | { t: 'listRooms' }
  | { t: 'createRoom'; name: string; password: string; maxPlayers: number }
  | { t: 'joinRoom'; id: string; password: string }
  | { t: 'leaveRoom' }
  | { t: 'chat'; text: string }
  /** Hot path: [seq, bits]. */
  | { t: 'i'; s: number; b: number }
  | { t: 'pong'; ts: number }
  | { t: 'setTeam'; id: number; team: TeamId }
  | { t: 'start' }
  | { t: 'stop' }
  | { t: 'pause' }
  | { t: 'settings'; settings: Partial<GameSettings>; teamsLocked?: boolean; ranked?: boolean; bestOf3?: boolean }
  | { t: 'setMap'; id: string }
  | { t: 'uploadMap'; source: string }
  | { t: 'randomize' }
  | { t: 'swapTeams' }
  | { t: 'kickPlayer'; id: number }
  | { t: 'giveAdmin'; id: number };

export type ChatKind = 'chat' | 'system' | 'goal' | 'join' | 'leave';

export type ServerMessage =
  /** googleClientId: set when the server offers Google sign-in. */
  | { t: 'welcome'; id: number; googleClientId?: string }
  | { t: 'me'; profile: ProfileSummary }
  /** The Google account this browser is signed in with (null: none). signedIn: in answer to a sign-in. */
  | { t: 'account'; email: string | null; signedIn?: boolean }
  | { t: 'leaderboard'; entries: ProfileSummary[] }
  | { t: 'matchEnd'; summary: MatchSummary }
  | { t: 'rooms'; rooms: RoomSummary[] }
  | { t: 'joined'; room: RoomState }
  | { t: 'left'; reason?: string }
  | { t: 'room'; room: RoomState }
  | { t: 'error'; message: string }
  | { t: 'chat'; kind: ChatKind; from?: number; name?: string; text: string }
  | { t: 'ping'; ts: number }
  | { t: 'pings'; pings: [number, number][] }
  /** A stadium to load; sent on join and when the map changes. */
  | { t: 'map'; id: string; source: string }
  /** A game started (also the next game of a series); the client should build a simulation for it. */
  | { t: 'gameStart'; settings: GameSettings }
  | { t: 'gameStop' }
  /** Snapshot: a = last applied input seq of this client, q = input queue length, s = packed Snapshot. */
  | { t: 's'; a: number; q: number; s: Uint8Array }
  | { t: 'goal'; team: 1 | 2; scorer: number | null; assist: number | null; ownGoal: boolean; speed: number }
  /** A game was won. series: the series after this game (colors as they were in it). */
  | { t: 'victory'; team: 1 | 2; series?: SeriesState & { over: boolean } };

const packr = new Packr({ useRecords: false, moreTypes: false });

export function encode(msg: ClientMessage | ServerMessage | object): Uint8Array {
  return packr.pack(msg);
}

export function decode<T>(data: Uint8Array): T {
  return packr.unpack(data) as T;
}
