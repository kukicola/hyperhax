import {
  decode,
  parseStadium,
  PHASE_GOAL,
  PHASE_KICKOFF,
  PF_ARMED_POWER,
  PF_DASH_T,
  PF_KICK_T,
  PLAYER_FIELDS,
  Simulation,
  type ClientMessage,
  type GameSettings,
  type SimEvent,
  type Snapshot,
  type Stadium,
} from '@hyperhax/shared';

export interface Vec {
  x: number;
  y: number;
}

export interface SessionEvents {
  kick(id: number, x: number, y: number, power: number, local: boolean): void;
  dash(id: number, local: boolean): void;
  kickoffWhistle(): void;
  hud(s: Snapshot, overtime: boolean): void;
}

/** 60 Hz ticks of unacknowledged input after which we stop predicting (server is not responding). */
const MAX_PENDING = 90;
/** Wanted input buffered on the server, in 60 Hz ticks (25 ms): absorbs network jitter. */
const TARGET_QUEUE = 1.5;
/** Corrections larger than this (world units) are applied instantly instead of smoothed. */
const SNAP_DISTANCE = 60;

const mapKey = (i: number) => -(i + 1);

/**
 * Client-side game state. The local player is predicted: the latest server snapshot is
 * replayed with our not-yet-acknowledged inputs, so movement responds instantly. Other
 * players are extrapolated with their last known input, exactly like the original game.
 */
export class GameSession {
  stadium: Stadium | null = null;
  mapId = '';
  sim: Simulation | null = null;
  myId = 0;
  private pending: { s: number; b: number }[] = [];
  private seq = 0;
  private latest: { snap: Snapshot; ack: number } | null = null;
  private synced = false;
  private queueAvg = 0;
  private acc = 0;
  private lastTime = 0;
  private lastPhase = -1;
  private lastBits = -1;
  /** Positions before the last fixed step, for render interpolation. */
  private prev = new Map<number, Vec>();
  /** Visual offsets that hide prediction corrections, decaying every tick. */
  private offsets = new Map<number, Vec>();
  private remoteKicks = new Map<number, number>();
  private remoteDashes = new Map<number, number>();
  private events: SimEvent[] = [];
  alpha = 0;

  constructor(
    private readonly send: (msg: ClientMessage) => void,
    private readonly on: SessionEvents,
  ) {}

  setMap(id: string, source: string): void {
    this.mapId = id;
    this.stadium = parseStadium(source);
  }

  startGame(settings: GameSettings): void {
    if (!this.stadium) return;
    this.sim = new Simulation(this.stadium, settings);
    this.queueAvg = TARGET_QUEUE / this.sim.k;
    this.pending = [];
    this.latest = null;
    this.synced = false;
    this.lastPhase = -1;
    this.prev.clear();
    this.offsets.clear();
    this.remoteKicks.clear();
    this.remoteDashes.clear();
  }

  stopGame(): void {
    this.sim = null;
    this.synced = false;
    this.latest = null;
    this.pending = [];
  }

  get playing(): boolean {
    return this.sim !== null && this.synced;
  }

  get inMatch(): boolean {
    return !!this.sim?.getPlayer(this.myId);
  }

  onSnapshot(ack: number, queue: number, packed: Uint8Array): void {
    if (!this.sim) return;
    const snap = decode<Snapshot>(packed);
    this.latest = { snap, ack };
    this.queueAvg += (queue - this.queueAvg) * 0.05;

    if (snap.phase !== this.lastPhase) {
      if (snap.phase === PHASE_KICKOFF && (this.lastPhase === -1 || this.lastPhase === PHASE_GOAL)) this.on.kickoffWhistle();
      this.lastPhase = snap.phase;
    }
    this.on.hud(snap, this.sim.settings.timeLimit > 0 && snap.time >= this.sim.settings.timeLimit * 60 && snap.red === snap.blue);
    this.detectRemoteEvents(snap);
  }

  /** Kicks and dashes of other players are only known from snapshots. */
  private detectRemoteEvents(snap: Snapshot): void {
    const a = snap.players;
    for (let o = 0; o + PLAYER_FIELDS <= a.length; o += PLAYER_FIELDS) {
      const id = a[o];
      const kickTick = snap.tick - a[o + PF_KICK_T];
      const dashTick = snap.tick - a[o + PF_DASH_T];
      const known = this.remoteKicks.get(id);
      const recent = 20 / (this.sim?.k ?? 1);
      if (known !== undefined && kickTick > known && a[o + PF_KICK_T] < recent && id !== this.myId) {
        const ball = this.sim?.ball;
        if (ball) this.on.kick(id, ball.x, ball.y, a[o + PF_ARMED_POWER], false);
      }
      this.remoteKicks.set(id, kickTick);
      const knownDash = this.remoteDashes.get(id);
      if (knownDash !== undefined && dashTick > knownDash && a[o + PF_DASH_T] < recent && id !== this.myId) this.on.dash(id, false);
      this.remoteDashes.set(id, dashTick);
    }
  }

  /** Advances fixed steps for the elapsed real time; returns nothing, sets `alpha`. */
  frame(now: number, bits: number): void {
    if (!this.lastTime) this.lastTime = now;
    let dt = now - this.lastTime;
    this.lastTime = now;
    if (!this.sim) return;
    const tickMs = 1000 / this.sim.tickRate;
    const k = this.sim.k;
    if (dt > 250) dt = tickMs; // tab was in the background

    // Time dilation: run slightly faster or slower to keep the server's input queue short but never empty.
    const target = TARGET_QUEUE / k;
    const rate = this.inMatch ? 1 + Math.max(-0.04, Math.min(0.04, (target - this.queueAvg) * 0.02 * k)) : 1;
    this.acc += dt * rate;
    let steps = 0;
    while (this.acc >= tickMs && steps < 6 / k) {
      this.acc -= tickMs;
      this.fixedStep(bits);
      steps++;
    }
    if (this.acc > tickMs * 3) this.acc = 0;
    this.alpha = this.acc / tickMs;
  }

  private fixedStep(bits: number): void {
    const sim = this.sim!;
    if (this.latest) this.reconcile();
    if (!this.synced) return;

    for (const [k, o] of this.offsets) {
      // Same decay per second at any tick rate.
      const decay = 0.82 ** sim.k;
      o.x *= decay;
      o.y *= decay;
      if (Math.abs(o.x) < 0.01 && Math.abs(o.y) < 0.01) this.offsets.delete(k);
    }
    this.capturePrev();

    if (this.inMatch) {
      if (this.pending.length >= MAX_PENDING / sim.k) return;
      this.seq++;
      this.pending.push({ s: this.seq, b: bits });
      this.send({ t: 'i', s: this.seq, b: bits });
      this.lastBits = bits;
      sim.setInput(this.myId, bits);
    }

    this.events.length = 0;
    sim.step(this.events);
    for (const e of this.events) {
      if (e.type === 'kick' && e.id === this.myId) this.on.kick(e.id, e.x, e.y, e.power, true);
      else if (e.type === 'dash' && e.id === this.myId) this.on.dash(e.id, true);
    }
  }

  /** Rewinds to the newest snapshot and replays our unacknowledged inputs. */
  private reconcile(): void {
    const sim = this.sim!;
    const { snap, ack } = this.latest!;
    this.latest = null;
    const before = this.synced ? this.positions() : null;

    sim.load(snap);
    this.pending = this.pending.filter((p) => p.s > ack);
    const me = sim.getPlayer(this.myId);
    if (me) {
      for (const p of this.pending) {
        me.input = p.b;
        sim.step();
      }
    } else {
      this.pending = [];
    }
    this.synced = true;

    if (!before) return;
    const after = this.positions();
    for (const [k, b] of before) {
      const a = after.get(k);
      if (!a) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx * dx + dy * dy > SNAP_DISTANCE * SNAP_DISTANCE) {
        this.offsets.delete(k);
        this.prev.delete(k);
        continue;
      }
      const o = this.offsets.get(k);
      if (o) {
        o.x += dx;
        o.y += dy;
      } else if (dx !== 0 || dy !== 0) {
        this.offsets.set(k, { x: dx, y: dy });
      }
    }
  }

  private positions(): Map<number, Vec> {
    const m = new Map<number, Vec>();
    const sim = this.sim!;
    sim.mapDiscs.forEach((d, i) => m.set(mapKey(i), { x: d.x, y: d.y }));
    for (const p of sim.players) m.set(p.id, { x: p.disc.x, y: p.disc.y });
    return m;
  }

  private capturePrev(): void {
    const sim = this.sim!;
    const seen = new Set<number>();
    const put = (k: number, x: number, y: number) => {
      seen.add(k);
      const v = this.prev.get(k);
      if (v) {
        v.x = x;
        v.y = y;
      } else this.prev.set(k, { x, y });
    };
    sim.mapDiscs.forEach((d, i) => put(mapKey(i), d.x, d.y));
    for (const p of sim.players) put(p.id, p.disc.x, p.disc.y);
    for (const k of this.prev.keys()) if (!seen.has(k)) this.prev.delete(k);
  }

  /** Interpolated, correction-smoothed render position. */
  renderPos(key: number, x: number, y: number, out: Vec): Vec {
    const p = this.prev.get(key);
    const a = this.alpha;
    out.x = p ? p.x + (x - p.x) * a : x;
    out.y = p ? p.y + (y - p.y) * a : y;
    const o = this.offsets.get(key);
    if (o) {
      out.x += o.x;
      out.y += o.y;
    }
    return out;
  }

  mapDiscKey(i: number): number {
    return mapKey(i);
  }

  get currentBits(): number {
    return this.lastBits;
  }
}
