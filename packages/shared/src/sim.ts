import {
  BLUE,
  CF,
  END_PAUSE_TICKS,
  GOAL_PAUSE_TICKS,
  INPUT_DASH,
  INPUT_KICK,
  KICK_MARGIN,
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
import { inputAxes } from './input';
import { scaleRules, scaleStadium, tickScale } from './tickrate';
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
  /** onTarget: the ball's path after the kick heads into the opponents' goal. speed: ball speed after the kick. */
  | { type: 'kick'; id: number; power: number; charge: number; x: number; y: number; onTarget: boolean; speed: number }
  /** A defender touched a ball an opponent had sent towards their goal. */
  | { type: 'save'; id: number }
  | { type: 'dash'; id: number }
  | { type: 'goal'; team: PlayingTeam; scorer: number | null; assist: number | null; ownGoal: boolean; speed: number }
  | { type: 'victory'; team: PlayingTeam }
  | { type: 'reset' }
  | { type: 'ballReset'; reason: 'out' | 'command' }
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
  outTicks: number;
  /** x, y, xspeed, yspeed for every stadium disc (ball first). */
  discs: number[];
  /** PLAYER_FIELDS numbers per player. */
  players: number[];
}

/** Numbers per player in Snapshot.players, and the offsets of fields used outside the simulation. */
export const PLAYER_FIELDS = 15;
export const PF_ARMED_POWER = 11;
export const PF_DASH_T = 13;
export const PF_KICK_T = 14;
const CAP = 1000;
/** Ticks the ball may stay out of play before it is dropped back onto the pitch. */
const OUT_OF_PLAY_TICKS = 90;
const axes = { x: 0, y: 0 };
/** An attacker's touch this recent still owns a goal that a defender only deflected in. */
const DEFLECTION_TICKS = 180;

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const cross = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

interface Touch {
  id: number;
  tick: number;
  /** The player kicked the ball (as opposed to it bouncing off them). */
  kick: boolean;
}

export class Simulation {
  /** Stadium with physics converted to the tick rate (geometry unchanged). */
  readonly stadium: Stadium;
  /** Settings as chosen in the room (durations in original 60 Hz ticks). */
  readonly settings: GameSettings;
  /** Settings converted to this tick rate; use these with tick counters like charge or dashCd. */
  readonly rules: GameSettings;
  readonly tickRate: number;
  /** Step length relative to 1/60 s. */
  readonly k: number;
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
  /** Recent ball touches, newest first; consecutive touches by one player are merged. */
  private touches: Touch[] = [];
  /** Players who touched the ball during the current tick. */
  private touchedNow: number[] = [];
  private outTicks = 0;
  private discPool = new Map<number, Disc>();

  /** tickRate is only overridden by tests, to compare with the original 60 Hz physics. */
  constructor(stadium: Stadium, settings: GameSettings, tickRate: number = TICK_RATE) {
    this.tickRate = tickRate;
    this.k = tickScale(tickRate);
    this.stadium = scaleStadium(stadium, this.k);
    this.settings = settings;
    this.rules = scaleRules(settings, this.k);
    this.mapDiscs = this.stadium.discs.map((d) => Disc.from(d));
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
    this.touches = this.touches.filter((t) => t.id !== id);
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
      // Fresh player state: everyone starts the kick-off with dash ready and no charge.
      const p = this.makePlayer(old.id, old.team);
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
      if (this.pauseTimer < PAUSED) this.pauseTimer = Math.max(0, this.pauseTimer - this.k);
      return;
    }
    this.tick++;
    const s = this.rules;
    const pp = this.stadium.playerPhysics;
    const discs = this.allDiscs;
    // For saves: the goal the ball is heading into before anyone touches it this tick.
    const threat = this.phase === PHASE_PLAYING ? this.goalHeading() : SPECTATORS;
    const threatBy = this.touches[0]?.id;
    this.touchedNow.length = 0;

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

      const { x, y } = inputAxes(input, axes);
      if (x !== 0 || y !== 0) {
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

    this.preventTunneling(discs);
    stepWorld(discs, this.stadium);
    this.trackTouches();
    if (threat !== SPECTATORS && events && threatBy !== undefined) {
      const shooterTeam = this.getPlayer(threatBy)?.team;
      const saver = shooterTeam !== threat ? this.touchedNow.find((id) => this.getPlayer(id)?.team === threat) : undefined;
      if (saver !== undefined) events.push({ type: 'save', id: saver });
    }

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
        this.time += 1 / this.tickRate;
        this.playerMask = PLAYER_CMASK;
        for (const p of this.players) p.disc.cMask = this.playerMask;
        let defended = SPECTATORS;
        let speed = 0;
        for (const sc of scoring) {
          defended = this.goalCrossed(sc.d.x, sc.d.y, sc.x, sc.y);
          if (defended !== SPECTATORS) {
            speed = Math.hypot(sc.d.xspeed, sc.d.yspeed) / this.k;
            break;
          }
        }
        if (defended !== SPECTATORS) {
          const team: PlayingTeam = defended === RED ? BLUE : RED;
          this.phase = PHASE_GOAL;
          this.timer = Math.round(GOAL_PAUSE_TICKS / this.k);
          this.kickoffTeam = defended as PlayingTeam;
          if (team === RED) this.red++;
          else this.blue++;
          events?.push({ type: 'goal', team, speed, ...this.attributeGoal(team) });
        } else if (this.timeUp()) {
          this.endGame(events);
        } else {
          this.recoverBall(events);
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
    this.timer = Math.round(END_PAUSE_TICKS / this.k);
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
      if (dist === 0 || dist - k.radius - d.radius >= KICK_MARGIN) continue;
      const nx = rx / dist;
      const ny = ry / dist;
      k.xspeed += nx * strength * k.invMass;
      k.yspeed += ny * strength * k.invMass;
      const kb = -pp.kickback * p.armedPower;
      d.xspeed += nx * kb * d.invMass;
      d.yspeed += ny * kb * d.invMass;
      kicked = true;
      if (k === this.ball) this.touch(p.id, true);
      if (events) {
        const heading = k === this.ball ? this.goalHeading() : SPECTATORS;
        events.push({
          type: 'kick', id: p.id, power: p.armedPower, charge: p.charge / Math.max(1, this.rules.chargeTicks), x: k.x, y: k.y,
          // Speeds in events are in original (60 Hz) units at any tick rate.
          onTarget: heading !== SPECTATORS && heading !== p.team, speed: Math.hypot(k.xspeed, k.yspeed) / this.k,
        });
      }
    }
    if (kicked) p.kickT = 0;
    return kicked;
  }

  private tryDash(p: SimPlayer, events?: SimEvent[]): void {
    const d = p.disc;
    let { x, y } = inputAxes(p.input, axes);
    const len = Math.hypot(x, y);
    if (len > 0) {
      x /= len;
      y /= len;
    } else {
      // No direction held: dash where we are already going.
      const v = Math.hypot(d.xspeed, d.yspeed);
      if (v < 0.05) return;
      x = d.xspeed / v;
      y = d.yspeed / v;
    }
    d.xspeed += x * this.rules.dashImpulse;
    d.yspeed += y * this.rules.dashImpulse;
    p.dashCd = this.rules.dashCooldownTicks;
    p.dashT = 0;
    events?.push({ type: 'dash', id: p.id });
  }

  /**
   * Very hard shots can move the ball further than its radius in one step and pass straight
   * through a thin wall. For fast discs, stop at the first straight segment they would cross
   * and bounce off it, as if the collision had been caught.
   */
  private preventTunneling(discs: readonly Disc[]): void {
    const { segments, vertices } = this.stadium;
    for (const d of discs) {
      if (d.invMass === 0) continue;
      const vx = d.xspeed;
      const vy = d.yspeed;
      if (vx * vx + vy * vy < d.radius * d.radius * 0.5) continue;
      let best: { t: number; nx: number; ny: number; bCoef: number } | null = null;
      for (const s of segments) {
        if (Number.isFinite(s.curveF)) continue;
        if ((s.cMask & d.cGroup) === 0 || (s.cGroup & d.cMask) === 0) continue;
        const a = vertices[s.v0];
        const b = vertices[s.v1];
        const ex = b.x - a.x;
        const ey = b.y - a.y;
        const len2 = ex * ex + ey * ey;
        if (!(len2 > 0)) continue; // zero-length segment
        const d0 = s.normalX * (d.x - a.x) + s.normalY * (d.y - a.y);
        const d1 = s.normalX * (d.x + vx - a.x) + s.normalY * (d.y + vy - a.y);
        const side = d0 >= 0 ? 1 : -1;
        if (s.bias !== 0 && side !== Math.sign(s.bias)) continue; // one-sided wall, passing from the open side
        const before = d0 * side;
        const after = d1 * side;
        if (before <= 0 || after >= 0) continue; // the center does not cross the wall line
        const t = Math.max(0, (before - d.radius) / (before - after));
        // Where the center is when it touches; must be alongside the segment.
        const cx = d.x + vx * t;
        const cy = d.y + vy * t;
        const u = ((cx - a.x) * ex + (cy - a.y) * ey) / len2;
        if (u < 0 || u > 1) continue;
        if (!best || t < best.t) best = { t, nx: s.normalX * side, ny: s.normalY * side, bCoef: s.bCoef };
      }
      if (!best) continue;
      d.x += vx * best.t;
      d.y += vy * best.t;
      const vn = vx * best.nx + vy * best.ny;
      if (vn < 0) {
        const k = vn * (d.bCoef * best.bCoef + 1);
        d.xspeed -= best.nx * k;
        d.yspeed -= best.ny * k;
      }
    }
  }

  /** Whether the ball is somewhere it cannot be played from (outside the pitch, not in a goal). */
  private ballOutOfPlay(): boolean {
    const bg = this.stadium.bg;
    if (bg.width <= 0 || bg.height <= 0) return false;
    const b = this.ball;
    const span = Math.max(0, ...this.stadium.goals.map((g) => Math.max(Math.abs(g.p0y), Math.abs(g.p1y))));
    const margin = b.radius + 2;
    return Math.abs(b.y) > bg.height + margin || (Math.abs(b.x) > bg.width + margin && Math.abs(b.y) > span + margin);
  }

  private recoverBall(events?: SimEvent[]): void {
    if (!this.ballOutOfPlay()) {
      this.outTicks = 0;
      return;
    }
    if (++this.outTicks < OUT_OF_PLAY_TICKS / this.k) return;
    this.outTicks = 0;
    const bg = this.stadium.bg;
    const b = this.ball;
    const inset = 30;
    b.x = Math.max(-bg.width + inset, Math.min(bg.width - inset, b.x));
    b.y = Math.max(-bg.height + inset, Math.min(bg.height - inset, b.y));
    b.xspeed = 0;
    b.yspeed = 0;
    events?.push({ type: 'ballReset', reason: 'out' });
  }

  /** Puts the ball back on the centre spot without stopping the game. */
  resetBall(events?: SimEvent[]): void {
    this.ball.assign(this.stadium.discs[0]);
    this.outTicks = 0;
    events?.push({ type: 'ballReset', reason: 'command' });
  }

  private trackTouches(): void {
    const b = this.ball;
    for (const p of this.players) {
      const d = p.disc;
      const r = b.radius + d.radius + 0.5;
      const dx = b.x - d.x;
      const dy = b.y - d.y;
      if (dx * dx + dy * dy <= r * r) this.touch(p.id, false);
    }
  }

  /** Player who touched the ball last, if any. */
  get lastToucher(): number | null {
    return this.touches[0]?.id ?? null;
  }

  /**
   * Team defending the goal the ball is rolling into, if its path (until it would stop,
   * ignoring walls and players) crosses a goal line; SPECTATORS otherwise.
   */
  private goalHeading(): number {
    const b = this.ball;
    const v = Math.hypot(b.xspeed, b.yspeed);
    if (v < 0.5) return SPECTATORS;
    const reach = b.damping < 1 ? v / (1 - b.damping) : 1e4;
    const ex = b.x + (b.xspeed / v) * reach;
    const ey = b.y + (b.yspeed / v) * reach;
    for (const g of this.stadium.goals) {
      if (segmentsCross(b.x, b.y, ex, ey, g.p0x, g.p0y, g.p1x, g.p1y)) return g.team;
    }
    return SPECTATORS;
  }

  private touch(id: number, kick: boolean): void {
    if (!this.touchedNow.includes(id)) this.touchedNow.push(id);
    const last = this.touches[0];
    if (last && last.id === id) {
      last.tick = this.tick;
      last.kick ||= kick;
      return;
    }
    this.touches.unshift({ id, tick: this.tick, kick });
    if (this.touches.length > 8) this.touches.length = 8;
  }

  /**
   * Who scored. A defender's touch only makes it an own goal when they kicked the ball or
   * no attacker touched it recently; a keeper merely deflecting a shot does not steal the goal.
   */
  private attributeGoal(team: PlayingTeam): { scorer: number | null; assist: number | null; ownGoal: boolean } {
    const teamOf = (id: number) => this.getPlayer(id)?.team;
    const list = this.touches;
    if (!list.length) return { scorer: null, assist: null, ownGoal: false };
    let i = 0;
    if (teamOf(list[0].id) !== team) {
      const attacker = list.findIndex((t) => teamOf(t.id) === team);
      const defenderKicked = list.slice(0, attacker < 0 ? list.length : attacker).some((t) => t.kick);
      if (attacker < 0 || defenderKicked || this.tick - list[attacker].tick > DEFLECTION_TICKS / this.k) {
        return { scorer: list[0].id, assist: null, ownGoal: true };
      }
      i = attacker;
    }
    const scorer = list[i].id;
    const next = list[i + 1];
    const assist = next && next.id !== scorer && teamOf(next.id) === team ? next.id : null;
    return { scorer, assist, ownGoal: false };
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
      outTicks: this.outTicks,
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
    this.outTicks = s.outTicks ?? 0;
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
