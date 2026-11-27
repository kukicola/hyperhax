import { randomBytes } from 'node:crypto';
import {
  BUILTIN_MAPS,
  decode,
  encode,
  INPUT_MASK,
  MAX_AVATAR,
  MAX_CHAT,
  MAX_MAP_BYTES,
  MAX_NAME,
  MAX_ROOM_NAME,
  parseStadium,
  PROTOCOL_VERSION,
  type ClientMessage,
  type TeamId,
} from '@hyperhax/shared';
import type { WebSocket } from 'ws';
import { Conn } from './conn';
import type { GoogleVerifier } from './google';
import { Room } from './room';
import type { ProfileStore } from './store';

const MAX_ROOMS = 50;
/** A socket that answers no WebSocket ping for this long is gone, even if it never closed. */
const DEAD_AFTER_MS = 10_000;

const clean = (s: unknown, max: number): string =>
  typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';

/** Truncates by code points so emoji avatars are not split. */
const cleanAvatar = (s: unknown): string => Array.from(clean(s, 16)).slice(0, MAX_AVATAR).join('');

export class Lobby {
  constructor(
    private readonly store: ProfileStore,
    private readonly google: GoogleVerifier | null = null,
  ) {}

  readonly rooms = new Map<string, Room>();
  readonly conns = new Set<Conn>();
  private roomsDirty = false;

  connect(ws: WebSocket): void {
    const c = new Conn(ws);
    this.conns.add(c);
    c.send({ t: 'welcome', id: c.id, googleClientId: this.google?.clientId });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      let msg: ClientMessage;
      try {
        msg = decode<ClientMessage>(data as Buffer);
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      try {
        this.handle(c, msg);
      } catch (e) {
        console.error('message handling failed', e);
      }
    });
    ws.on('pong', () => {
      c.lastPong = Date.now();
    });
    ws.on('close', () => {
      c.room?.leave(c);
      this.conns.delete(c);
    });
  }

  private handle(c: Conn, msg: ClientMessage): void {
    if (msg.t === 'i') {
      if (!c.room?.sim || typeof msg.s !== 'number' || typeof msg.b !== 'number') return;
      if (msg.s <= c.ack || (c.inputs.length && msg.s <= c.inputs[c.inputs.length - 1].s)) return;
      // A client far behind (e.g. a backgrounded tab flushing) must not flood the queue.
      if (c.inputs.length > 120) c.inputs.splice(0, c.inputs.length - 60);
      c.inputs.push({ s: msg.s, b: msg.b & INPUT_MASK });
      return;
    }
    if (msg.t === 'pong') {
      if (typeof msg.ts === 'number') c.ping = Math.max(0, Math.round(Date.now() - msg.ts));
      return;
    }
    if (msg.t === 'hello' || msg.t === 'profile') {
      if (msg.t === 'profile' && !c.token) return;
      if (msg.t === 'hello' && msg.v !== PROTOCOL_VERSION) {
        c.send({ t: 'error', message: 'Your client is out of date, please refresh the page.' });
        return;
      }
      c.name = clean(msg.name, MAX_NAME) || `Player ${c.id}`;
      c.avatar = cleanAvatar(msg.avatar);
      c.hello = true;
      if (msg.t === 'hello') {
        // Browsers without a token (old clients, tests) get a throwaway profile.
        const token = typeof msg.token === 'string' && msg.token.length >= 16 ? msg.token.slice(0, 128) : randomBytes(16).toString('hex');
        c.token = token;
      }
      c.profile = this.store.login(c.token, c.name, c.avatar);
      c.send({ t: 'me', profile: c.profile });
      if (msg.t === 'hello') {
        c.send({ t: 'account', email: this.store.account(c.token) });
        c.send({ t: 'rooms', rooms: this.roomList() });
      } else c.room?.broadcastState();
      return;
    }
    if (msg.t === 'googleSignIn') {
      void this.googleSignIn(c, msg.credential, msg.token);
      return;
    }
    if (!c.hello) return;

    const room = c.room;
    switch (msg.t) {
      case 'signOut':
        room?.leave(c);
        this.store.signOut(c.token);
        c.token = '';
        c.profile = null;
        c.hello = false;
        c.send({ t: 'account', email: null });
        return;
      case 'listRooms':
        c.send({ t: 'rooms', rooms: this.roomList() });
        return;
      case 'createRoom': {
        if (room) room.leave(c);
        if (this.rooms.size >= MAX_ROOMS) return c.send({ t: 'error', message: 'Too many rooms, try again later.' });
        const id = randomBytes(4).toString('hex');
        const name = clean(msg.name, MAX_ROOM_NAME) || `${c.name}'s room`;
        const maxPlayers = Math.min(30, Math.max(2, Math.round(Number(msg.maxPlayers) || 12)));
        const r = new Room(id, name, clean(msg.password, 64), maxPlayers, this.store, () => this.markRoomsDirty());
        this.rooms.set(id, r);
        r.join(c);
        return;
      }
      case 'leaderboard':
        c.send({ t: 'leaderboard', entries: this.store.leaderboard() });
        return;
      case 'rejoin': {
        const id = String(msg.id);
        if (!/^[0-9a-f]{4,16}$/.test(id)) return;
        const team = [0, 1, 2].includes(msg.team) ? (msg.team as TeamId) : 0;
        let r = this.rooms.get(id);
        if (r === room && r) return;
        if (!r) {
          // The room is gone (e.g. the server restarted): bring it back under the same id.
          if (this.rooms.size >= MAX_ROOMS) return c.send({ t: 'error', message: 'Too many rooms, try again later.' });
          r = new Room(id, clean(msg.name, MAX_ROOM_NAME) || `${c.name}'s room`, clean(msg.password, 64), 12, this.store, () => this.markRoomsDirty());
          this.rooms.set(id, r);
        } else if (r.password && r.password !== msg.password) {
          return c.send({ t: 'error', message: 'Could not rejoin: wrong password.' });
        }
        if (this.takeSeat(r, c)) return;
        if (r.members.length >= r.maxPlayers) return c.send({ t: 'error', message: 'Could not rejoin: the room is full.' });
        room?.leave(c);
        r.join(c, team);
        return;
      }
      case 'joinRoom': {
        const r = this.rooms.get(String(msg.id));
        if (!r) return c.send({ t: 'error', message: 'That room no longer exists.' });
        if (r === room) return;
        if (r.password && r.password !== msg.password) return c.send({ t: 'error', message: 'Wrong password.' });
        if (this.takeSeat(r, c)) return;
        if (r.members.length >= r.maxPlayers) return c.send({ t: 'error', message: 'The room is full.' });
        room?.leave(c);
        r.join(c);
        return;
      }
      default:
        break;
    }

    if (!room) return;
    const admin = room.isAdmin(c);
    switch (msg.t) {
      case 'leaveRoom':
        room.leave(c);
        c.send({ t: 'rooms', rooms: this.roomList() });
        break;
      case 'chat': {
        const text = clean(msg.text, MAX_CHAT);
        if (text && c.allowChat()) room.chat(c, text);
        break;
      }
      case 'setTeam':
        if ([0, 1, 2].includes(msg.team)) room.setTeam(c, Number(msg.id), msg.team as TeamId);
        break;
      case 'start':
        if (admin) room.start();
        break;
      case 'stop':
        if (admin) room.stop();
        break;
      case 'pause':
        if (admin) room.togglePause();
        break;
      case 'settings':
        if (admin && msg.settings && typeof msg.settings === 'object') room.updateSettings(msg.settings, msg.teamsLocked, msg.ranked, msg.bestOf3);
        break;
      case 'randomize':
        if (admin) room.randomize();
        break;
      case 'swapTeams':
        if (admin) room.swapTeams();
        break;
      case 'balanceTeams':
        if (admin) room.balanceTeams();
        break;
      case 'setMap': {
        const map = BUILTIN_MAPS.find((m) => m.id === msg.id);
        if (admin && map) room.setMap(map.id, map.source, parseStadium(map.source));
        break;
      }
      case 'uploadMap': {
        if (!admin || typeof msg.source !== 'string') break;
        if (msg.source.length > MAX_MAP_BYTES) {
          c.send({ t: 'error', message: 'Stadium file is too big.' });
          break;
        }
        try {
          room.setMap('custom', msg.source, parseStadium(msg.source));
        } catch (e) {
          c.send({ t: 'error', message: `Could not load stadium: ${(e as Error).message}` });
        }
        break;
      }
      case 'kickPlayer': {
        const target = room.members.find((m) => m.id === msg.id);
        if (admin && target && target !== c) {
          room.leave(target, 'kicked by admin');
          target.send({ t: 'rooms', rooms: this.roomList() });
        }
        break;
      }
      case 'giveAdmin':
        if (admin) room.giveAdmin(Number(msg.id));
        break;
      default:
        break;
    }
  }

  /**
   * The same profile can't play twice in a room: a stale connection the server never saw drop,
   * another tab, or another device signed in to the same account. The newcomer takes its seat.
   */
  private takeSeat(r: Room, c: Conn): boolean {
    const seated = c.profile && r.members.find((m) => m !== c && m.profile?.id === c.profile!.id);
    if (!seated) return false;
    c.room?.leave(c);
    r.replace(seated, c);
    seated.send({ t: 'rooms', rooms: this.roomList() });
    return true;
  }

  private async googleSignIn(c: Conn, credential: unknown, token: unknown): Promise<void> {
    if (!this.google) return c.send({ t: 'error', message: 'Google sign-in is not set up on this server.' });
    if (typeof credential !== 'string' || credential.length > 8192) return;
    if (c.signingIn) return;
    c.signingIn = true;
    let who;
    try {
      who = await this.google.verify(credential);
    } catch (e) {
      console.warn('Google sign-in rejected:', (e as Error).message);
      return c.send({ t: 'error', message: 'Google sign-in failed, please try again.' });
    } finally {
      c.signingIn = false;
    }
    if (!this.conns.has(c)) return;
    // Sessions are per browser: keep the one it already has, or start one.
    if (!c.token) c.token = typeof token === 'string' && token.length >= 16 ? token.slice(0, 128) : randomBytes(16).toString('hex');
    const profile = this.store.signInWithGoogle(c.token, who);
    c.profile = profile;
    c.send({ t: 'me', profile });
    c.send({ t: 'account', email: this.store.account(c.token), signedIn: true });
    if (c.room) {
      // Signed in to an account that is already playing here on another device: one seat per player.
      const twin = c.room.members.find((m) => m !== c && m.profile?.id === profile.id);
      if (twin) {
        c.room.leave(twin, 'you continued on another device');
        twin.send({ t: 'rooms', rooms: this.roomList() });
      }
      c.room.broadcastState();
    }
  }

  roomList() {
    return [...this.rooms.values()].map((r) => r.summary());
  }

  markRoomsDirty(): void {
    this.roomsDirty = true;
  }

  /** Removes empty rooms and pushes the room list to everyone in the lobby. */
  flushRooms(): void {
    for (const [id, r] of this.rooms) if (r.empty) this.rooms.delete(id);
    if (!this.roomsDirty) return;
    this.roomsDirty = false;
    const data = encode({ t: 'rooms', rooms: this.roomList() });
    for (const c of this.conns) if (!c.room && c.hello) c.sendRaw(data);
  }

  pingAll(): void {
    const ts = Date.now();
    const data = encode({ t: 'ping', ts });
    for (const c of this.conns) {
      // Lost networks and sleeping laptops send no close. Protocol pings are answered by the
      // browser itself, so a frozen background tab still counts as alive.
      if (ts - c.lastPong > DEAD_AFTER_MS) {
        c.ws.terminate();
        continue;
      }
      c.ws.ping();
      c.sendRaw(data);
    }
    for (const r of this.rooms.values()) {
      r.broadcast({ t: 'pings', pings: r.members.map((m) => [m.id, m.ping]) });
    }
  }
}

