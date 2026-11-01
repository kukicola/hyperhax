// HaxBall-compatible rigid disc physics. Collision order and formulas follow the
// original game so the ball and players move exactly like players are used to.
import type { DiscDef, Joint, Plane, Segment, Stadium, Vertex } from './stadium';

export class Disc {
  x = 0;
  y = 0;
  xspeed = 0;
  yspeed = 0;
  xgravity = 0;
  ygravity = 0;
  radius = 10;
  bCoef = 0.5;
  invMass = 1;
  damping = 0.99;
  color = 0xffffff;
  cMask = 63;
  cGroup = 63;

  static from(def: DiscDef): Disc {
    const d = new Disc();
    d.assign(def);
    return d;
  }

  assign(def: DiscDef): void {
    this.x = def.x;
    this.y = def.y;
    this.xspeed = def.xspeed;
    this.yspeed = def.yspeed;
    this.xgravity = def.xgravity;
    this.ygravity = def.ygravity;
    this.radius = def.radius;
    this.bCoef = def.bCoef;
    this.invMass = def.invMass;
    this.damping = def.damping;
    this.color = def.color;
    this.cMask = def.cMask;
    this.cGroup = def.cGroup;
  }
}

const canCollide = (aMask: number, aGroup: number, bMask: number, bGroup: number): boolean =>
  (aMask & bGroup) !== 0 && (aGroup & bMask) !== 0;

/** Advances all discs by one step and resolves every collision once. */
export function stepWorld(discs: Disc[], stadium: Stadium): void {
  const n = discs.length;
  for (let i = 0; i < n; i++) {
    const d = discs[i];
    d.x += d.xspeed;
    d.y += d.yspeed;
    d.xspeed = (d.xspeed + d.xgravity) * d.damping;
    d.yspeed = (d.yspeed + d.ygravity) * d.damping;
  }

  const { planes, segments, vertices, joints } = stadium;
  for (let i = 0; i < n; i++) {
    const a = discs[i];
    for (let j = i + 1; j < n; j++) {
      const b = discs[j];
      if (canCollide(b.cMask, b.cGroup, a.cMask, a.cGroup)) collideDiscs(a, b);
    }
    if (a.invMass === 0) continue;
    for (let k = 0; k < planes.length; k++) {
      const p = planes[k];
      if (canCollide(p.cMask, p.cGroup, a.cMask, a.cGroup)) collidePlane(a, p);
    }
    for (let k = 0; k < segments.length; k++) {
      const s = segments[k];
      if (canCollide(s.cMask, s.cGroup, a.cMask, a.cGroup)) collideSegment(a, s, vertices);
    }
    for (let k = 0; k < vertices.length; k++) {
      const v = vertices[k];
      if (canCollide(v.cMask, v.cGroup, a.cMask, a.cGroup)) collideVertex(a, v);
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < joints.length; k++) applyJoint(joints[k], discs);
  }
}

function collideDiscs(a: Disc, b: Disc): void {
  let nx = a.x - b.x;
  let ny = a.y - b.y;
  const minDist = a.radius + b.radius;
  let dist = nx * nx + ny * ny;
  if (dist <= 0 || dist > minDist * minDist) return;
  dist = Math.sqrt(dist);
  nx /= dist;
  ny /= dist;
  const ratio = a.invMass / (a.invMass + b.invMass);
  if (!Number.isFinite(ratio)) return; // both immovable
  // Separate proportionally to inverse mass.
  const overlap = minDist - dist;
  const pushA = overlap * ratio;
  a.x += nx * pushA;
  a.y += ny * pushA;
  const pushB = overlap - pushA;
  b.x -= nx * pushB;
  b.y -= ny * pushB;
  // Bounce.
  let rel = nx * (a.xspeed - b.xspeed) + ny * (a.yspeed - b.yspeed);
  if (rel < 0) {
    rel *= a.bCoef * b.bCoef + 1;
    const ia = ratio * rel;
    a.xspeed -= nx * ia;
    a.yspeed -= ny * ia;
    const ib = rel - ia;
    b.xspeed += nx * ib;
    b.yspeed += ny * ib;
  }
}

function bounce(d: Disc, nx: number, ny: number, penetration: number, bCoef: number): void {
  d.x += nx * penetration;
  d.y += ny * penetration;
  let v = d.xspeed * nx + d.yspeed * ny;
  if (v < 0) {
    v *= d.bCoef * bCoef + 1;
    d.xspeed -= nx * v;
    d.yspeed -= ny * v;
  }
}

function collidePlane(d: Disc, p: Plane): void {
  const pen = p.dist - (p.normalX * d.x + p.normalY * d.y) + d.radius;
  if (pen > 0) bounce(d, p.normalX, p.normalY, pen, p.bCoef);
}

function collideVertex(d: Disc, v: Vertex): void {
  let nx = d.x - v.x;
  let ny = d.y - v.y;
  let dist = nx * nx + ny * ny;
  if (dist <= 0 || dist > d.radius * d.radius) return;
  dist = Math.sqrt(dist);
  nx /= dist;
  ny /= dist;
  bounce(d, nx, ny, d.radius - dist, v.bCoef);
}

function collideSegment(d: Disc, s: Segment, vertices: Vertex[]): void {
  let nx: number;
  let ny: number;
  let dist: number;
  if (!Number.isFinite(s.curveF)) {
    const a = vertices[s.v0];
    const b = vertices[s.v1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const bx = d.x - b.x;
    const by = d.y - b.y;
    // Only collide when the disc projects inside the segment (ends are handled by vertices).
    if ((d.x - a.x) * dx + (d.y - a.y) * dy <= 0 || bx * dx + by * dy >= 0) return;
    nx = s.normalX;
    ny = s.normalY;
    dist = nx * bx + ny * by;
  } else {
    nx = d.x - s.centerX;
    ny = d.y - s.centerY;
    const inside = s.n0x * nx + s.n0y * ny > 0 && s.n1x * nx + s.n1y * ny > 0;
    if (inside === s.curveF <= 0) return;
    const len = Math.sqrt(nx * nx + ny * ny);
    if (len === 0) return;
    dist = len - s.radius;
    nx /= len;
    ny /= len;
  }
  let bias = s.bias;
  if (bias === 0) {
    if (dist < 0) {
      dist = -dist;
      nx = -nx;
      ny = -ny;
    }
  } else {
    if (bias < 0) {
      bias = -bias;
      dist = -dist;
      nx = -nx;
      ny = -ny;
    }
    if (dist < -bias) return;
  }
  if (dist >= d.radius) return;
  bounce(d, nx, ny, d.radius - dist, s.bCoef);
}

function applyJoint(j: Joint, discs: Disc[]): void {
  const a = discs[j.d0];
  const b = discs[j.d1];
  if (!a || !b) return;
  let nx = a.x - b.x;
  let ny = a.y - b.y;
  const dist = Math.sqrt(nx * nx + ny * ny);
  if (dist <= 0) return;
  nx /= dist;
  ny /= dist;
  let ratio = a.invMass / (a.invMass + b.invMass);
  if (Number.isNaN(ratio)) ratio = 0.5;
  let target: number;
  let dir: number;
  if (j.min >= j.max) {
    target = j.min;
    dir = 0;
  } else if (dist <= j.min) {
    target = j.min;
    dir = 1;
  } else if (dist >= j.max) {
    target = j.max;
    dir = -1;
  } else return;
  let diff = target - dist;
  if (Number.isFinite(j.strength)) {
    // Spring joint.
    const f = j.strength * diff * 0.5;
    const fx = nx * f;
    const fy = ny * f;
    a.xspeed += fx * a.invMass;
    a.yspeed += fy * a.invMass;
    b.xspeed -= fx * b.invMass;
    b.yspeed -= fy * b.invMass;
  } else {
    // Rigid joint.
    const moveA = diff * ratio;
    a.x += nx * moveA * 0.5;
    a.y += ny * moveA * 0.5;
    diff -= moveA;
    b.x -= nx * diff * 0.5;
    b.y -= ny * diff * 0.5;
    const rel = nx * (a.xspeed - b.xspeed) + ny * (a.yspeed - b.yspeed);
    if (rel * dir <= 0) {
      const ia = ratio * rel;
      a.xspeed -= nx * ia;
      a.yspeed -= ny * ia;
      const ib = rel - ia;
      b.xspeed += nx * ib;
      b.yspeed += ny * ib;
    }
  }
}

/** True when the move from (px,py) to (x,y) crosses the goal line segment. */
export function crossesGoalLine(
  g: { p0x: number; p0y: number; p1x: number; p1y: number },
  x: number,
  y: number,
  px: number,
  py: number,
): boolean {
  let mx = px - x;
  let my = py - y;
  if ((-(g.p0y - y) * mx + (g.p0x - x) * my > 0) === (-(g.p1y - y) * mx + (g.p1x - x) * my > 0)) return false;
  mx = g.p1x - g.p0x;
  my = g.p1y - g.p0y;
  return (-(y - g.p0y) * mx + (x - g.p0x) * my > 0) !== (-(py - g.p0y) * mx + (px - g.p0x) * my > 0);
}
