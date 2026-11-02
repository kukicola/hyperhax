import { Packr } from 'msgpackr';
import type { TeamId } from './constants';
import type { GameSettings } from './settings';

export const PROTOCOL_VERSION = 3;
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
}

export interface PlayerInfo {
  id: number;
  name: string;
  avatar: string;
  team: TeamId;
  admin: boolean;
  ping: number;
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
  mapId: string;
  mapName: string;
  playing: boolean;
  paused: boolean;
}

export type ClientMessage =
  | { t: 'hello'; v: number; name: string; avatar: string }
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
  | { t: 'settings'; settings: Partial<GameSettings>; teamsLocked?: boolean }
  | { t: 'setMap'; id: string }
  | { t: 'uploadMap'; source: string }
  | { t: 'randomize' }
  | { t: 'swapTeams' }
  | { t: 'kickPlayer'; id: number }
  | { t: 'giveAdmin'; id: number };

export type ChatKind = 'chat' | 'system' | 'goal' | 'join' | 'leave';

export type ServerMessage =
  | { t: 'welcome'; id: number }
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
  /** A game started; the client should build a simulation for it. */
  | { t: 'gameStart'; settings: GameSettings }
  | { t: 'gameStop' }
  /** Snapshot: a = last applied input seq of this client, q = input queue length, s = packed Snapshot. */
  | { t: 's'; a: number; q: number; s: Uint8Array }
  | { t: 'goal'; team: 1 | 2; scorer: number | null; assist: number | null; ownGoal: boolean; speed: number }
  | { t: 'victory'; team: 1 | 2 };

const packr = new Packr({ useRecords: false, moreTypes: false });

export function encode(msg: ClientMessage | ServerMessage | object): Uint8Array {
  return packr.pack(msg);
}

export function decode<T>(data: Uint8Array): T {
  return packr.unpack(data) as T;
}
