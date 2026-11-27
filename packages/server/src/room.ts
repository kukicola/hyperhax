import {
  BLUE,
  BUILTIN_MAPS,
  DEFAULT_MAP_ID,
  DEFAULT_SETTINGS,
  encode,
  INPUT_DASH,
  parseStadium,
  PAUSED,
  PHASE_PLAYING,
  RED,
  sanitizeSettings,
  SERIES_WINS,
  seriesGameSettings,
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
import { MatchStats } from './stats';
import { seriesWeight, type ProfileStore } from './store';

/** Queued input beyond this many 60 Hz ticks' worth is collapsed so a lagging client catches up. */
const MAX_QUEUE = 4;

const COLOR_NAMES = { [RED]: 'Red', [BLUE]: 'Blue' } as const;

/** A best-of-3 series in progress. Counts are kept for the colors the teams have now. */
interface Series {
  /** 1-based number of the current game. */
  game: number;
  /** Games won. */
  red: number;
  blue: number;
  /** Score of every finished game. */
  games: { red: number; blue: number }[];
  /** Seconds played in finished games. */
  time: number;
  /** Teams have switched colors since the first game. */
  swapped: boolean;
  /** A team has won the series; only the last game's end pause is left. */
  over: boolean;
}

export class Room {
  readonly members: Conn[] = [];
  readonly teams = new Map<number, TeamId>();
  adminId = 0;
  settings: GameSettings = { ...DEFAULT_SETTINGS };
  teamsLocked = false;
  ranked = true;
  /** Start a best-of-3 series instead of a single match. */
  bestOf3 = true;
  mapId = DEFAULT_MAP_ID;
  mapSource = BUILTIN_MAPS[0].source;
  stadium: Stadium = parseStadium(this.mapSource);
  sim: Simulation | null = null;
  private stats: MatchStats | null = null;
  private series: Series | null = null;
  /** When the next simulation step is due (performance.now() ms). */
  private nextTick = 0;
  private events: SimEvent[] = [];

  constructor(
    readonly id: string,
    public name: string,
    readonly password: string,
    readonly maxPlayers: number,
    private readonly store: ProfileStore,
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
      ranked: this.ranked,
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
        profileId: c.profile?.id ?? '',
        rating: c.profile ? this.store.rating(c.profile.id) : 0,
        name: c.name,
        avatar: c.avatar,
        team: this.teams.get(c.id) ?? SPECTATORS,
        admin: c.id === this.adminId,
        ping: c.ping,
      })),
      settings: this.settings,
      teamsLocked: this.teamsLocked,
      ranked: this.ranked,
      bestOf3: this.bestOf3,
      series: this.series && { game: this.series.game, red: this.series.red, blue: this.series.blue },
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

  join(c: Conn, team: TeamId = SPECTATORS): void {
    this.members.push(c);
    this.teams.set(c.id, team);
    if (this.sim && team !== SPECTATORS) this.sim.addPlayer(c.id, team);
    if (this.adminId === 0) this.adminId = c.id;
    this.enter(c);
    this.system(`${c.name} joined`, 'join');
    this.broadcastState();
  }

  /** Moves a player's seat (team, disc, admin, match stats) from a stale connection to a new one. */
  replace(old: Conn, c: Conn): void {
    // All of that is keyed by id, so swapping ids moves it without touching the match.
    [old.id, c.id] = [c.id, old.id];
    this.members[this.members.indexOf(old)] = c;
    old.room = null;
    // The old socket may be a live tab; closing it would only make that tab reconnect and rejoin.
    old.send({ t: 'welcome', id: old.id });
    old.send({ t: 'left', reason: 'you continued in another tab or on another device' });
    c.send({ t: 'welcome', id: c.id });
    this.enter(c);
    this.system(`${c.name} reconnected`, 'join');
    this.broadcastState();
  }

  private enter(c: Conn): void {
    c.room = this;
    c.resetInputs();
    c.send({ t: 'map', id: this.mapId, source: this.mapSource });
    c.send({ t: 'joined', room: this.state() });
    if (this.sim) c.send({ t: 'gameStart', settings: this.sim.settings });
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
      this.series = null;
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

  /** Records the finished match (a single game or a whole series): careers and ratings, then the summary for everyone. */
  private finishMatch(winner: 1 | 2): void {
    const sim = this.sim;
    const stats = this.stats;
    if (!sim || !stats) return;
    this.stats = null;
    const series = this.series;
    const teams = this.members.flatMap((m) => {
      const team = this.teams.get(m.id);
      return m.profile && (team === RED || team === BLUE) ? [{ profileId: m.profile.id, team: team as 1 | 2 }] : [];
    });
    // Only ranked matches with someone on both sides count.
    const rated = this.ranked && teams.some((t) => t.team === RED) && teams.some((t) => t.team === BLUE);
    const mvp = stats.mvp(winner);
    // A series won 2-0 moves ratings more than one won 2-1.
    const weight = series ? seriesWeight(winner === RED ? series.blue : series.red) : 1;
    const ratings = this.store.applyMatch({ winner, teams, stats: stats.careers(), mvp, weight }, rated);
    const score = series
      ? { red: series.red, blue: series.blue, games: series.games, duration: Math.round(series.time) }
      : { red: sim.red, blue: sim.blue, games: null, duration: Math.round(sim.time) };
    const summary = stats.summary({ ...score, winner, map: this.stadium.name, ranked: this.ranked, rated }, ratings, mvp);
    this.broadcast({ t: 'matchEnd', summary });
    for (const m of this.members) {
      const p = m.profile && this.store.get(m.profile.id);
      if (p) {
        m.profile = p;
        m.send({ t: 'me', profile: p });
      }
    }
    this.broadcastState();
  }

  /** Splits the players currently in teams (or everyone, if fewer than two are) by rating. */
  balanceTeams(): void {
    if (this.sim) return;
    let pool = this.members.filter((m) => this.teams.get(m.id) !== SPECTATORS);
    if (pool.length < 2) pool = [...this.members];
    const rating = (m: Conn) => (m.profile ? this.store.rating(m.profile.id) : 0);
    pool.sort((a, b) => rating(b) - rating(a));
    const cap = Math.ceil(pool.length / 2);
    const sum = { [RED]: 0, [BLUE]: 0 };
    const count = { [RED]: 0, [BLUE]: 0 };
    for (const m of pool) {
      let team: 1 | 2 = sum[RED] <= sum[BLUE] ? RED : BLUE;
      if (count[team] >= cap) team = team === RED ? BLUE : RED;
      this.teams.set(m.id, team);
      sum[team] += rating(m);
      count[team]++;
    }
    this.system(`Teams balanced by rating (avg ${Math.round(sum[RED] / Math.max(1, count[RED]))} vs ${Math.round(sum[BLUE] / Math.max(1, count[BLUE]))})`);
    this.broadcastState();
  }

  swapTeams(): void {
    if (this.sim) return;
    this.flipColors();
    this.system('Teams swapped');
    this.broadcastState();
  }

  /** Red players become blue and the other way round, which also switches their sides of the pitch. */
  private flipColors(): void {
    for (const [id, team] of this.teams) {
      if (team === RED) this.teams.set(id, BLUE);
      else if (team === BLUE) this.teams.set(id, RED);
    }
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

  /** Starts a match: a single game, or the first game of a best-of-3 series. */
  start(): void {
    if (this.sim) return;
    this.stats = new MatchStats((connId) => {
      const m = this.members.find((x) => x.id === connId);
      return m?.profile ? { connId, profileId: m.profile.id, name: m.name, avatar: m.avatar } : undefined;
    });
    this.series = this.bestOf3 ? { game: 1, red: 0, blue: 0, games: [], time: 0, swapped: false, over: false } : null;
    this.startGame();
  }

  private startGame(): void {
    // The decider of a series has its own limits.
    const settings = this.series ? seriesGameSettings(this.settings, this.series.game) : this.settings;
    const sim = new Simulation(this.stadium, settings);
    for (const c of this.members) {
      const team = this.teams.get(c.id) ?? SPECTATORS;
      if (team !== SPECTATORS) sim.addPlayer(c.id, team);
      c.resetInputs();
    }
    sim.resetPositions();
    this.sim = sim;
    this.broadcast({ t: 'gameStart', settings });
    this.broadcastState();
  }

  /** Between games of a series: the teams switch sides and the next game starts. */
  private nextGame(): void {
    const s = this.series;
    if (!s) return;
    this.flipColors();
    [s.red, s.blue] = [s.blue, s.red];
    s.games = s.games.map((g) => ({ red: g.blue, blue: g.red }));
    s.swapped = !s.swapped;
    s.game++;
    this.stats?.nextGame(s.swapped);
    this.startGame();
    const { scoreLimit, timeLimit } = this.sim!.settings;
    const limits = [scoreLimit && `first to ${scoreLimit}`, timeLimit && `${timeLimit} min`].filter(Boolean).join(' or ') || 'no limits';
    this.system(`Game ${s.game}${s.game === 3 ? ' (decider)' : ''}: sides switched, ${limits}`);
  }

  stop(): void {
    if (!this.sim) return;
    this.sim = null;
    this.series = null;
    this.broadcast({ t: 'gameStop' });
    this.broadcastState();
  }

  togglePause(): void {
    const sim = this.sim;
    if (!sim) return;
    sim.pauseTimer = sim.pauseTimer === PAUSED ? PAUSED - 1 : PAUSED;
    this.broadcastState();
  }

  updateSettings(patch: Partial<GameSettings>, teamsLocked?: boolean, ranked?: boolean, bestOf3?: boolean): void {
    if (typeof teamsLocked === 'boolean') this.teamsLocked = teamsLocked;
    if (!this.sim) {
      this.settings = sanitizeSettings(this.settings, patch);
      // Not switchable mid-match, so nobody can make a lost game unranked.
      if (typeof ranked === 'boolean' && ranked !== this.ranked) {
        this.ranked = ranked;
        this.system(ranked ? 'Matches are now ranked' : 'Matches are now unranked: ratings and stats will not change');
      }
      if (typeof bestOf3 === 'boolean' && bestOf3 !== this.bestOf3) {
        this.bestOf3 = bestOf3;
        this.system(bestOf3 ? 'Matches are now best of 3' : 'Matches are now a single game');
      }
    }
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

  /** Runs the simulation steps that are due at its tick rate, catching up if the server was busy. */
  advance(now: number): void {
    const sim = this.sim;
    if (!sim) {
      this.nextTick = 0;
      return;
    }
    const stepMs = 1000 / sim.tickRate;
    if (!this.nextTick || now - this.nextTick > 250) this.nextTick = now;
    for (let n = 0; now >= this.nextTick && n < 8 && this.sim; n++) {
      this.nextTick += stepMs;
      // Only the newest state of a catch-up burst is worth sending.
      this.tick(now < this.nextTick);
    }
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
      while (next && q.length > Math.round(MAX_QUEUE / sim.k)) {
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
    this.stats?.tick(sim, this.events, sim.phase === PHASE_PLAYING);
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
      case 'victory': {
        const sim = this.sim;
        const s = this.series;
        if (!sim) break;
        const team = COLOR_NAMES[e.team];
        if (!s) {
          this.broadcast({ t: 'victory', team: e.team });
          this.finishMatch(e.team);
          this.system(`🏆 ${team} team wins ${sim.red}–${sim.blue}!`, 'goal');
          break;
        }
        if (e.team === RED) s.red++;
        else s.blue++;
        s.games.push({ red: sim.red, blue: sim.blue });
        s.time += sim.time;
        s.over = Math.max(s.red, s.blue) >= SERIES_WINS;
        this.broadcast({ t: 'victory', team: e.team, series: { game: s.game, red: s.red, blue: s.blue, over: s.over } });
        if (s.over) {
          this.finishMatch(e.team);
          this.system(`🏆 ${team} team wins the series ${Math.max(s.red, s.blue)}–${Math.min(s.red, s.blue)}!`, 'goal');
        } else {
          this.system(`${team} wins game ${s.game} ${sim.red}–${sim.blue} · series ${s.red}–${s.blue} (red–blue)`, 'goal');
          this.broadcastState();
        }
        break;
      }
      case 'gameover':
        if (this.series && !this.series.over) this.nextGame();
        else this.stop();
        break;
      case 'ballReset':
        if (e.reason === 'out') this.system('Ball was stuck out of play and was dropped back onto the pitch');
        break;
      default:
        break;
    }
  }
}
