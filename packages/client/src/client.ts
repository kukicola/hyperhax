import { PROTOCOL_VERSION, RED, SPEED_TO_KMH, type ClientMessage, type ServerMessage } from '@hyperhax/shared';
import confetti from 'canvas-confetti';
import { audio } from './game/audio';
import { InputManager } from './game/input';
import { TEAM_COLORS, type Renderer } from './game/renderer';
import { GameSession } from './game/session';
import { forgetRoom, identityToken, rememberRoom, resetIdentity, roomToRejoin } from './identity';
import { Connection } from './net/connection';
import { useStore, type Hud } from './store';

const get = useStore.getState;
const set = useStore.setState;

export const input = new InputManager();
let renderer: Renderer | null = null;
let bannerKey = 1;

/** Password typed for the room being joined, remembered for automatic rejoins. */
let roomPassword = '';
let rejoining = false;

export function send(msg: ClientMessage): void {
  if (msg.t === 'createRoom' || msg.t === 'joinRoom') roomPassword = msg.password;
  if (msg.t === 'leaveRoom') forgetRoom();
  conn.send(msg);
}

function saveRoom(): void {
  const room = get().room;
  if (!room) return;
  const team = room.players.find((p) => p.id === get().myId)?.team ?? 0;
  rememberRoom({ id: room.id, name: room.name, password: roomPassword, team });
}

// Keep the rejoin record fresh while in a room, and at the moment the page goes away.
setInterval(saveRoom, 10_000);
window.addEventListener('pagehide', saveRoom);

export function attachRenderer(r: Renderer | null): void {
  renderer = r;
  const debug = (window as unknown as { __hyperhax?: Record<string, unknown> }).__hyperhax;
  if (debug) debug.renderer = r;
  if (r && session.stadium) r.setStadium(session.stadium);
  if (r) applyPrefs();
}

export function applyPrefs(): void {
  const p = get().prefs;
  audio.volume = p.volume;
  if (renderer) {
    renderer.shakeEnabled = p.screenShake;
    renderer.effectsEnabled = p.effects;
    renderer.zoom = p.zoom;
  }
}

const teamOf = (id: number) => get().room?.players.find((p) => p.id === id)?.team ?? 0;
const nameOf = (id: number | null) => (id === null ? '' : (get().room?.players.find((p) => p.id === id)?.name ?? ''));
const panFor = (x: number) => (session.stadium ? Math.max(-0.8, Math.min(0.8, x / session.stadium.width)) : 0);

export const session = new GameSession(send, {
  kick(id, x, y, power, local) {
    audio.kick(power, panFor(x));
    renderer?.kickFx(x, y, power, teamOf(id));
    if (local && get().prefs.rumble) input.rumble(Math.min(1, 0.25 + power * 0.45), 0.4, 70 + power * 60);
  },
  dash(id, local) {
    const p = session.sim?.getPlayer(id);
    if (p) {
      renderer?.dashFx(p.disc.x, p.disc.y, p.disc.xspeed, p.disc.yspeed, p.team);
      audio.dash(panFor(p.disc.x));
    }
    if (local && get().prefs.rumble) input.rumble(0.1, 0.5, 90);
  },
  kickoffWhistle() {
    audio.whistle();
  },
  hud(s, overtime) {
    const prev = get().hud;
    timeCues(prev, Math.floor(s.time), overtime);
    const pauseCountdown = s.pauseTimer;
    const next: Hud = { red: s.red, blue: s.blue, seconds: Math.floor(s.time), phase: s.phase, overtime, pauseCountdown };
    if (
      prev.red !== next.red || prev.blue !== next.blue || prev.seconds !== next.seconds || prev.phase !== next.phase ||
      prev.overtime !== next.overtime || Math.ceil(prev.pauseCountdown / 40) !== Math.ceil(next.pauseCountdown / 40)
    ) {
      set({ hud: next });
    }
  },
});

/** Sounds for the time limit: a warning with 30 seconds left, a beep for each of the last 10, a whistle for overtime. */
function timeCues(prev: Hud, seconds: number, overtime: boolean): void {
  if (overtime && !prev.overtime) audio.whistle();
  const limit = (session.sim?.settings.timeLimit ?? 0) * 60;
  // Only on the clock ticking over, not when joining a running game.
  if (!limit || seconds !== prev.seconds + 1) return;
  const left = limit - seconds;
  if (left === 30) audio.timeWarning();
  else if (left >= 1 && left <= 10) audio.countdown(left);
}

function celebrate(team: 1 | 2, big: boolean): void {
  if (!get().prefs.effects) return;
  const color = `#${TEAM_COLORS[team].toString(16).padStart(6, '0')}`;
  const colors = [color, '#ffffff', '#ffd23f'];
  const fire = (x: number, angle: number) =>
    confetti({ particleCount: big ? 90 : 45, spread: 60, startVelocity: big ? 50 : 40, angle, origin: { x, y: 0.75 }, colors, scalar: 0.9, zIndex: 60 });
  fire(0.1, 60);
  fire(0.9, 120);
  if (big) setTimeout(() => confetti({ particleCount: 120, spread: 120, origin: { x: 0.5, y: 0.35 }, colors, scalar: 0.9, zIndex: 60 }), 350);
}

function handle(msg: ServerMessage): void {
  switch (msg.t) {
    case 'welcome':
      set({ myId: msg.id, googleClientId: msg.googleClientId ?? null });
      session.myId = msg.id;
      break;
    case 'rooms':
      set({ rooms: msg.rooms });
      break;
    case 'joined':
      set({ room: msg.room, chat: [], panelOpen: true, banner: null, matchSummary: null });
      if (rejoining) get().toast(`Rejoined ${msg.room.name}`, 'success');
      rejoining = false;
      saveRoom();
      break;
    case 'me':
      set({ profile: msg.profile });
      break;
    case 'account': {
      set({ account: msg.email });
      const profile = get().profile;
      if (!msg.signedIn || !msg.email || !profile) break;
      // The account's name and avatar come along to this device.
      const first = !get().prefs.name;
      get().setPrefs({ name: profile.name, avatar: profile.avatar });
      if (first) hello();
      get().toast(`Signed in as ${msg.email}`, 'success');
      break;
    }
    case 'leaderboard':
      set({ leaderboard: msg.entries });
      break;
    case 'matchEnd':
      // Let the victory banner play first.
      setTimeout(() => set({ matchSummary: msg.summary }), 2500);
      break;
    case 'room': {
      const wasPlaying = get().room?.playing;
      set({ room: msg.room });
      if (wasPlaying && !msg.room.playing) set({ panelOpen: true });
      saveRoom();
      break;
    }
    case 'left':
      session.stopGame();
      set({ room: null, banner: null, matchSummary: null });
      forgetRoom();
      if (msg.reason) get().toast(`You left the room: ${msg.reason}`, 'error');
      break;
    case 'error':
      if (rejoining) {
        rejoining = false;
        forgetRoom();
      }
      get().toast(msg.message, 'error');
      break;
    case 'chat':
      get().addChat({ kind: msg.kind, from: msg.from, name: msg.name, text: msg.text });
      if (msg.kind === 'chat' && msg.from !== get().myId) audio.chat();
      break;
    case 'ping':
      send({ t: 'pong', ts: msg.ts });
      break;
    case 'pings': {
      const room = get().room;
      if (!room) break;
      const pings = new Map(msg.pings);
      set({ room: { ...room, players: room.players.map((p) => ({ ...p, ping: pings.get(p.id) ?? p.ping })) } });
      break;
    }
    case 'map':
      try {
        session.setMap(msg.id, msg.source);
        if (session.stadium) renderer?.setStadium(session.stadium);
      } catch (e) {
        get().toast(`Could not load stadium: ${(e as Error).message}`, 'error');
      }
      break;
    case 'gameStart':
      session.startGame(msg.settings);
      set({ gameSettings: msg.settings, panelOpen: false, matchSummary: null, hud: { red: 0, blue: 0, seconds: 0, phase: 0, overtime: false, pauseCountdown: 0 } });
      break;
    case 'gameStop':
      session.stopGame();
      set({ panelOpen: true });
      break;
    case 's':
      session.onSnapshot(msg.a, msg.q, msg.s);
      break;
    case 'goal': {
      audio.goal();
      renderer?.goalFx(msg.team, msg.speed);
      celebrate(msg.team, false);
      const scorer = nameOf(msg.scorer);
      const assist = nameOf(msg.assist);
      let subtitle = scorer ? (msg.ownGoal ? `Own goal · ${scorer}` : scorer) : undefined;
      if (subtitle && assist) subtitle += `  ·  assist ${assist}`;
      if (subtitle) subtitle += `  ·  ${Math.round(msg.speed * SPEED_TO_KMH)} km/h`;
      set({ banner: { key: bannerKey++, kind: 'goal', team: msg.team, title: msg.ownGoal ? 'OWN GOAL' : 'GOAL!', subtitle } });
      if (get().prefs.rumble && teamOf(get().myId) === msg.team) input.rumble(0.8, 0.8, 400);
      break;
    }
    case 'victory': {
      audio.victory();
      celebrate(msg.team, true);
      const h = get().hud;
      const color = msg.team === RED ? 'RED' : 'BLUE';
      const s = msg.series;
      set({
        banner: {
          key: bannerKey++,
          kind: 'victory',
          team: msg.team,
          title: `${color} WINS`,
          subtitle: !s
            ? `${h.red} – ${h.blue}`
            : s.over
              ? `the series ${Math.max(s.red, s.blue)} – ${Math.min(s.red, s.blue)}`
              : `game ${s.game}  ${h.red} – ${h.blue}  ·  series ${s.red} – ${s.blue}  ·  sides switch`,
        },
      });
      break;
    }
  }
}

function hello(): void {
  const { name, avatar } = get().prefs;
  if (!name) return;
  send({ t: 'hello', v: PROTOCOL_VERSION, name, avatar, token: identityToken() });
  // Back into the room we were in before a disconnect or reload.
  const last = roomToRejoin();
  if (last) {
    rejoining = true;
    roomPassword = last.password;
    send({ t: 'rejoin', id: last.id, name: last.name, password: last.password, team: last.team });
  }
}

export const conn = new Connection(
  handle,
  (status) => {
    set({ status });
    if (status === 'closed' && get().room) {
      saveRoom();
      session.stopGame();
      set({ room: null });
      get().toast('Connection lost, reconnecting…', 'error');
    }
  },
  hello,
);

export function saveProfile(name: string, avatar: string): void {
  const first = !get().prefs.name;
  get().setPrefs({ name, avatar });
  if (first) hello();
  else send({ t: 'profile', name, avatar });
}

/** credential: the ID token handed over by the Google sign-in button. */
export function signInWithGoogle(credential: string): void {
  if (!conn.open) return get().toast('Not connected to the server, try again in a moment.', 'error');
  send({ t: 'googleSignIn', credential, token: identityToken() });
}

/** Signs this browser out; it starts over as a new guest. */
export function signOut(): void {
  send({ t: 'signOut' });
  resetIdentity();
  session.stopGame();
  get().setPrefs({ name: '', avatar: '' });
  set({ profile: null, account: null, room: null, settingsOpen: false, matchSummary: null, banner: null });
}

export const ZOOM_LEVELS = [0, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const zoomLabel = (z: number) => (z === 0 ? 'Fit pitch' : `${Math.round(z * 100)}%`);

export function setZoom(zoom: number): void {
  get().setPrefs({ zoom });
  applyPrefs();
}

// Zoom hotkeys: - / = (or numpad) step through levels, 0 fits the whole pitch.
window.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  if (!get().room || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
  const i = ZOOM_LEVELS.indexOf(get().prefs.zoom);
  let next: number | null = null;
  if (e.code === 'Equal' || e.code === 'NumpadAdd') next = ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, i) + 1)];
  else if (e.code === 'Minus' || e.code === 'NumpadSubtract') next = ZOOM_LEVELS[Math.max(0, i - 1)];
  else if (e.code === 'Digit0' || e.code === 'Numpad0') next = 0;
  if (next === null || next === get().prefs.zoom) return;
  setZoom(next);
  get().toast(`Zoom: ${zoomLabel(next)}`);
});

input.onGamepadChange = (name) => {
  const had = get().gamepad;
  set({ gamepad: name });
  if (name && !had) get().toast(`🎮 ${name} connected`, 'success');
};

const isAdmin = () => !!get().room && get().room!.adminId === get().myId;

function togglePause(): void {
  if (!get().room?.playing) return;
  if (isAdmin()) send({ t: 'pause' });
  else get().toast('Only the room admin can pause');
}

const toggleMenu = () => {
  if (get().room?.playing) set({ panelOpen: !get().panelOpen });
};

// Start / Options pauses for the admin during a game and opens the room menu otherwise; Back / Share / View always opens it.
input.onStart = () => {
  if (get().room?.playing && isAdmin()) togglePause();
  else toggleMenu();
};
input.onSelect = toggleMenu;

window.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  if (e.code !== 'KeyP' || e.repeat || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return;
  togglePause();
});

applyPrefs();
conn.connect();

if (new URLSearchParams(location.search).has('debug')) {
  Object.assign(window, { __hyperhax: { session, store: useStore, input, send } });
}
