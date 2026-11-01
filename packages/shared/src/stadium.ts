import JSON5 from 'json5';
import { CF } from './constants';

export interface Vertex {
  x: number;
  y: number;
  bCoef: number;
  cMask: number;
  cGroup: number;
}

export interface Segment {
  v0: number;
  v1: number;
  bias: number;
  /** Curvature factor; Infinity for a straight segment. */
  curveF: number;
  color: number;
  vis: boolean;
  bCoef: number;
  cMask: number;
  cGroup: number;
  // Derived geometry, filled by prepareSegment().
  normalX: number;
  normalY: number;
  centerX: number;
  centerY: number;
  radius: number;
  n0x: number;
  n0y: number;
  n1x: number;
  n1y: number;
}

export interface Plane {
  normalX: number;
  normalY: number;
  dist: number;
  bCoef: number;
  cMask: number;
  cGroup: number;
}

export interface Goal {
  p0x: number;
  p0y: number;
  p1x: number;
  p1y: number;
  /** Team that defends this goal (a ball crossing it scores for the other team). */
  team: 1 | 2;
}

export interface DiscDef {
  x: number;
  y: number;
  xspeed: number;
  yspeed: number;
  xgravity: number;
  ygravity: number;
  radius: number;
  bCoef: number;
  invMass: number;
  damping: number;
  /** 0xRRGGBB, -1 for transparent. */
  color: number;
  cMask: number;
  cGroup: number;
}

export interface Joint {
  d0: number;
  d1: number;
  min: number;
  max: number;
  /** Infinity means rigid. */
  strength: number;
  color: number;
}

export interface PlayerPhysics {
  bCoef: number;
  invMass: number;
  damping: number;
  acceleration: number;
  kickingAcceleration: number;
  kickingDamping: number;
  kickStrength: number;
  xgravity: number;
  ygravity: number;
  cGroup: number;
  radius: number;
  kickback: number;
}

export type BgType = 'none' | 'grass' | 'hockey';

export interface Background {
  type: BgType;
  width: number;
  height: number;
  kickOffRadius: number;
  cornerRadius: number;
  goalLine: number;
  color: number;
}

export interface Stadium {
  name: string;
  width: number;
  height: number;
  maxViewWidth: number;
  cameraFollow: 'ball' | 'player';
  spawnDistance: number;
  fullReset: boolean;
  bg: Background;
  vertices: Vertex[];
  segments: Segment[];
  planes: Plane[];
  goals: Goal[];
  /** discs[0] is the ball. */
  discs: DiscDef[];
  joints: Joint[];
  redSpawnPoints: { x: number; y: number }[];
  blueSpawnPoints: { x: number; y: number }[];
  playerPhysics: PlayerPhysics;
}

export class StadiumError extends Error {
  override name = 'StadiumError';
}

export function defaultPlayerPhysics(): PlayerPhysics {
  return {
    bCoef: 0.5,
    invMass: 0.5,
    damping: 0.96,
    acceleration: 0.1,
    kickingAcceleration: 0.07,
    kickingDamping: 0.96,
    kickStrength: 5,
    xgravity: 0,
    ygravity: 0,
    cGroup: 0,
    radius: 15,
    kickback: 0,
  };
}

export function defaultDisc(): DiscDef {
  return {
    x: 0, y: 0, xspeed: 0, yspeed: 0, xgravity: 0, ygravity: 0,
    radius: 10, bCoef: 0.5, invMass: 1, damping: 0.99, color: 0xffffff, cMask: 63, cGroup: 63,
  };
}

function defaultBall(): DiscDef {
  return { ...defaultDisc(), cGroup: CF.ball | CF.kick | CF.score };
}

function newSegment(v0: number, v1: number): Segment {
  return {
    v0, v1, bias: 0, curveF: Infinity, color: 0, vis: true, bCoef: 1, cMask: 63, cGroup: 32,
    normalX: 0, normalY: 0, centerX: 0, centerY: 0, radius: 0, n0x: 0, n0y: 0, n1x: 0, n1y: 0,
  };
}

/** Applies a curve given in degrees. Negative curves swap the endpoints, like the original. */
export function setSegmentCurve(s: Segment, degrees: number): void {
  let a = (degrees * Math.PI) / 180;
  if (a < 0) {
    a = -a;
    const t = s.v0;
    s.v0 = s.v1;
    s.v1 = t;
    s.bias = -s.bias;
  }
  // Curves below 10 degrees or above 340 degrees are treated as straight.
  if (a > 0.17435839227423353 && a < 5.934119456780721) s.curveF = 1 / Math.tan(a / 2);
}

export function isCurved(s: Segment): boolean {
  return Number.isFinite(s.curveF);
}

/** Precomputes normals (straight) or circle center/radius and arc limits (curved). */
export function prepareSegment(s: Segment, vertices: Vertex[]): void {
  const a = vertices[s.v0];
  const b = vertices[s.v1];
  if (!a || !b) throw new StadiumError('Segment vertex index out of range');
  if (isCurved(s)) {
    const hx = 0.5 * (b.x - a.x);
    const hy = 0.5 * (b.y - a.y);
    const cx = a.x + hx - hy * s.curveF;
    const cy = a.y + hy + hx * s.curveF;
    s.centerX = cx;
    s.centerY = cy;
    s.radius = Math.hypot(a.x - cx, a.y - cy);
    s.n0x = cy - a.y;
    s.n0y = a.x - cx;
    s.n1x = b.y - cy;
    s.n1y = cx - b.x;
    if (s.curveF <= 0) {
      s.n0x = -s.n0x;
      s.n0y = -s.n0y;
      s.n1x = -s.n1x;
      s.n1y = -s.n1y;
    }
  } else {
    const dx = a.x - b.x;
    const dy = b.y - a.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    s.normalX = dy / len;
    s.normalY = dx / len;
  }
}

// ---------------------------------------------------------------------------
// .hbs parsing

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export function parseFlags(v: Json): number {
  if (!Array.isArray(v)) throw new StadiumError('Collision flags must be an array');
  let bits = 0;
  for (const name of v) {
    if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(CF, name)) bits |= CF[name as keyof typeof CF];
  }
  return bits;
}

export function parseColor(v: Json): number {
  if (v === 'transparent') return -1;
  if (typeof v === 'string') {
    const n = parseInt(v.replace(/^#/, ''), 16);
    return Number.isNaN(n) ? 0 : n;
  }
  if (Array.isArray(v)) return ((v[0] | 0) << 16) + ((v[1] | 0) << 8) + (v[2] | 0);
  throw new StadiumError('Bad color');
}

const num = (v: Json, fallback: number): number => (typeof v === 'number' ? v : fallback);

function applyTrait(obj: Json, traits: Json): Json {
  if (obj && typeof obj.trait === 'string' && traits && traits[obj.trait]) {
    const t = traits[obj.trait];
    for (const k of Object.keys(t)) if (obj[k] == null) obj[k] = t[k];
  }
  return obj;
}

function parseDisc(o: Json, d: DiscDef): DiscDef {
  if (Array.isArray(o.pos)) {
    d.x = num(o.pos[0], 0);
    d.y = num(o.pos[1], 0);
  }
  if (Array.isArray(o.speed)) {
    d.xspeed = num(o.speed[0], 0);
    d.yspeed = num(o.speed[1], 0);
  }
  if (Array.isArray(o.gravity)) {
    d.xgravity = num(o.gravity[0], 0);
    d.ygravity = num(o.gravity[1], 0);
  }
  if (o.radius != null) d.radius = num(o.radius, d.radius);
  if (o.bCoef != null) d.bCoef = num(o.bCoef, d.bCoef);
  if (o.invMass != null) d.invMass = num(o.invMass, d.invMass);
  if (o.damping != null) d.damping = num(o.damping, d.damping);
  if (o.color != null) d.color = parseColor(o.color);
  if (o.cMask != null) d.cMask = parseFlags(o.cMask);
  if (o.cGroup != null) d.cGroup = parseFlags(o.cGroup);
  return d;
}

function parseList<T>(root: Json, key: string, traits: Json, parse: (o: Json, i: number) => T, optional = false): T[] {
  const list = root[key];
  if (list == null) {
    if (optional) return [];
    throw new StadiumError(`Missing "${key}"`);
  }
  if (!Array.isArray(list)) throw new StadiumError(`"${key}" must be an array`);
  return list.map((o, i) => {
    try {
      return parse(applyTrait({ ...o }, traits), i);
    } catch (e) {
      throw new StadiumError(`Error in "${key}" index ${i}: ${(e as Error).message}`);
    }
  });
}

/** Parses a HaxBall stadium (.hbs, JSON5 text or an already parsed object). */
export function parseStadium(source: string | object): Stadium {
  let root: Json;
  if (typeof source === 'string') {
    try {
      root = JSON5.parse(source);
    } catch (e) {
      throw new StadiumError(`Invalid stadium file: ${(e as Error).message}`);
    }
  } else {
    root = JSON.parse(JSON.stringify(source));
  }
  if (!root || typeof root !== 'object') throw new StadiumError('Invalid stadium file');
  const traits = root.traits ?? {};
  const bgSrc = root.bg ?? {};

  const discs: DiscDef[] = [];
  if (root.ballPhysics !== 'disc0') {
    const ball = root.ballPhysics != null ? parseDisc(root.ballPhysics, defaultBall()) : defaultBall();
    ball.cGroup |= CF.kick | CF.score;
    discs.push(ball);
  }

  const vertices = parseList<Vertex>(root, 'vertexes', traits, (o) => {
    if (typeof o.x !== 'number' || typeof o.y !== 'number') throw new StadiumError('Vertex needs x and y');
    return {
      x: o.x,
      y: o.y,
      bCoef: num(o.bCoef, 1),
      cMask: o.cMask != null ? parseFlags(o.cMask) : 63,
      cGroup: o.cGroup != null ? parseFlags(o.cGroup) : 32,
    };
  });

  const segments = parseList<Segment>(root, 'segments', traits, (o) => {
    const v0 = o.v0;
    const v1 = o.v1;
    if (!Number.isInteger(v0) || !Number.isInteger(v1) || v0 < 0 || v1 < 0 || v0 >= vertices.length || v1 >= vertices.length) {
      throw new StadiumError('Bad vertex index');
    }
    const s = newSegment(v0, v1);
    if (o.bias != null) s.bias = num(o.bias, 0);
    if (o.bCoef != null) s.bCoef = num(o.bCoef, 1);
    if (typeof o.curveF === 'number') s.curveF = o.curveF;
    else if (typeof o.curve === 'number') setSegmentCurve(s, o.curve);
    if (o.vis != null) s.vis = !!o.vis;
    if (o.cMask != null) s.cMask = parseFlags(o.cMask);
    if (o.cGroup != null) s.cGroup = parseFlags(o.cGroup);
    if (o.color != null) s.color = parseColor(o.color);
    prepareSegment(s, vertices);
    return s;
  });

  const goals = parseList<Goal>(root, 'goals', traits, (o) => {
    if (o.team !== 'red' && o.team !== 'blue') throw new StadiumError('Bad team value');
    return {
      p0x: num(o.p0?.[0], 0),
      p0y: num(o.p0?.[1], 0),
      p1x: num(o.p1?.[0], 0),
      p1y: num(o.p1?.[1], 0),
      team: o.team === 'red' ? 1 : 2,
    };
  });

  discs.push(...parseList<DiscDef>(root, 'discs', traits, (o) => parseDisc(o, defaultDisc())));
  if (discs.length === 0) throw new StadiumError('Stadium has no ball');

  const planes = parseList<Plane>(root, 'planes', traits, (o) => {
    const nx = num(o.normal?.[0], 0);
    const ny = num(o.normal?.[1], 0);
    const len = Math.sqrt(nx * nx + ny * ny);
    if (!(len > 0)) throw new StadiumError('Bad plane normal');
    return {
      normalX: nx / len,
      normalY: ny / len,
      dist: num(o.dist, 0),
      bCoef: num(o.bCoef, 1),
      cMask: o.cMask != null ? parseFlags(o.cMask) : 63,
      cGroup: o.cGroup != null ? parseFlags(o.cGroup) : 32,
    };
  });

  const joints = parseList<Joint>(root, 'joints', traits, (o) => {
    const d0 = o.d0 ?? 0;
    const d1 = o.d1 ?? 0;
    if (!discs[d0] || !discs[d1]) throw new StadiumError('Bad joint disc');
    let min: number;
    let max: number;
    if (o.length == null) min = max = Math.hypot(discs[d0].x - discs[d1].x, discs[d0].y - discs[d1].y);
    else if (Array.isArray(o.length)) [min, max] = [num(o.length[0], 0), num(o.length[1], 0)];
    else min = max = num(o.length, 100);
    return {
      d0,
      d1,
      min,
      max,
      strength: o.strength == null || o.strength === 'rigid' ? Infinity : num(o.strength, Infinity),
      color: o.color != null ? parseColor(o.color) : 0,
    };
  }, true);

  const spawn = (o: Json) => ({ x: num(o?.[0], 0), y: num(o?.[1], 0) });
  const redSpawnPoints = Array.isArray(root.redSpawnPoints) ? root.redSpawnPoints.map(spawn) : [];
  const blueSpawnPoints = Array.isArray(root.blueSpawnPoints) ? root.blueSpawnPoints.map(spawn) : [];

  const pp = defaultPlayerPhysics();
  const ppSrc = root.playerPhysics;
  if (ppSrc) {
    for (const k of ['bCoef', 'invMass', 'damping', 'acceleration', 'kickingAcceleration', 'kickingDamping', 'kickStrength', 'radius', 'kickback'] as const) {
      if (typeof ppSrc[k] === 'number') pp[k] = ppSrc[k];
    }
    if (Array.isArray(ppSrc.gravity)) {
      pp.xgravity = num(ppSrc.gravity[0], 0);
      pp.ygravity = num(ppSrc.gravity[1], 0);
    }
    if (ppSrc.cGroup != null) pp.cGroup = parseFlags(ppSrc.cGroup);
  }

  const width = num(root.width, NaN);
  const height = num(root.height, NaN);
  if (!(width > 0) || !(height > 0)) throw new StadiumError('Stadium needs positive width and height');
  if (vertices.length > 255 || segments.length > 255 || planes.length > 255 || goals.length > 255 || discs.length > 255) {
    throw new StadiumError('Stadium is too big');
  }

  return {
    name: typeof root.name === 'string' ? root.name : 'Unnamed stadium',
    width,
    height,
    maxViewWidth: num(root.maxViewWidth, 0),
    cameraFollow: root.cameraFollow === 'player' ? 'player' : 'ball',
    spawnDistance: num(root.spawnDistance, 200),
    fullReset: root.kickOffReset === 'full',
    bg: {
      type: bgSrc.type === 'grass' || bgSrc.type === 'hockey' ? bgSrc.type : 'none',
      width: num(bgSrc.width, 0),
      height: num(bgSrc.height, 0),
      kickOffRadius: num(bgSrc.kickOffRadius, 0),
      cornerRadius: num(bgSrc.cornerRadius, 0),
      goalLine: num(bgSrc.goalLine, 0),
      color: bgSrc.color != null ? parseColor(bgSrc.color) : 0x718c5a,
    },
    vertices,
    segments,
    planes,
    goals,
    discs,
    joints,
    redSpawnPoints,
    blueSpawnPoints,
    playerPhysics: pp,
  };
}
