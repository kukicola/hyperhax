import futsalSource from './futsal';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/**
 * Purely decorative segments of the original file (no collisions) that HyperHax hides:
 * substitution-zone and corner marks sticking out of the pitch, and the centre logo.
 */
const HIDDEN_SEGMENTS = new Set([25, 26, 27, 28, 29, 35, 36, 37, 38, 39, 40, 41, ...Array.from({ length: 81 }, (_, i) => 79 + i)]);

function base(): Json {
  const map = JSON.parse(futsalSource);
  map.segments.forEach((s: Json, i: number) => {
    if (HIDDEN_SEGMENTS.has(i)) s.vis = false;
  });
  return map;
}

export function futsalX3(): string {
  const map = base();
  map.name = 'Futsal x3';
  return JSON.stringify(map);
}

/**
 * Smaller pitch for 2v2: everything inside the playing area is scaled by `k`, while
 * everything beyond its edges (goal depth, goal line offset, run-off) keeps its size,
 * so goals, nets and the out-of-bounds margin behave exactly like on the x3 map.
 * Physics (ball, players, bounciness) is untouched.
 */
export function futsalX2(k = 0.75): string {
  const map = base();
  const ex = map.bg.width as number;
  const ey = map.bg.height as number;
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  const tx = (x: number) => round(Math.abs(x) <= ex ? x * k : Math.sign(x) * (ex * k + Math.abs(x) - ex));
  const ty = (y: number) => round(Math.abs(y) <= ey ? y * k : Math.sign(y) * (ey * k + Math.abs(y) - ey));
  const pos = (p: Json) => (Array.isArray(p) ? [tx(p[0]), ty(p[1])] : p);

  map.name = 'Futsal x2';
  map.width = tx(map.width);
  map.height = ty(map.height);
  map.spawnDistance = map.spawnDistance * k;
  map.bg.width = ex * k;
  map.bg.height = ey * k;
  map.bg.kickOffRadius = map.bg.kickOffRadius * k;
  for (const v of map.vertexes) {
    v.x = tx(v.x);
    v.y = ty(v.y);
    delete v.pos;
  }
  for (const s of map.segments) {
    delete s.pos;
    delete s.x;
    delete s.y;
  }
  for (const d of map.discs) {
    d.pos = pos(d.pos);
    delete d.x;
    delete d.y;
  }
  for (const g of map.goals) {
    g.p0 = pos(g.p0);
    g.p1 = pos(g.p1);
  }
  for (const p of map.planes) {
    const [nx, ny] = p.normal;
    if (nx !== 0 && ny !== 0) throw new Error('Only axis-aligned planes can be scaled');
    // Plane: normal · p >= dist; the boundary sits at dist along the normal's axis.
    p.dist = nx !== 0 ? tx(p.dist * nx) * nx : ty(p.dist * ny) * ny;
  }
  return JSON.stringify(map);
}
