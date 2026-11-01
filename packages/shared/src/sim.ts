import {
  BLUE,
  CF,
  END_PAUSE_TICKS,
  GOAL_PAUSE_TICKS,
  INPUT_DASH,
  INPUT_DOWN,
  INPUT_KICK,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_UP,
  KICKOFF_MASK,
  PAUSED,
  PHASE_END,
  PHASE_GOAL,
  PHASE_KICKOFF,
  PHASE_PLAYING,
  PLAYER_CMASK,
  RED,
  SPECTATORS,
  TEAM_CGROUP,
  TEAM_SIDE,
  TICK_RATE,
  type Phase,
  type PlayingTeam,
} from './constants';
import { crossesGoalLine, Disc, stepWorld } from './physics';
import { kickPowerFor, type GameSettings } from './settings';
import type { Stadium } from './stadium';

export interface SimPlayer {
  id: number;
  team: PlayingTeam;
  disc: Disc;
  input: number;
  prevInput: number;
  /** Kick button is held and the shot is charging. */
  charging: boolean;
  /** Ticks the kick has been held (capped at settings.chargeTicks). */
  charge: number;
  /** Ticks left during which a released shot still fires. */
  armed: number;
  /** Kick strength multiplier of the armed shot. */
  armedPower: number;
  /** Ticks until the next dash is available. */
  dashCd: number;
  /** Ticks since the last dash (capped), used for visuals. */
  dashT: number;
  /** Ticks since the last kick (capped), used for visuals. */
  kickT: number;
}

export type SimEvent =
  | { type: 'kick'; id: number; power: number; charge: number; x: number; y: number }
  | { type: 'dash'; id: number }
  | { type: 'goal'; team: PlayingTeam; scorer: number | null; assist: number | null; ownGoal: boolean; speed: number }
  | { type: 'victory'; team: PlayingTeam }
  | { type: 'reset' }
  | { type: 'kickoff' }
  | { type: 'gameover' };

/** Plain serializable game state, sent by the server every tick. */
export interface Snapshot {
  tick: number;
  phase: Phase;
  timer: number;
  time: number;
  red: number;
  blue: number;
  kickoffTeam: PlayingTeam;
  pauseTimer: number;
  playerMask: number;
  /** x, y, xspeed, yspeed for every stadium disc (ball first). */
  discs: number[];
  /** PLAYER_FIELDS numbers per player. */
  players: number[];
}

const PLAYER_FIELDS = 15;
const CAP = 1000;

export class Simulation {
  readonly stadium: Stadium;
  settings: GameSettings;
  tick = 0;
  phase: Phase = PHASE_KICKOFF;
  timer = 0;
  time = 0;
  red = 0;
  blue = 0;
  kickoffTeam: PlayingTeam = RED;
  pauseTimer = 0;
  playerMask = PLAYER_CMASK;
  /** Stadium discs, ball first. */
  readonly mapDiscs: Disc[];
  players: SimPlayer[] = [];
  /** mapDiscs followed by player discs, in player order. */
  private allDiscs: Disc[] = [];
  /** Most recent ball touchers (player ids), newest first. */
  private touches: number[] = [];
  private discPool = new Map<number, Disc>();

  constructor(stadium: Stadium, settings: GameSettings) {
    this.stadium = stadium;
    this.settings = settings;
    this.mapDiscs = stadium.discs.map((d) => Disc.from(d));
    this.rebuildDiscList();
  }

  get ball(): Disc {
    return this.mapDiscs[0];
  }

  get discs(): readonly Disc[] {
    return this.allDiscs;
  }

  getPlayer(id: number): SimPlayer | undefined {
    return this.players.find((p) => p.id === id);
  }

  private rebuildDiscList(): void {
    this.allDiscs = [...this.mapDiscs, ...this.players.map((p) => p.disc)];
  }

  private makePlayer(id: number, team: PlayingTeam): SimPlayer {
    let disc = this.discPool.get(id);
    if (!disc) {
      disc = new Disc();
      this.discPool.set(id, disc);
    }
    const pp = this.stadium.playerPhysics;
    disc.color = 0;
    disc.radius = pp.radius;
    disc.invMass = pp.invMass;
    disc.damping = pp.damping;
    disc.bCoef = pp.bCoef;
    disc.cMask = this.playerMask;
    disc.cGroup = TEAM_CGROUP[team] | pp.cGroup;
    disc.xgravity = pp.xgravity;
    disc.ygravity = pp.ygravity;
    disc.xspeed = 0;
    disc.yspeed = 0;
    return {
      id, team, disc, input: 0, prevInput: 0, charging: false, charge: 0, armed: 0, armedPower: 0,
      dashCd: 0, dashT: CAP, kickT: CAP,
    };
  }

  /** Adds a player mid-game; like the original they appear behind their own goal. */
  addPlayer(id: number, team: PlayingTeam): SimPlayer {
    this.removePlayer(id);
    const p = this.makePlayer(id, team);
    const points = team === RED ? this.stadium.redSpawnPoints : this.stadium.blueSpawnPoints;
    if (points.length === 0) {
      p.disc.x = TEAM_SIDE[team] * this.stadium.width;
      p.disc.y = 0;
    } else {
      const last = points[points.length - 1];
      p.disc.x = last.x;
      p.disc.y = last.y;
    }
    this.players.push(p);
    this.rebuildDiscList();
    return p;
  }

  removePlayer(id: number): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.touches = this.touches.filter((t) => t !== id);
    this.rebuildDiscList();
  }

  /** Kick-off positions: ball (or all discs with full reset) back to start, players to spawn spots. */
  resetPositions(): void {
    this.phase = PHASE_KICKOFF;
    const s = this.stadium;
    const n = s.fullReset ? s.discs.length : 1;
    for (let i = 0; i < n; i++) this.mapDiscs[i].assign(s.discs[i]);
    let red = 0;
    let blue = 0;
    this.players = this.players.map((old) => {
      const p = this.makePlayer(old.id, old.team);
      p.dashCd = old.dashCd;
      const idx = p.team === RED ? red++ : blue++;
      const points = p.team === RED ? s.redSpawnPoints : s.blueSpawnPoints;
      if (points.length === 0) {
        let k = (idx + 1) >> 1;
        if ((idx & 1) === 0) k = -k;
        p.disc.x = s.spawnDistance * TEAM_SIDE[p.team];
        p.disc.y = 55 * k;
      } else {
        const pt = points[Math.min(idx, points.length - 1)];
        p.disc.x = pt.x;
        p.disc.y = pt.y;
      }
      return p;
    });
    this.touches = [];
    this.rebuildDiscList();
  }

  setInput(id: number, input: number): void {
    const p = this.getPlayer(id);
    if (p) p.input = input;
  }

  /** Advances one tick. Events are pushed to `events` when given. */
  step(events?: SimEvent[]): void {
    if (this.pauseTimer > 0) {
      if (this.pauseTimer < PAUSED) this.pauseTimer--;
      return;
    }
    this.tick++;
    const s = this.settings;
    const pp = this.stadium.playerPhysics;
    const discs = this.allDiscs;

    for (const p of this.players) {
      const d = p.disc;
      const input = p.input;
      const prev = p.prevInput;
      const held = (input & INPUT_KICK) !== 0;

      if (held && (prev & INPUT_KICK) === 0) {
        p.charging = true;
        p.charge = 0;
      }
      if (p.charging) {
        if (held) {
          if (p.charge < s.chargeTicks) p.charge++;
        } else {
          p.charging = false;
          p.armed = s.kickGraceTicks + 1;
          p.armedPower = kickPowerFor(s, p.charge);
        }
      }
      if (p.armed > 0) {
        if (this.tryKick(p, discs, events)) p.armed = 0;
        else p.armed--;
      }

      if (p.dashCd > 0) p.dashCd--;
      if ((input & INPUT_DASH) !== 0 && (prev & INPUT_DASH) === 0 && p.dashCd === 0) this.tryDash(p, events);

      let x = 0;
      let y = 0;
      if (input & INPUT_UP) y--;
      if (input & INPUT_DOWN) y++;
      if (input & INPUT_LEFT) x--;
      if (input & INPUT_RIGHT) x++;
      if (x !== 0 || y !== 0) {
        if (x !== 0 && y !== 0) {
          x *= Math.SQRT1_2;
          y *= Math.SQRT1_2;
        }
        const acc = p.charging ? pp.kickingAcceleration : pp.acceleration;
        d.xspeed += x * acc;
        d.yspeed += y * acc;
      }
      d.damping = p.charging ? pp.kickingDamping : pp.damping;
      p.prevInput = input;
      if (p.dashT < CAP) p.dashT++;
      if (p.kickT < CAP) p.kickT++;
    }

    // Remember where scoring discs were to detect goal line crossings.
    const scoring: { d: Disc; x: number; y: number }[] = [];
    for (const d of discs) if ((d.cGroup & CF.score) !== 0) scoring.push({ d, x: d.x, y: d.y });

    stepWorld(discs, this.stadium);
    this.trackTouches();

    switch (this.phase) {
      case PHASE_KICKOFF: {
        this.playerMask = PLAYER_CMASK | KICKOFF_MASK[this.kickoffTeam];
        for (const p of this.players) p.disc.cMask = this.playerMask;
        const b = this.ball;
        if (b.xspeed * b.xspeed + b.yspeed * b.yspeed > 0) {
          this.phase = PHASE_PLAYING;
          events?.push({ type: 'kickoff' });
        }
        break;
      }
      case PHASE_PLAYING: {
        this.time += 1 / TICK_RATE;
        this.playerMask = PLAYER_CMASK;
        for (const p of this.players) p.disc.cMask = this.playerMask;
        let defended = SPECTATORS;
        let speed = 0;
        for (const sc of scoring) {
          defended = this.goalCrossed(sc.d.x, sc.d.y, sc.x, sc.y);
          if (defended !== SPECTATORS) {
            speed = Math.hypot(sc.d.xspeed, sc.d.yspeed);
            break;
          }
        }
        if (defended !== SPECTATORS) {
          const team: PlayingTeam = defended === RED ? BLUE : RED;
          this.phase = PHASE_GOAL;
          this.timer = GOAL_PAUSE_TICKS;
          this.kickoffTeam = defended as PlayingTeam;
          if (team === RED) this.red++;
          else this.blue++;
          events?.push({ type: 'goal', team, speed, ...this.attributeGoal(team) });
        } else if (this.timeUp()) {
          this.endGame(events);
        }
        break;
      }
      case PHASE_GOAL:
        this.timer--;
        if (this.timer <= 0) {
          const limit = this.settings.scoreLimit;
          if ((limit > 0 && (this.red >= limit || this.blue >= limit)) || this.timeUp()) {
            this.endGame(events);
          } else {
            this.resetPositions();
            events?.push({ type: 'reset' });
          }
        }
        break;
      case PHASE_END:
        this.timer--;
        if (this.timer === 0) events?.push({ type: 'gameover' });
        break;
    }
  }

  get overtime(): boolean {
    const limit = this.settings.timeLimit;
    return limit > 0 && this.time >= limit * 60 && this.red === this.blue;
  }

  private timeUp(): boolean {
    const limit = this.settings.timeLimit;
    return limit > 0 && this.time >= limit * 60 && this.red !== this.blue;
  }

  private endGame(events?: SimEvent[]): void {
    this.phase = PHASE_END;
    this.timer = END_PAUSE_TICKS;
    events?.push({ type: 'victory', team: this.red > this.blue ? RED : BLUE });
  }

  private goalCrossed(x: number, y: number, px: number, py: number): number {
    for (const g of this.stadium.goals) if (crossesGoalLine(g, x, y, px, py)) return g.team;
    return SPECTATORS;
  }

  private tryKick(p: SimPlayer, discs: Disc[], events?: SimEvent[]): boolean {
    const d = p.disc;
    const pp = this.stadium.playerPhysics;
    const strength = pp.kickStrength * p.armedPower;
    let kicked = false;
    for (const k of discs) {
      if ((k.cGroup & CF.kick) === 0 || k === d) continue;
      const rx = k.x - d.x;
      const ry = k.y - d.y;
      const dist = Math.sqrt(rx * rx + ry * ry);
      if (dist === 0 || dist - k.radius - d.radius >= 4) continue;
      const nx = rx / dist;
      const ny = ry / dist;
      k.xspeed += nx * strength * k.invMass;
      k.yspeed += ny * strength * k.invMass;
      const kb = -pp.kickback * p.armedPower;
      d.xspeed += nx * kb * d.invMass;
      d.yspeed += ny * kb * d.invMass;
      kicked = true;
      if (k === this.ball) this.touch(p.id);
      events?.push({ type: 'kick', id: p.id, power: p.armedPower, charge: p.charge / Math.max(1, this.settings.chargeTicks), x: k.x, y: k.y });
    }
    if (kicked) p.kickT = 0;
    return kicked;
  }

  private tryDash(p: SimPlayer, events?: SimEvent[]): void {
    const d = p.disc;
    let x = 0;
    let y = 0;
    if (p.input & INPUT_UP) y--;
    if (p.input & INPUT_DOWN) y++;
    if (p.input & INPUT_LEFT) x--;
    if (p.input & INPUT_RIGHT) x++;
    if (x === 0 && y === 0) {
      // No direction held: dash where we are already going.
      const v = Math.hypot(d.xspeed, d.yspeed);
      if (v < 0.05) return;
      x = d.xspeed / v;
      y = d.yspeed / v;
    } else if (x !== 0 && y !== 0) {
      x *= Math.SQRT1_2;
      y *= Math.SQRT1_2;
    }
    d.xspeed += x * this.settings.dashImpulse;
    d.yspeed += y * this.settings.dashImpulse;
    p.dashCd = this.settings.dashCooldownTicks;
    p.dashT = 0;
    events?.push({ type: 'dash', id: p.id });
  }

  private trackTouches(): void {
    const b = this.ball;
    for (const p of this.players) {
      const d = p.disc;
      const r = b.radius + d.radius + 0.5;
      const dx = b.x - d.x;
      const dy = b.y - d.y;
      if (dx * dx + dy * dy <= r * r) this.touch(p.id);
    }
  }

  private touch(id: number): void {
    if (this.touches[0] === id) return;
    this.touches = [id, ...this.touches.filter((t) => t !== id)].slice(0, 3);
  }

  private attributeGoal(team: PlayingTeam): { scorer: number | null; assist: number | null; ownGoal: boolean } {
    const teamOf = (id: number) => this.getPlayer(id)?.team;
    const scorer = this.touches[0] ?? null;
    if (scorer === null) return { scorer: null, assist: null, ownGoal: false };
    const ownGoal = teamOf(scorer) !== team;
    const second = this.touches[1];
    const assist = !ownGoal && second !== undefined && teamOf(second) === team ? second : null;
    return { scorer, assist, ownGoal };
  }

  // ---- serialization ----

  snapshot(): Snapshot {
    const discs: number[] = [];
    for (const d of this.mapDiscs) discs.push(d.x, d.y, d.xspeed, d.yspeed);
    const players: number[] = [];
    for (const p of this.players) {
      const d = p.disc;
      players.push(
        p.id, p.team, d.x, d.y, d.xspeed, d.yspeed, p.input, p.prevInput, p.charging ? 1 : 0, p.charge,
        p.armed, p.armedPower, p.dashCd, p.dashT, p.kickT,
      );
    }
    return {
      tick: this.tick,
      phase: this.phase,
      timer: this.timer,
      time: this.time,
      red: this.red,
      blue: this.blue,
      kickoffTeam: this.kickoffTeam,
      pauseTimer: this.pauseTimer,
      playerMask: this.playerMask,
      discs,
      players,
    };
  }

  load(s: Snapshot): void {
    this.tick = s.tick;
    this.phase = s.phase;
    this.timer = s.timer;
    this.time = s.time;
    this.red = s.red;
    this.blue = s.blue;
    this.kickoffTeam = s.kickoffTeam;
    this.pauseTimer = s.pauseTimer;
    this.playerMask = s.playerMask;
    for (let i = 0; i < this.mapDiscs.length; i++) {
      const d = this.mapDiscs[i];
      d.x = s.discs[i * 4];
      d.y = s.discs[i * 4 + 1];
      d.xspeed = s.discs[i * 4 + 2];
      d.yspeed = s.discs[i * 4 + 3];
    }
    const players: SimPlayer[] = [];
    for (let o = 0; o + PLAYER_FIELDS <= s.players.length; o += PLAYER_FIELDS) {
      const a = s.players;
      const p = this.makePlayer(a[o], a[o + 1] as PlayingTeam);
      const d = p.disc;
      d.x = a[o + 2];
      d.y = a[o + 3];
      d.xspeed = a[o + 4];
      d.yspeed = a[o + 5];
      p.input = a[o + 6];
      p.prevInput = a[o + 7];
      p.charging = a[o + 8] === 1;
      p.charge = a[o + 9];
      p.armed = a[o + 10];
      p.armedPower = a[o + 11];
      p.dashCd = a[o + 12];
      p.dashT = a[o + 13];
      p.kickT = a[o + 14];
      players.push(p);
    }
    this.players = players;
    this.rebuildDiscList();
  }
}
