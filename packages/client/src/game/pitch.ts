// Modern look for any HaxBall stadium: a lit arena court with glowing paint. Only the
// drawing changes; geometry comes straight from the stadium so it matches the physics.
import { isCurved, type DiscDef, type Segment, type Stadium } from '@hyperhax/shared';
import { Texture, type Graphics } from 'pixi.js';

export const RED_GLOW = 0xff4d63;
export const BLUE_GLOW = 0x3d9bff;

type Kind = 'paint' | 'accent' | 'faint' | 'net' | 'other';

interface Styled {
  seg: Segment;
  kind: Kind;
  /** Team owning a net segment, or the original color for 'other'. */
  color: number;
}

interface Path {
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  arc(cx: number, cy: number, r: number, start: number, end: number, ccw?: boolean): unknown;
}

const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

/** Half-width of the playing area: the background width, or the goal lines when there is none. */
function edgeX(s: Stadium): number {
  if (s.bg.width > 0) return s.bg.width;
  const xs = s.goals.flatMap((g) => [Math.abs(g.p0x), Math.abs(g.p1x)]);
  return xs.length ? Math.min(...xs) : s.width * 0.88;
}

function edgeY(s: Stadium): number {
  return s.bg.height > 0 ? s.bg.height : s.height * 0.88;
}

/** Team whose goal is on the side of x (red on the left by default). */
function teamOnSide(s: Stadium, x: number): 1 | 2 {
  const g = s.goals.find((g) => Math.sign(g.p0x + g.p1x) === Math.sign(x));
  return g ? g.team : x < 0 ? 1 : 2;
}

function goalHalfSpan(s: Stadium): number {
  return Math.max(0, ...s.goals.map((g) => Math.abs(g.p1y - g.p0y) / 2));
}

function classify(s: Stadium): Styled[] {
  const ex = edgeX(s);
  const span = goalHalfSpan(s) + 12;
  const out: Styled[] = [];
  for (const seg of s.segments) {
    if (!seg.vis || seg.color < 0) continue;
    const a = s.vertices[seg.v0];
    const b = s.vertices[seg.v1];
    const inNet = Math.abs(a.x) >= ex - 0.5 && Math.abs(b.x) >= ex - 0.5 && Math.sign(a.x) === Math.sign(b.x) && Math.abs(a.y) <= span && Math.abs(b.y) <= span;
    if (inNet && s.goals.length) {
      out.push({ seg, kind: 'net', color: teamOnSide(s, a.x) });
      continue;
    }
    const r = (seg.color >> 16) & 255;
    const g = (seg.color >> 8) & 255;
    const bl = seg.color & 255;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * bl) / 255;
    let kind: Kind = 'other';
    if (lum > 0.78) kind = 'paint';
    else if (r > 150 && g < 110 && bl < 110) kind = 'accent';
    else if (Math.max(r, g, bl) - Math.min(r, g, bl) < 40) kind = 'faint';
    out.push({ seg, kind, color: seg.color });
  }
  return out;
}

function trace(p: Path, s: Stadium, seg: Segment): void {
  const a = s.vertices[seg.v0];
  const b = s.vertices[seg.v1];
  p.moveTo(a.x, a.y);
  if (isCurved(seg)) {
    p.arc(seg.centerX, seg.centerY, seg.radius, Math.atan2(a.y - seg.centerY, a.x - seg.centerX), Math.atan2(b.y - seg.centerY, b.x - seg.centerX));
  } else {
    p.lineTo(b.x, b.y);
  }
}

const teamColor = (t: number) => (t === 1 ? RED_GLOW : BLUE_GLOW);

/** Pre-rendered court: surface, lighting, net mesh and the soft glow under every line. */
export function pitchTexture(s: Stadium): { texture: Texture; x: number; y: number; w: number; h: number } {
  const W = s.width;
  const H = s.height;
  const ppu = Math.min(3, 4096 / (2 * W), 4096 / (2 * H));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(2 * W * ppu);
  canvas.height = Math.ceil(2 * H * ppu);
  const c = canvas.getContext('2d')!;
  c.setTransform(ppu, 0, 0, ppu, W * ppu, H * ppu);
  const grass = s.bg.type === 'grass';
  const cw = edgeX(s);
  const ch = edgeY(s);
  const cr = Math.min(s.bg.cornerRadius, cw, ch);

  // Arena floor around the court.
  c.fillStyle = grass ? '#06120b' : '#070b16';
  c.fillRect(-W, -H, 2 * W, 2 * H);
  c.strokeStyle = 'rgba(255,255,255,0.022)';
  c.lineWidth = 1.2;
  for (let k = -2 * W - 2 * H; k < 2 * W + 2 * H; k += 12) {
    c.beginPath();
    c.moveTo(k, -H);
    c.lineTo(k + 2 * H, H);
    c.stroke();
  }

  const court = () => {
    c.beginPath();
    c.roundRect(-cw, -ch, 2 * cw, 2 * ch, cr);
  };

  // Court surface with a halo of stadium light around it.
  c.save();
  c.shadowColor = grass ? 'rgba(80,255,150,0.25)' : 'rgba(80,150,255,0.35)';
  c.shadowBlur = 60 * ppu;
  const base = c.createLinearGradient(0, -ch, 0, ch);
  if (grass) {
    base.addColorStop(0, '#1f6e3e');
    base.addColorStop(0.5, '#1a5f35');
    base.addColorStop(1, '#15502c');
  } else {
    base.addColorStop(0, '#173866');
    base.addColorStop(0.5, '#122d55');
    base.addColorStop(1, '#0e2445');
  }
  c.fillStyle = base;
  court();
  c.fill();
  c.restore();

  c.save();
  court();
  c.clip();
  // Painted bands.
  const bands = 12;
  for (let i = 0; i < bands; i += 2) {
    c.fillStyle = 'rgba(255,255,255,0.028)';
    c.fillRect(-cw + (i * 2 * cw) / bands, -ch, (2 * cw) / bands, 2 * ch);
  }
  // Team halves.
  const red = c.createLinearGradient(-cw, 0, 0, 0);
  red.addColorStop(0, rgba(RED_GLOW, 0.2));
  red.addColorStop(0.55, rgba(RED_GLOW, 0.04));
  red.addColorStop(1, rgba(RED_GLOW, 0));
  c.fillStyle = red;
  c.fillRect(-cw, -ch, cw, 2 * ch);
  const blue = c.createLinearGradient(cw, 0, 0, 0);
  blue.addColorStop(0, rgba(BLUE_GLOW, 0.2));
  blue.addColorStop(0.55, rgba(BLUE_GLOW, 0.04));
  blue.addColorStop(1, rgba(BLUE_GLOW, 0));
  c.fillStyle = blue;
  c.fillRect(0, -ch, cw, 2 * ch);
  // Floodlights.
  const lights: [number, number, number, number][] = [
    [0, 0, Math.max(cw, ch) * 0.9, 0.1],
    [-cw * 0.55, -ch * 0.9, ch * 1.3, 0.05],
    [cw * 0.55, -ch * 0.9, ch * 1.3, 0.05],
    [-cw * 0.55, ch * 0.9, ch * 1.3, 0.04],
    [cw * 0.55, ch * 0.9, ch * 1.3, 0.04],
  ];
  for (const [x, y, r, a] of lights) {
    const l = c.createRadialGradient(x, y, 0, x, y, r);
    l.addColorStop(0, `rgba(255,255,255,${a})`);
    l.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = l;
    c.fillRect(-cw, -ch, 2 * cw, 2 * ch);
  }
  // Kick-off circle split in team colors.
  const kr = s.bg.kickOffRadius;
  if (kr > 0) {
    c.save();
    c.beginPath();
    c.arc(0, 0, kr, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = rgba(RED_GLOW, 0.13);
    c.fillRect(-kr, -kr, kr, 2 * kr);
    c.fillStyle = rgba(BLUE_GLOW, 0.13);
    c.fillRect(0, -kr, kr, 2 * kr);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, kr);
    g.addColorStop(0, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(-kr, -kr, 2 * kr, 2 * kr);
    c.restore();
  }
  // Grain.
  const dots = Math.min(40000, (cw * ch) / 22);
  for (let i = 0; i < dots; i++) {
    c.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
    c.fillRect(-cw + Math.random() * 2 * cw, -ch + Math.random() * 2 * ch, 0.8, 0.8);
  }
  // Vignette.
  const v = c.createRadialGradient(0, 0, Math.min(cw, ch) * 0.6, 0, 0, Math.hypot(cw, ch));
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.35)');
  c.fillStyle = v;
  c.fillRect(-cw, -ch, 2 * cw, 2 * ch);
  c.restore();

  const styled = classify(s);

  // Goal nets: tinted mesh inside the box spanned by the net segments.
  for (const team of [1, 2] as const) {
    const net = styled.filter((x) => x.kind === 'net' && x.color === team);
    if (!net.length) continue;
    const pts = net.flatMap((x) => [s.vertices[x.seg.v0], s.vertices[x.seg.v1]]);
    const x0 = Math.min(...pts.map((p) => p.x));
    const x1 = Math.max(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y));
    const y1 = Math.max(...pts.map((p) => p.y));
    const col = teamColor(team);
    c.save();
    c.beginPath();
    c.rect(x0, y0, x1 - x0, y1 - y0);
    c.clip();
    const fill = c.createLinearGradient(team === teamOnSide(s, -1) ? x1 : x0, 0, team === teamOnSide(s, -1) ? x0 : x1, 0);
    fill.addColorStop(0, rgba(col, 0.1));
    fill.addColorStop(1, rgba(col, 0.32));
    c.fillStyle = fill;
    c.fillRect(x0, y0, x1 - x0, y1 - y0);
    c.strokeStyle = rgba(0xffffff, 0.16);
    c.lineWidth = 0.7;
    for (let k = x0 - (y1 - y0); k < x1 + (y1 - y0); k += 7) {
      c.beginPath();
      c.moveTo(k, y0);
      c.lineTo(k + (y1 - y0), y1);
      c.moveTo(k, y1);
      c.lineTo(k + (y1 - y0), y0);
      c.stroke();
    }
    c.restore();
  }

  // Line glow.
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const st of styled) {
    let glow: string;
    let width = 3;
    switch (st.kind) {
      case 'paint':
        glow = grass ? 'rgba(200,255,220,0.55)' : 'rgba(160,215,255,0.6)';
        break;
      case 'accent':
        glow = rgba(RED_GLOW, 0.6);
        break;
      case 'net':
        glow = rgba(teamColor(st.color), 0.85);
        width = 4;
        break;
      case 'other':
        glow = rgba(st.color, 0.5);
        break;
      default:
        continue;
    }
    c.save();
    c.shadowColor = glow;
    c.shadowBlur = 12 * ppu;
    c.strokeStyle = glow;
    c.lineWidth = width;
    c.beginPath();
    trace(c, s, st.seg);
    c.stroke();
    c.restore();
  }

  return { texture: Texture.from(canvas), x: -W, y: -H, w: 2 * W, h: 2 * H };
}

/** Crisp vector lines drawn on top of the glow. */
export function drawPitchLines(g: Graphics, s: Stadium): void {
  g.clear();
  if (s.bg.type === 'grass' && s.bg.width > 0) {
    const { width: w, height: h, cornerRadius, kickOffRadius } = s.bg;
    g.roundRect(-w, -h, 2 * w, 2 * h, cornerRadius).stroke({ width: 2.4, color: 0xffffff, alpha: 0.85 });
    g.moveTo(0, -h).lineTo(0, h).stroke({ width: 2.4, color: 0xffffff, alpha: 0.85 });
    if (kickOffRadius > 0) g.circle(0, 0, kickOffRadius).stroke({ width: 2.4, color: 0xffffff, alpha: 0.85 });
  }
  for (const st of classify(s)) {
    trace(g, s, st.seg);
    switch (st.kind) {
      case 'paint':
        g.stroke({ width: 2.4, color: 0xffffff, alpha: 0.95, cap: 'round' });
        break;
      case 'accent':
        g.stroke({ width: 2.4, color: 0xff6b7d, alpha: 0.95, cap: 'round' });
        break;
      case 'faint':
        g.stroke({ width: 1.8, color: 0xffffff, alpha: 0.22, cap: 'round' });
        break;
      case 'net':
        g.stroke({ width: 2.6, color: st.color === 1 ? 0xff8a99 : 0x8cc4ff, alpha: 1, cap: 'round' });
        break;
      default:
        g.stroke({ width: 2.4, color: st.color, cap: 'round' });
    }
  }
}

export type DiscLook = 'ball' | 'post' | 'marker' | 'plain';

export function discLook(d: DiscDef, index: number): DiscLook {
  if (index === 0) return 'ball';
  if (d.cMask === 0 || d.cGroup === 0) return 'marker';
  if (d.invMass === 0) return 'post';
  return 'plain';
}

export function postTeam(s: Stadium, d: DiscDef): 1 | 2 {
  return teamOnSide(s, d.x);
}
