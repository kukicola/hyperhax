import {
  BLUE,
  BUILTIN_MAPS,
  DEFAULT_MAP_ID,
  DEFAULT_SETTINGS,
  encode,
  INPUT_DASH,
  parseStadium,
  PAUSED,
  RED,
  sanitizeSettings,
  Simulation,
  SPECTATORS,
  type ChatKind,
  type GameSettings,
  type PlayerInfo,
  type RoomState,
  type RoomSummary,
  type ServerMessage,
  type SimEvent,
  type Stadium,
  type TeamId,
} from '@hyperhax/shared';
import type { Conn } from './conn';

/** Inputs beyond this many queued ticks are collapsed so a lagging client catches up. */
const MAX_QUEUE = 4;

export class Room {
  readonly members: Conn[] = [];
  readonly teams = new Map<number, TeamId>();
  adminId = 0;
  settings: GameSettings = { ...DEFAULT_SETTINGS };
  teamsLocked = false;
  mapId = DEFAULT_MAP_ID;
  mapSource = BUILTIN_MAPS[0].source;
  stadium: Stadium = parseStadium(this.mapSource);
  sim: Simulation | null = null;
  private events: SimEvent[] = [];

  constructor(
    readonly id: string,
    public name: string,
    readonly password: string,
    readonly maxPlayers: number,
    private readonly onChange: () => void,
  ) {}

  get empty(): boolean {
    return this.members.length === 0;
  }

  get playing(): boolean {
    return this.sim !== null;
  }

  summary(): RoomSummary {
    return {
      id: this.id,
      name: this.name,
      players: this.members.length,
      maxPlayers: this.maxPlayers,
      locked: this.password !== '',
      playing: this.playing,
      map: this.stadium.name,
    };
  }

  state(): RoomState {
    return {
      id: this.id,
      name: this.name,
      maxPlayers: this.maxPlayers,
      locked: this.password !== '',
      adminId: this.adminId,
      players: this.members.map((c): PlayerInfo => ({
        id: c.id,
        name: c.name,
        avatar: c.avatar,
        team: this.teams.get(c.id) ?? SPECTATORS,
        admin: c.id === this.adminId,
        ping: c.ping,
      })),
      settings: this.settings,
      teamsLocked: this.teamsLocked,
      mapId: this.mapId,
      mapName: this.stadium.name,
      playing: this.playing,
      paused: this.sim !== null && this.sim.pauseTimer === PAUSED,
    };
  }

  broadcast(msg: ServerMessage, except?: Conn): void {
    const data = encode(msg);
    for (const c of this.members) if (c !== except) c.sendRaw(data);
  }

  broadcastState(): void {
    this.broadcast({ t: 'room', room: this.state() });
    this.onChange();
  }

  system(text: string, kind: ChatKind = 'system'): void {
    this.broadcast({ t: 'chat', kind, text });
  }

  isAdmin(c: Conn): boolean {
    return c.id === this.adminId;
  }

  join(c: Conn): void {
    this.members.push(c);
    this.teams.set(c.id, SPECTATORS);
    c.room = this;
    c.resetInputs();
    if (this.adminId === 0) this.adminId = c.id;
    c.send({ t: 'map', id: this.mapId, source: this.mapSource });
    c.send({ t: 'joined', room: this.state() });
    if (this.sim) c.send({ t: 'gameStart', settings: this.settings });
    this.system(`${c.name} joined`, 'join');
    this.broadcastState();
  }

  leave(c: Conn, reason?: string): void {
    const i = this.members.indexOf(c);
    if (i < 0) return;
    this.members.splice(i, 1);
    this.teams.delete(c.id);
    this.sim?.removePlayer(c.id);
    c.room = null;
    c.send({ t: 'left', reason });
    if (this.adminId === c.id) {
      this.adminId = this.members[0]?.id ?? 0;
      const admin = this.members[0];
      if (admin) this.system(`${admin.name} is now the room admin`);
    }
    if (this.members.length === 0) {
      this.sim = null;
      this.onChange();
      return;
    }
    this.system(`${c.name} left${reason ? ` (${reason})` : ''}`, 'leave');
    this.broadcastState();
  }

  chat(c: Conn, text: string): void {
    if (/^[/!]\w/.test(text)) {
      this.command(c, text.slice(1));
      return;
    }
    this.broadcast({ t: 'chat', kind: 'chat', from: c.id, name: c.name, text });
  }

  private reply(c: Conn, text: string): void {
    c.send({ t: 'chat', kind: 'system', text });
  }

  /** Chat commands: `/name args` or `!name args`. */
  private command(c: Conn, input: string): void {
    const [name, ...rest] = input.trim().split(/\s+/);
    const arg = rest.join(' ');
    const cmd = name.toLowerCase();
    const adminOnly = ['ball', 'kickoff', 'swap', 'pause', 'admin', 'start', 'stop'];
    if (adminOnly.includes(cmd) && !this.isAdmin(c)) return this.reply(c, `Only the room admin can use /${cmd}.`);
    switch (cmd) {
      case 'help':
      case 'commands':
        this.reply(c, 'Commands: /ball (ball back to centre), /kickoff (reset positions), /swap (swap teams), /pause, /start, /stop, /admin <name>');
        return;
      case 'ball':
        if (!this.sim) return this.reply(c, 'No game is running.');
        this.sim.resetBall();
        this.system(`${c.name} put the ball back on the centre spot`);
        return;
      case 'kickoff':
        if (!this.sim) return this.reply(c, 'No game is running.');
        this.sim.resetPositions();
        this.system(`${c.name} reset positions for a kick-off`);
        return;
      case 'swap':
        if (this.sim) return this.reply(c, 'Stop the game before swapping teams.');
        this.swapTeams();
        return;
      case 'pause':
        if (!this.sim) return this.reply(c, 'No game is running.');
        this.togglePause();
        return;
      case 'start':
        this.start();
        return;
      case 'stop':
        this.stop();
        return;
      case 'admin': {
        const q = arg.toLowerCase();
        const target = this.members.find((m) => m.name.toLowerCase() === q) ?? this.members.find((m) => q && m.name.toLowerCase().startsWith(q));
        if (!target) return this.reply(c, `No player called "${arg}".`);
        this.giveAdmin(target.id);
        return;
      }
      default:
        this.reply(c, `Unknown command /${cmd}. Type /help for the list.`);
    }
  }

  giveAdmin(id: number): void {
    const target = this.members.find((m) => m.id === id);
    if (!target || this.adminId === id) return;
    this.adminId = id;
    this.system(`${target.name} is now the room admin`);
    this.broadcastState();
  }

  swapTeams(): void {
    if (this.sim) return;
    for (const [id, team] of this.teams) {
      if (team === RED) this.teams.set(id, BLUE);
      else if (team === BLUE) this.teams.set(id, RED);
    }
    this.system('Teams swapped');
    this.broadcastState();
  }

  setTeam(by: Conn, id: number, team: TeamId): void {
    const target = this.members.find((m) => m.id === id);
    if (!target) return;
    const admin = this.isAdmin(by);
    if (!admin && (by.id !== id || this.teamsLocked)) return;
    if (this.teams.get(id) === team) return;
    this.teams.set(id, team);
    if (this.sim) {
      if (team === SPECTATORS) this.sim.removePlayer(id);
      else this.sim.addPlayer(id, team);
    }
    target.resetInputs();
    this.broadcastState();
  }

  randomize(): void {
    if (this.sim) return;
    const ids = this.members.map((m) => m.id).sort(() => Math.random() - 0.5);
    ids.forEach((id, i) => this.teams.set(id, i % 2 === 0 ? RED : BLUE));
    this.broadcastState();
  }

  start(): void {
    if (this.sim) return;
    const sim = new Simulation(this.stadium, this.settings);
    for (const c of this.members) {
      const team = this.teams.get(c.id) ?? SPECTATORS;
      if (team !== SPECTATORS) sim.addPlayer(c.id, team);
      c.resetInputs();
    }
    sim.resetPositions();
    this.sim = sim;
    this.broadcast({ t: 'gameStart', settings: this.settings });
    this.broadcastState();
  }

  stop(): void {
    if (!this.sim) return;
    this.sim = null;
    this.broadcast({ t: 'gameStop' });
    this.broadcastState();
  }

  togglePause(): void {
    const sim = this.sim;
    if (!sim) return;
    sim.pauseTimer = sim.pauseTimer === PAUSED ? PAUSED - 1 : PAUSED;
    this.broadcastState();
  }

  updateSettings(patch: Partial<GameSettings>, teamsLocked?: boolean): void {
    if (typeof teamsLocked === 'boolean') this.teamsLocked = teamsLocked;
    if (!this.sim) this.settings = sanitizeSettings(this.settings, patch);
    this.broadcastState();
  }

  setMap(id: string, source: string, stadium: Stadium): void {
    if (this.sim) return;
    this.mapId = id;
    this.mapSource = source;
    this.stadium = stadium;
    this.broadcast({ t: 'map', id, source });
    this.system(`Stadium changed to ${stadium.name}`);
    this.broadcastState();
  }

  /** Runs one simulation tick and sends a snapshot to everyone. */
  tick(sendSnapshot: boolean): void {
    const sim = this.sim;
    if (!sim) return;
    for (const c of this.members) {
      const q = c.inputs;
      if (!sim.getPlayer(c.id)) {
        if (q.length) c.ack = q[q.length - 1].s;
        q.length = 0;
        continue;
      }
      let next = q.shift();
      // Collapse a backlog, keeping dash presses that would otherwise be lost.
      while (next && q.length > MAX_QUEUE) {
        const after = q.shift()!;
        if (next.b & INPUT_DASH) after.b |= INPUT_DASH;
        next = after;
      }
      if (next) {
        c.bits = next.b;
        c.ack = next.s;
      }
      sim.setInput(c.id, c.bits);
    }

    this.events.length = 0;
    sim.step(this.events);
    for (const e of this.events) this.handleEvent(e);
    if (!this.sim || !sendSnapshot) return;

    const packed = encode(sim.snapshot());
    for (const c of this.members) c.sendRaw(encode({ t: 's', a: c.ack, q: c.inputs.length, s: packed }));
  }

  private nameOf(id: number | null): string {
    return this.members.find((m) => m.id === id)?.name ?? 'someone';
  }

  private handleEvent(e: SimEvent): void {
    switch (e.type) {
      case 'goal': {
        this.broadcast({ t: 'goal', team: e.team, scorer: e.scorer, assist: e.assist, ownGoal: e.ownGoal, speed: e.speed });
        let text = `⚽ ${e.team === RED ? 'Red' : 'Blue'} scores!`;
        if (e.scorer !== null) {
          text = e.ownGoal ? `🙈 Own goal by ${this.nameOf(e.scorer)}` : `⚽ Goal by ${this.nameOf(e.scorer)}`;
          if (e.assist !== null) text += ` · assist ${this.nameOf(e.assist)}`;
        }
        this.system(text, 'goal');
        break;
      }
      case 'victory':
        this.broadcast({ t: 'victory', team: e.team });
        this.system(`🏆 ${e.team === RED ? 'Red' : 'Blue'} team wins ${this.sim?.red}–${this.sim?.blue}!`, 'goal');
        break;
      case 'gameover':
        this.stop();
        break;
      case 'ballReset':
        if (e.reason === 'out') this.system('Ball was stuck out of play and was dropped back onto the pitch');
        break;
      default:
        break;
    }
  }
}
