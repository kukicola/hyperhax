import { isCurved, PAUSED, type SimPlayer, type Stadium } from '@hyperhax/shared';
import gsap from 'gsap';
import { ShockwaveFilter } from 'pixi-filters';
import { Application, ColorMatrixFilter, Container, Graphics, Sprite, Text, Texture, type Filter } from 'pixi.js';
import type { GameSession, Vec } from './session';

export const TEAM_COLORS: Record<number, number> = { 1: 0xff4d63, 2: 0x3d9bff };

export interface PlayerMeta {
  name: string;
  avatar: string;
  team: number;
}

interface PlayerView {
  root: Container;
  body: Graphics;
  shade: Sprite;
  halo: Sprite;
  ring: Graphics;
  avatar: Text;
  name: Text;
  bodyKey: string;
  ghosts: { x: number; y: number; age: number }[];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: number;
}

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  age: number;
  max: number;
  color: number;
  width: number;
}

const FONT = '"Chakra Petch", "Inter Variable", system-ui, sans-serif';

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  return Texture.from(canvas);
}

function radial(size: number, stops: [number, string][]): Texture {
  return canvasTexture(size, size, (c) => {
    const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [o, col] of stops) g.addColorStop(o, col);
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
  });
}

const hex = (n: number) => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;

function mix(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

function chargeColor(t: number): number {
  return t < 0.5 ? mix(0xffffff, 0xffd23f, t * 2) : mix(0xffd23f, 0xff5a1f, (t - 0.5) * 2);
}

export class Renderer {
  readonly app = new Application();
  private stage!: Container;
  private world = new Container();
  private fieldLayer = new Container();
  private lines = new Graphics();
  private under = new Graphics();
  private discLayer = new Container();
  private playerLayer = new Container();
  private mapDiscLayer = new Container();
  private fx = new Graphics();
  private labels = new Container();
  private mapDiscs: Container[] = [];
  private ballGlow!: Sprite;
  private players = new Map<number, PlayerView>();
  private glowTex!: Texture;
  private shadeTex!: Texture;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private ballTrail: { x: number; y: number; age: number; speed: number }[] = [];
  private stadium: Stadium | null = null;
  private scale = 1;
  private cam = { x: 0, y: 0 };
  private shakeAmount = 0;
  private zoomPunch = { v: 1 };
  private shockwave: ShockwaveFilter | null = null;
  private gray = new ColorMatrixFilter();
  private textResolution = 2;
  private lastTime = 0;
  private dashReady = true;
  private tmp: Vec = { x: 0, y: 0 };
  private destroyed = false;
  shakeEnabled = true;
  effectsEnabled = true;

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: parent,
      antialias: true,
      backgroundAlpha: 0,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: 'webgl',
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    parent.appendChild(this.app.canvas);
    this.stage = this.app.stage;
    this.glowTex = radial(128, [
      [0, 'rgba(255,255,255,1)'],
      [0.35, 'rgba(255,255,255,0.35)'],
      [1, 'rgba(255,255,255,0)'],
    ]);
    this.shadeTex = canvasTexture(128, 128, (c) => {
      const g = c.createRadialGradient(44, 38, 4, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.08)');
      g.addColorStop(0.8, 'rgba(0,0,0,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0.35)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(64, 64, 64, 0, Math.PI * 2);
      c.fill();
    });
    this.gray.desaturate();
    this.ballGlow = new Sprite(this.glowTex);
    this.ballGlow.anchor.set(0.5);
    this.ballGlow.blendMode = 'add';
    this.discLayer.addChild(this.playerLayer, this.mapDiscLayer);
    this.world.addChild(this.fieldLayer, this.lines, this.under, this.ballGlow, this.discLayer, this.fx, this.labels);
    this.stage.addChild(this.world);
    if (this.stadium) this.setStadium(this.stadium);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.stage) this.app.destroy(true, { children: true });
  }

  setStadium(stadium: Stadium): void {
    this.stadium = stadium;
    if (!this.stage) return;
    this.fieldLayer.removeChildren().forEach((c) => c.destroy());
    this.buildField(stadium);
    this.buildLines(stadium);
    for (const g of this.mapDiscs) g.destroy();
    this.mapDiscs = stadium.discs.map((d, i) => {
      const c = new Container();
      const g = new Graphics();
      c.addChild(g);
      if (d.radius > 0) {
        g.circle(0, 0, d.radius);
        if (d.color >= 0) g.fill({ color: d.color });
        g.stroke({ width: 2, color: 0x000000, alpha: 0.9 });
        if (i === 0) {
          // Subtle shading so the ball reads as a sphere.
          const shade = new Sprite(this.shadeTex);
          shade.anchor.set(0.5);
          shade.width = shade.height = d.radius * 2;
          c.addChild(shade);
        }
      }
      c.position.set(d.x, d.y);
      return c;
    });
    // Ball on top of everything else.
    this.mapDiscLayer.removeChildren();
    for (let i = this.mapDiscs.length - 1; i >= 0; i--) this.mapDiscLayer.addChild(this.mapDiscs[i]);
    this.ballTrail = [];
  }

  private buildField(s: Stadium): void {
    const bg = s.bg;
    const outer = new Graphics();
    const pad = 400;
    const outerColor = bg.type === 'grass' ? 0x2c5530 : bg.type === 'hockey' ? 0x232b38 : bg.color;
    outer.rect(-s.width - pad, -s.height - pad, 2 * (s.width + pad), 2 * (s.height + pad)).fill({ color: outerColor });
    this.fieldLayer.addChild(outer);

    if (bg.type === 'none' || bg.width <= 0 || bg.height <= 0) return;
    const w = bg.width;
    const h = bg.height;
    const ppu = Math.min(3, 4096 / (2 * w), 4096 / (2 * h));
    const tex = canvasTexture(Math.ceil(2 * w * ppu), Math.ceil(2 * h * ppu), (c) => {
      const W = c.canvas.width;
      const H = c.canvas.height;
      if (bg.type === 'grass') {
        const stripes = 14;
        for (let i = 0; i < stripes; i++) {
          c.fillStyle = i % 2 ? '#3f8a45' : '#459650';
          c.fillRect((i * W) / stripes, 0, W / stripes + 1, H);
        }
      } else {
        const g = c.createLinearGradient(0, 0, 0, H);
        g.addColorStop(0, '#596a80');
        g.addColorStop(0.5, '#617390');
        g.addColorStop(1, '#566679');
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
        // Court boards.
        c.strokeStyle = 'rgba(255,255,255,0.035)';
        c.lineWidth = 1;
        const step = 36 * ppu;
        for (let x = 0; x < W; x += step) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, H);
          c.stroke();
        }
      }
      // Grain.
      for (let i = 0; i < (W * H) / 220; i++) {
        c.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.035)';
        c.fillRect(Math.random() * W, Math.random() * H, 2, 2);
      }
      // Vignette.
      const v = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.7);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.28)');
      c.fillStyle = v;
      c.fillRect(0, 0, W, H);
      // Center light.
      const l = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.min(W, H) * 0.6);
      l.addColorStop(0, 'rgba(255,255,255,0.08)');
      l.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = l;
      c.fillRect(0, 0, W, H);
    });
    const field = new Sprite(tex);
    field.position.set(-w, -h);
    field.width = 2 * w;
    field.height = 2 * h;
    if (bg.cornerRadius > 0) {
      const mask = new Graphics().roundRect(-w, -h, 2 * w, 2 * h, bg.cornerRadius).fill({ color: 0xffffff });
      this.fieldLayer.addChild(mask);
      field.mask = mask;
    }
    this.fieldLayer.addChild(field);
  }

  private buildLines(s: Stadium): void {
    const g = this.lines;
    g.clear();
    const bg = s.bg;
    const w = bg.width;
    const h = bg.height;
    if (bg.type === 'grass' && w > 0) {
      g.roundRect(-w, -h, 2 * w, 2 * h, bg.cornerRadius).stroke({ width: 3, color: 0xc7e6bd });
      g.moveTo(0, -h).lineTo(0, h).stroke({ width: 3, color: 0xc7e6bd });
      if (bg.kickOffRadius > 0) g.circle(0, 0, bg.kickOffRadius).stroke({ width: 3, color: 0xc7e6bd });
    } else if (bg.type === 'hockey' && w > 0) {
      g.roundRect(-w, -h, 2 * w, 2 * h, bg.cornerRadius).stroke({ width: 3, color: 0xe9cc6e });
      for (let y = -h; y < h; y += 30) g.moveTo(0, y).lineTo(0, Math.min(h, y + 15));
      g.stroke({ width: 3, color: 0xe9cc6e });
      const goalX = bg.goalLine < bg.cornerRadius ? 0 : w - bg.goalLine;
      if (bg.kickOffRadius > 0) {
        g.arc(0, 0, bg.kickOffRadius, -Math.PI / 2, Math.PI / 2).stroke({ width: 3, color: 0x85acf3 });
        g.arc(0, 0, bg.kickOffRadius, -Math.PI / 2, Math.PI / 2, true).stroke({ width: 3, color: 0xe18977 });
      }
      if (goalX !== 0) {
        g.moveTo(goalX, -h).lineTo(goalX, h).stroke({ width: 3, color: 0x85acf3 });
        g.moveTo(-goalX, -h).lineTo(-goalX, h).stroke({ width: 3, color: 0xe18977 });
      }
    }
    for (const seg of s.segments) {
      if (!seg.vis || seg.color < 0) continue;
      const a = s.vertices[seg.v0];
      const b = s.vertices[seg.v1];
      if (isCurved(seg)) {
        g.moveTo(a.x, a.y);
        g.arc(seg.centerX, seg.centerY, seg.radius, Math.atan2(a.y - seg.centerY, a.x - seg.centerX), Math.atan2(b.y - seg.centerY, b.x - seg.centerX));
      } else {
        g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      }
      g.stroke({ width: 3, color: seg.color, cap: 'round' });
    }
  }

  private playerView(id: number): PlayerView {
    let v = this.players.get(id);
    if (v) return v;
    const root = new Container();
    const halo = new Sprite(this.glowTex);
    halo.anchor.set(0.5);
    halo.blendMode = 'add';
    const body = new Graphics();
    const shade = new Sprite(this.shadeTex);
    shade.anchor.set(0.5);
    const ring = new Graphics();
    const avatar = new Text({
      text: '',
      style: { fontFamily: FONT, fontSize: 15, fontWeight: '700', fill: 0xffffff, stroke: { color: 0x000000, width: 2, alpha: 0.35 } },
      resolution: this.textResolution,
    });
    avatar.anchor.set(0.5);
    const name = new Text({
      text: '',
      style: { fontFamily: FONT, fontSize: 11, fontWeight: '600', fill: 0xffffff, stroke: { color: 0x05070d, width: 3, join: 'round' } },
      resolution: this.textResolution,
    });
    name.anchor.set(0.5, 0);
    name.alpha = 0.92;
    root.addChild(halo, body, shade, avatar, ring);
    this.playerLayer.addChild(root);
    this.labels.addChild(name);
    v = { root, body, shade, halo, ring, avatar, name, bodyKey: '', ghosts: [] };
    this.players.set(id, v);
    return v;
  }

  private removePlayerView(id: number): void {
    const v = this.players.get(id);
    if (!v) return;
    v.root.destroy({ children: true });
    v.name.destroy();
    this.players.delete(id);
  }

  private updateCamera(focus: Vec | null): void {
    const s = this.stadium!;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const top = 76;
    const bottom = 18;
    let scale = Math.min((W - 24) / (2 * s.width), (H - top - bottom) / (2 * s.height));
    if (s.maxViewWidth > 0) scale = Math.max(scale, W / s.maxViewWidth);
    scale = Math.max(0.45, Math.min(scale, 3));
    if (Math.abs(scale * this.textResolution - this.scale * this.textResolution) > 0.01 || this.scale !== scale) {
      this.scale = scale;
      const res = Math.min(4, Math.max(1, scale * (window.devicePixelRatio || 1)));
      if (Math.abs(res - this.textResolution) > 0.25) {
        this.textResolution = res;
        for (const v of this.players.values()) {
          v.avatar.resolution = res;
          v.name.resolution = res;
        }
      }
    }
    const viewW = W / scale;
    const viewH = (H - top - bottom) / scale;
    const target = focus ?? { x: 0, y: 0 };
    this.cam.x += (target.x - this.cam.x) * 0.08;
    this.cam.y += (target.y - this.cam.y) * 0.08;
    if (viewW >= 2 * s.width) this.cam.x = 0;
    else this.cam.x = Math.max(-s.width + viewW / 2, Math.min(s.width - viewW / 2, this.cam.x));
    if (viewH >= 2 * s.height) this.cam.y = 0;
    else this.cam.y = Math.max(-s.height + viewH / 2, Math.min(s.height - viewH / 2, this.cam.y));

    let sx = 0;
    let sy = 0;
    if (this.shakeAmount > 0.05 && this.shakeEnabled) {
      sx = (Math.random() - 0.5) * this.shakeAmount * 2;
      sy = (Math.random() - 0.5) * this.shakeAmount * 2;
    }
    const z = scale * this.zoomPunch.v;
    this.world.scale.set(z);
    this.world.position.set(W / 2 - this.cam.x * z + sx, top + (H - top - bottom) / 2 - this.cam.y * z + sy);
  }

  worldToScreen(x: number, y: number): Vec {
    return { x: this.world.position.x + x * this.world.scale.x, y: this.world.position.y + y * this.world.scale.y };
  }

  /** Draws one frame. */
  draw(session: GameSession, meta: Map<number, PlayerMeta>, myId: number): void {
    if (!this.stage || !this.stadium) return;
    const now = performance.now();
    const dt = this.lastTime ? Math.min(100, now - this.lastTime) : 16;
    this.lastTime = now;
    const sim = session.playing ? session.sim : null;
    const pos = this.tmp;

    // Map discs.
    let ballX = this.stadium.discs[0]?.x ?? 0;
    let ballY = this.stadium.discs[0]?.y ?? 0;
    let ballSpeed = 0;
    for (let i = 0; i < this.mapDiscs.length; i++) {
      const g = this.mapDiscs[i];
      if (sim) {
        const d = sim.mapDiscs[i];
        session.renderPos(session.mapDiscKey(i), d.x, d.y, pos);
        g.position.set(pos.x, pos.y);
        if (i === 0) {
          ballX = pos.x;
          ballY = pos.y;
          ballSpeed = Math.hypot(d.xspeed, d.yspeed);
        }
      } else {
        const d = this.stadium.discs[i];
        g.position.set(d.x, d.y);
      }
    }
    const ballR = this.stadium.discs[0]?.radius ?? 10;
    this.ballGlow.position.set(ballX, ballY);
    this.ballGlow.width = this.ballGlow.height = ballR * (4 + Math.min(ballSpeed, 12) * 0.5);
    this.ballGlow.alpha = 0.16 + Math.min(ballSpeed / 10, 1) * 0.3;

    // Players.
    const seen = new Set<number>();
    let me: Vec | null = null;
    if (sim) {
      for (const p of sim.players) {
        seen.add(p.id);
        session.renderPos(p.id, p.disc.x, p.disc.y, pos);
        this.drawPlayer(p, meta.get(p.id), pos.x, pos.y, p.id === myId, dt, sim.settings.chargeTicks, sim.settings.dashCooldownTicks);
        if (p.id === myId) me = { x: pos.x, y: pos.y };
      }
    }
    for (const id of [...this.players.keys()]) if (!seen.has(id)) this.removePlayerView(id);

    // Camera follows the ball (and the local player when the field does not fit).
    const focus = this.stadium.cameraFollow === 'player' && me ? me : me ? { x: (ballX + me.x) / 2, y: (ballY + me.y) / 2 } : { x: ballX, y: ballY };
    this.updateCamera(sim ? focus : null);
    this.shakeAmount *= Math.pow(0.86, dt / 16);

    this.drawUnderlay(sim ? { x: ballX, y: ballY, r: ballR, speed: ballSpeed } : null, dt);
    this.drawFx(dt);

    const filters: Filter[] = [];
    if (sim && sim.pauseTimer > 0) filters.push(this.gray);
    if (this.shockwave) filters.push(this.shockwave);
    if ((this.stage.filters as Filter[] | null)?.length !== filters.length || filters.length) {
      this.stage.filterArea = this.app.screen;
      this.stage.filters = filters.length ? filters : [];
    }
  }

  private drawPlayer(p: SimPlayer, m: PlayerMeta | undefined, x: number, y: number, isMe: boolean, dt: number, chargeTicks: number, dashCd: number): void {
    const v = this.playerView(p.id);
    const r = p.disc.radius;
    const color = TEAM_COLORS[p.team] ?? 0xffffff;
    v.root.position.set(x, y);

    const key = `${p.team}|${p.charging}|${r}|${isMe}`;
    if (key !== v.bodyKey) {
      v.bodyKey = key;
      v.body.clear();
      v.body.circle(0, 2.5, r).fill({ color: 0x000000, alpha: 0.28 });
      v.body.circle(0, 0, r).fill({ color });
      v.body.stroke({ width: 2, color: p.charging ? 0xffffff : 0x000000, alpha: p.charging ? 1 : 0.85 });
      if (isMe) v.body.circle(0, 0, 25).stroke({ width: 2, color: 0xffffff, alpha: 0.3 });
      v.shade.width = v.shade.height = r * 2;
      v.halo.tint = color;
    }
    const label = m?.avatar || (m?.name ?? '').slice(0, 1).toUpperCase();
    if (v.avatar.text !== label) v.avatar.text = label;
    v.avatar.style.fontSize = Math.round(r * (Array.from(label).length > 1 ? 0.95 : 1.05));
    const name = m?.name ?? '';
    if (v.name.text !== name) v.name.text = name;
    v.name.position.set(x, y + r + 7);

    // Glow: brighter while charging, always on for the local player.
    const t = p.charging ? Math.min(1, p.charge / Math.max(1, chargeTicks)) : 0;
    const full = t >= 1;
    const pulse = full ? 0.5 + 0.5 * Math.sin(performance.now() / 70) : 0;
    v.halo.width = v.halo.height = r * (3.2 + t * 1.6 + pulse * 0.6);
    v.halo.alpha = (isMe ? 0.22 : 0.1) + t * 0.35 + pulse * 0.2;
    if (p.charging) v.halo.tint = chargeColor(t);
    else v.halo.tint = color;

    const g = v.ring;
    g.clear();
    if (p.charging) {
      const ringR = r + 5;
      g.circle(0, 0, ringR).stroke({ width: 3, color: 0x000000, alpha: 0.35 });
      if (t > 0) {
        g.moveTo(0, -ringR);
        g.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, t));
        g.stroke({ width: full ? 4 + pulse * 1.5 : 3, color: chargeColor(t), cap: 'round' });
      }
    }
    if (isMe && dashCd > 0) {
      if (p.dashCd > 0) {
        const prog = 1 - p.dashCd / dashCd;
        const rr = r + (p.charging ? 10 : 6);
        g.moveTo(0, -rr);
        g.arc(0, 0, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        g.stroke({ width: 2, color: 0x9be7ff, alpha: 0.5, cap: 'round' });
        this.dashReady = false;
      } else if (!this.dashReady) {
        this.dashReady = true;
        this.rings.push({ x, y, r0: r, r1: r + 14, age: 0, max: 260, color: 0x9be7ff, width: 2 });
      }
    }

    // Dash afterimages.
    if (p.dashT < 14 && this.effectsEnabled) v.ghosts.push({ x, y, age: 0 });
    for (const gh of v.ghosts) gh.age += dt;
    v.ghosts = v.ghosts.filter((gh) => gh.age < 220).slice(-14);
  }

  private drawUnderlay(ball: { x: number; y: number; r: number; speed: number } | null, dt: number): void {
    const g = this.under;
    g.clear();
    // Dash ghosts.
    for (const [, v] of this.players) {
      const color = Number(v.halo.tint);
      for (const gh of v.ghosts) {
        const k = 1 - gh.age / 220;
        g.circle(gh.x, gh.y, (v.shade.width / 2) * (0.75 + 0.25 * k)).fill({ color, alpha: 0.22 * k });
      }
    }
    // Ball trail.
    if (ball) {
      this.ballTrail.push({ x: ball.x, y: ball.y, age: 0, speed: ball.speed });
      for (const p of this.ballTrail) p.age += dt;
      this.ballTrail = this.ballTrail.filter((p) => p.age < 160);
      if (this.effectsEnabled) {
        for (let i = 1; i < this.ballTrail.length; i++) {
          const a = this.ballTrail[i - 1];
          const b = this.ballTrail[i];
          if (Math.hypot(b.x - a.x, b.y - a.y) > 40) continue;
          const k = 1 - b.age / 160;
          const fast = Math.min(1, Math.max(0, (b.speed - 2.5) / 6));
          if (fast <= 0) continue;
          g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: ball.r * 1.7 * k, color: 0xffffff, alpha: 0.35 * k * fast, cap: 'round' });
        }
      }
    } else this.ballTrail = [];
  }

  private drawFx(dt: number): void {
    const g = this.fx;
    g.clear();
    const f = dt / 16.67;
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * f;
      p.y += p.vy * f;
      p.vx *= Math.pow(0.9, f);
      p.vy *= Math.pow(0.9, f);
      const k = Math.max(0, p.life / p.max);
      g.circle(p.x, p.y, p.size * (0.4 + 0.6 * k)).fill({ color: p.color, alpha: k });
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const r of this.rings) {
      r.age += dt;
      const k = Math.min(1, r.age / r.max);
      const e = 1 - (1 - k) * (1 - k);
      g.circle(r.x, r.y, r.r0 + (r.r1 - r.r0) * e).stroke({ width: r.width * (1 - k) + 0.5, color: r.color, alpha: 1 - k });
    }
    this.rings = this.rings.filter((r) => r.age < r.max);
  }

  // ---- effects ----

  kickFx(x: number, y: number, power: number, team: number): void {
    const color = TEAM_COLORS[team] ?? 0xffffff;
    const strong = Math.max(0, (power - 0.6) / 0.8);
    this.rings.push({ x, y, r0: 6, r1: 22 + strong * 34, age: 0, max: 280 + strong * 120, color: 0xffffff, width: 2 + strong * 3 });
    if (strong > 0.4) this.rings.push({ x, y, r0: 4, r1: 40 + strong * 40, age: 0, max: 420, color, width: 3 });
    if (!this.effectsEnabled) return;
    const n = Math.round(6 + strong * 18);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 1 + Math.random() * (2 + strong * 5);
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 260 + Math.random() * 260, max: 520,
        size: 1.2 + Math.random() * 2.2, color: Math.random() < 0.5 ? 0xffffff : color,
      });
    }
    if (strong > 0.55) this.shakeAmount = Math.max(this.shakeAmount, 2 + strong * 5);
  }

  dashFx(x: number, y: number, vx: number, vy: number, team: number): void {
    if (!this.effectsEnabled) return;
    const color = TEAM_COLORS[team] ?? 0xffffff;
    const v = Math.hypot(vx, vy) || 1;
    for (let i = 0; i < 14; i++) {
      const spread = (Math.random() - 0.5) * 1.6;
      const a = Math.atan2(-vy / v, -vx / v) + spread;
      const s = 1 + Math.random() * 3;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 300, max: 300, size: 1.5 + Math.random() * 2, color: i % 2 ? 0x9be7ff : color });
    }
    this.rings.push({ x, y, r0: 14, r1: 30, age: 0, max: 240, color: 0x9be7ff, width: 2 });
  }

  goalFx(team: number, speed: number): void {
    const s = this.stadium;
    if (!s || !this.stage) return;
    const color = TEAM_COLORS[team] ?? 0xffffff;
    // The ball is in the net of the team that conceded.
    const ball = this.mapDiscs[0]?.position ?? { x: 0, y: 0 };
    const sp = this.worldToScreen(ball.x, ball.y);
    if (this.effectsEnabled) {
      const wave = new ShockwaveFilter({ center: { x: sp.x, y: sp.y }, amplitude: 26, wavelength: 140, speed: 900, brightness: 1.15, radius: -1 });
      this.shockwave = wave;
      gsap.fromTo(wave, { time: 0 }, { time: 1.2, duration: 1.2, ease: 'none', onComplete: () => { if (this.shockwave === wave) this.shockwave = null; } });
      for (let i = 0; i < 70; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = 2 + Math.random() * 7;
        this.particles.push({ x: ball.x, y: ball.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 700 + Math.random() * 500, max: 1200, size: 1.5 + Math.random() * 3, color: i % 3 ? color : 0xffffff });
      }
    }
    this.rings.push({ x: ball.x, y: ball.y, r0: 10, r1: 160, age: 0, max: 700, color, width: 6 });
    this.shakeAmount = Math.max(this.shakeAmount, 6 + Math.min(speed, 12));
    gsap.fromTo(this.zoomPunch, { v: 1.06 }, { v: 1, duration: 0.8, ease: 'elastic.out(1, 0.5)' });
  }

  pauseCountdown(sim: { pauseTimer: number } | null): number {
    if (!sim || sim.pauseTimer === 0) return 0;
    return sim.pauseTimer === PAUSED ? -1 : sim.pauseTimer;
  }

  colorHex(team: number): string {
    return hex(TEAM_COLORS[team] ?? 0xffffff);
  }
}
