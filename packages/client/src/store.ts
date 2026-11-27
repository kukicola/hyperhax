import type { ChatKind, GameSettings, MatchSummary, ProfileSummary, RoomState, RoomSummary } from '@hyperhax/shared';
import { create } from 'zustand';
import { loadPrefs, savePrefs, type Prefs } from './prefs';

export interface ChatLine {
  id: number;
  kind: ChatKind;
  name?: string;
  from?: number;
  text: string;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

export interface Banner {
  key: number;
  kind: 'goal' | 'victory' | 'kickoff';
  team: 1 | 2;
  title: string;
  subtitle?: string;
}

export interface Hud {
  red: number;
  blue: number;
  /** Whole seconds played. */
  seconds: number;
  phase: number;
  overtime: boolean;
  pauseCountdown: number;
}

interface State {
  status: 'connecting' | 'open' | 'closed';
  myId: number;
  prefs: Prefs;
  rooms: RoomSummary[];
  room: RoomState | null;
  chat: ChatLine[];
  toasts: Toast[];
  banner: Banner | null;
  hud: Hud;
  /** Settings of the game being played (a best-of-3 game has its own limits). */
  gameSettings: GameSettings | null;
  panelOpen: boolean;
  settingsOpen: boolean;
  gamepad: string | null;
  /** Our persistent profile (rating, career stats). */
  profile: ProfileSummary | null;
  /** Set when the server offers Google sign-in. */
  googleClientId: string | null;
  /** Email of the Google account this browser is signed in with. */
  account: string | null;
  leaderboard: ProfileSummary[];
  /** End-of-match statistics, shown until dismissed. */
  matchSummary: MatchSummary | null;
  setPrefs(p: Partial<Prefs>): void;
  addChat(line: Omit<ChatLine, 'id'>): void;
  toast(text: string, tone?: Toast['tone']): void;
}

let uid = 1;

export const useStore = create<State>((set, get) => ({
  status: 'connecting',
  myId: 0,
  prefs: loadPrefs(),
  rooms: [],
  room: null,
  chat: [],
  toasts: [],
  banner: null,
  hud: { red: 0, blue: 0, seconds: 0, phase: 0, overtime: false, pauseCountdown: 0 },
  gameSettings: null,
  panelOpen: true,
  settingsOpen: false,
  gamepad: null,
  profile: null,
  googleClientId: null,
  account: null,
  leaderboard: [],
  matchSummary: null,
  setPrefs(p) {
    const prefs = { ...get().prefs, ...p };
    savePrefs(prefs);
    set({ prefs });
  },
  addChat(line) {
    set((s) => ({ chat: [...s.chat.slice(-120), { ...line, id: uid++ }] }));
  },
  toast(text, tone = 'info') {
    const id = uid++;
    set((s) => ({ toasts: [...s.toasts, { id, text, tone }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 3800);
  },
}));
