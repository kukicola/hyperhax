import type { TeamId } from '@hyperhax/shared';

const TOKEN_KEY = 'hyperhax.token';
const ROOM_KEY = 'hyperhax.lastRoom';
/** How long after leaving (disconnect, reload, closed tab) we still rejoin automatically. */
const REJOIN_WINDOW_MS = 2 * 60 * 1000;

/** Secret per-browser identity; the server keeps the player's profile under it. */
export function identityToken(): string {
  let t = localStorage.getItem(TOKEN_KEY);
  if (!t) {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    t = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

export interface LastRoom {
  id: string;
  name: string;
  password: string;
  team: TeamId;
  at: number;
}

export function rememberRoom(room: Omit<LastRoom, 'at'>): void {
  localStorage.setItem(ROOM_KEY, JSON.stringify({ ...room, at: Date.now() }));
}

export function forgetRoom(): void {
  localStorage.removeItem(ROOM_KEY);
}

/** The room to get back into, if we were in one very recently. */
export function roomToRejoin(): LastRoom | null {
  try {
    const r = JSON.parse(localStorage.getItem(ROOM_KEY) ?? 'null') as LastRoom | null;
    return r && Date.now() - r.at < REJOIN_WINDOW_MS ? r : null;
  } catch {
    return null;
  }
}
