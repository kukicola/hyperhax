import { PROTOCOL_VERSION, RED, type ClientMessage, type ServerMessage } from '@hyperhax/shared';
import confetti from 'canvas-confetti';
import { audio } from './game/audio';
import { InputManager } from './game/input';
import { TEAM_COLORS, type Renderer } from './game/renderer';
import { GameSession } from './game/session';
import { Connection } from './net/connection';
import { useStore, type Hud } from './store';

const get = useStore.getState;
const set = useStore.setState;

export const input = new InputManager();
let renderer: Renderer | null = null;
let bannerKey = 1;

export function send(msg: ClientMessage): void {
  conn.send(msg);
}

export function attachRenderer(r: Renderer | null): void {
  renderer = r;
  if (r && session.stadium) r.setStadium(session.stadium);
  if (r) applyPrefs();
}

export function applyPrefs(): void {
  const p = get().prefs;
  audio.volume = p.volume;
  if (renderer) {
    renderer.shakeEnabled = p.screenShake;
    renderer.effectsEnabled = p.effects;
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

function celebrate(team: 1 | 2, big: boolean): void {
  if (!get().prefs.effects) return;
  const color = `#${TEAM_COLORS[team].toString(16).padStart(6, '0')}`;
  const colors = [color, '#ffffff', '#ffd23f'];
  const fire = (x: number, angle: number) =>
    confetti({ particleCount: big ? 160 : 90, spread: 70, startVelocity: big ? 60 : 48, angle, origin: { x, y: 0.75 }, colors, scalar: 1.1, zIndex: 60 });
  fire(0.1, 60);
  fire(0.9, 120);
  if (big) setTimeout(() => confetti({ particleCount: 220, spread: 140, origin: { x: 0.5, y: 0.35 }, colors, zIndex: 60 }), 350);
}

function handle(msg: ServerMessage): void {
  switch (msg.t) {
    case 'welcome':
      set({ myId: msg.id });
      session.myId = msg.id;
      break;
    case 'rooms':
      set({ rooms: msg.rooms });
      break;
    case 'joined':
      set({ room: msg.room, chat: [], panelOpen: true, banner: null });
      break;
    case 'room': {
      const wasPlaying = get().room?.playing;
      set({ room: msg.room });
      if (wasPlaying && !msg.room.playing) set({ panelOpen: true });
      break;
    }
    case 'left':
      session.stopGame();
      set({ room: null, banner: null });
      if (msg.reason) get().toast(`You left the room: ${msg.reason}`, 'error');
      break;
    case 'error':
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
      set({ panelOpen: false, banner: null, hud: { red: 0, blue: 0, seconds: 0, phase: 0, overtime: false, pauseCountdown: 0 } });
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
      if (subtitle) subtitle += `  ·  ${(msg.speed * 10).toFixed(0)} km/h`;
      set({ banner: { key: bannerKey++, kind: 'goal', team: msg.team, title: msg.ownGoal ? 'OWN GOAL' : 'GOAL!', subtitle } });
      if (get().prefs.rumble && teamOf(get().myId) === msg.team) input.rumble(0.8, 0.8, 400);
      break;
    }
    case 'victory': {
      audio.victory();
      celebrate(msg.team, true);
      const h = get().hud;
      set({
        banner: {
          key: bannerKey++,
          kind: 'victory',
          team: msg.team,
          title: `${msg.team === RED ? 'RED' : 'BLUE'} WINS`,
          subtitle: `${h.red} – ${h.blue}`,
        },
      });
      break;
    }
  }
}

function hello(): void {
  const { name, avatar } = get().prefs;
  if (name) send({ t: 'hello', v: PROTOCOL_VERSION, name, avatar });
}

export const conn = new Connection(
  handle,
  (status) => {
    set({ status });
    if (status === 'closed' && get().room) {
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

input.onGamepadChange = (name) => {
  const had = get().gamepad;
  set({ gamepad: name });
  if (name && !had) get().toast(`🎮 ${name} connected`, 'success');
};

input.onStart = () => {
  if (get().room?.playing) set({ panelOpen: !get().panelOpen });
};

applyPrefs();
conn.connect();

if (new URLSearchParams(location.search).has('debug')) {
  Object.assign(window, { __hyperhax: { session, store: useStore, input } });
}
