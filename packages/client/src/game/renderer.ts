import { KICK_MARGIN, PAUSED, type SimPlayer, type Stadium } from '@hyperhax/shared';
import gsap from 'gsap';
import { ShockwaveFilter } from 'pixi-filters';
import { Application, ColorMatrixFilter, Container, Graphics, RenderTexture, Sprite, Texture, type Filter } from 'pixi.js';
import { BLUE_GLOW, discLook, drawPitchLines, pitchTexture, postTeam, RED_GLOW } from './pitch';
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
  avatar: Sprite;
  avatarKey: string;
  bodyKey: string;
  ringDrawn: boolean;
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

/**
 * Color emoji fonts come right after the display font, so an emoji avatar never falls back to a
 * plain text font that only has a black-and-white outline of it.
 */
const AVATAR_FONT = '"Chakra Petch", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Inter Variable", system-ui, sans-serif';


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
  private staticDiscs = new Container();
  private staticRoot = new Container();
  private staticSprite = new Sprite(Texture.EMPTY);
  private bakedScale = 0;
  private wantedScale = 0;
  private wantedSince = 0;
  private under = new Graphics();
  private discLayer = new Container();
  private playerLayer = new Container();
  private mapDiscLayer = new Container();
  private fx = new Graphics();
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
  private avatarCache = new Map<string, Texture>();
  private fontsPending = false;
  private fontsVersion = 0;
  private filterKey = '';
  private underDrawn = false;
  private fxDrawn = false;
  private lastTime = 0;
  private dashReady = true;
  private tmp: Vec = { x: 0, y: 0 };
  private destroyed = false;
  private parent!: HTMLElement;
  shakeEnabled = true;
  /** Pixels per world unit; 0 = fit the whole stadium. */
  zoom = 0;
  effectsEnabled = true;

  async init(parent: HTMLElement): Promise<void> {
    this.parent = parent;
    await this.app.init({
      width: Math.max(1, parent.clientWidth),
      height: Math.max(1, parent.clientHeight),
      // We render ourselves at the end of draw(), right after any resize, so a resized
      // (and therefore cleared) canvas is never shown blank.
      autoStart: false,
      // MSAA on a retina-sized canvas is costly and barely visible; the court is pre-rendered with it anyway.
      antialias: (window.devicePixelRatio || 1) < 2,
      background: 0x070b16,
      resolution: this.targetResolution(),
      autoDensity: true,
      preference: 'webgl',
    });
    if (this.destroyed) {
      this.app.destroy(true);
      return;
    }
    parent.appendChild(this.app.canvas);
    // If the browser resets the GPU context (e.g. low GPU memory), the baked court is lost: redo it.
    this.app.canvas.addEventListener('webglcontextlost', () => console.warn('[hyperhax] WebGL context lost'));
    this.app.canvas.addEventListener('webglcontextrestored', () => {
      console.warn('[hyperhax] WebGL context restored');
      this.bakedScale = 0;
      this.filterKey = '';
    });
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
    // The court, its lines and fixed discs are baked into one texture (see bake()); the
    // containers below are only rendered into it, never drawn per frame.
    this.staticRoot.addChild(this.fieldLayer, this.lines, this.staticDiscs);
    // The court covers everything behind it: draw it without blending.
    this.staticSprite.blendMode = 'none';
    this.world.addChild(this.staticSprite, this.under, this.ballGlow, this.discLayer, this.fx);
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
    this.fieldLayer.removeChildren().forEach((c) => c.destroy({ texture: true, textureSource: true }));
    this.buildField(stadium);
    this.buildLines(stadium);
    this.app.renderer.background.color = stadium.bg.type === 'grass' ? 0x06120b : 0x070b16;
    for (const g of this.mapDiscs) g.destroy();
    this.staticDiscs.removeChildren();
    this.mapDiscs = stadium.discs.map((d, i) => {
      const c = new Container();
      c.position.set(d.x, d.y);
      if (d.radius <= 0) return c;
      const g = new Graphics();
      const look = discLook(d, i);
      if (look === 'post') {
        const color = postTeam(stadium, d) === 1 ? RED_GLOW : BLUE_GLOW;
        const glow = new Sprite(this.glowTex);
        glow.anchor.set(0.5);
        glow.blendMode = 'add';
        glow.tint = color;
        glow.alpha = 0.55;
        glow.width = glow.height = d.radius * 7;
        g.circle(0, 0, d.radius).fill({ color: 0x0b1020 }).stroke({ width: 2, color });
        g.circle(0, 0, d.radius * 0.45).fill({ color: 0xffffff, alpha: 0.9 });
        c.addChild(glow, g);
      } else if (look === 'marker') {
        g.circle(0, 0, Math.min(d.radius, 3)).fill({ color: 0xffffff, alpha: 0.55 });
        c.addChild(g);
      } else {
        g.circle(0, 0, d.radius);
        if (d.color >= 0) g.fill({ color: d.color });
        g.stroke({ width: 2, color: 0x000000, alpha: 0.9 });
        c.addChild(g);
        if (look === 'ball') {
          // Subtle shading so the ball reads as a sphere.
          const shade = new Sprite(this.shadeTex);
          shade.anchor.set(0.5);
          shade.width = shade.height = d.radius * 2;
          c.addChild(shade);
        }
      }
      return c;
    });
    // Immovable discs (posts, markers) are baked with the court; the ball goes on top of everything else.
    this.mapDiscLayer.removeChildren();
    for (let i = this.mapDiscs.length - 1; i >= 0; i--) {
      const fixed = i > 0 && stadium.discs[i].invMass === 0;
      (fixed ? this.staticDiscs : this.mapDiscLayer).addChild(this.mapDiscs[i]);
    }
    this.ballTrail = [];
    this.bakedScale = 0;
  }

  /**
   * Renders the static court once at exactly the on-screen pixel density, so each frame
   * draws it as a single texture at 1:1 instead of re-rendering a huge image and all lines.
   */
  private bake(scale: number): void {
    const s = this.stadium!;
    const w = 2 * s.width;
    const h = 2 * s.height;
    const maxSize = Math.min(8192, (this.app.renderer as { gl?: WebGLRenderingContext }).gl?.getParameter(0x0d33) ?? 8192);
    const res = Math.min(scale * this.app.renderer.resolution, maxSize / Math.max(w, h));
    // MSAA only where it shows: at 2x density and above it is invisible but costs 4x the memory.
    const tex = RenderTexture.create({ width: w, height: h, resolution: res, antialias: res < 2 });
    this.staticRoot.position.set(s.width, s.height);
    this.app.renderer.render({ container: this.staticRoot, target: tex, clear: true });
    const old = this.staticSprite.texture;
    this.staticSprite.texture = tex;
    this.staticSprite.position.set(-s.width, -s.height);
    if (old !== Texture.EMPTY) old.destroy(true);
    this.bakedScale = scale;
  }

  /** Full device pixel density (capped at 2x). */
  private targetResolution(): number {
    return Math.min(window.devicePixelRatio || 1, 2);
  }

  private ensureBaked(scale: number, now: number): void {
    if (scale === this.bakedScale) return;
    // While the window is being resized, wait for the size to settle before re-baking.
    if (this.bakedScale !== 0 && Math.abs(scale - this.wantedScale) > 1e-6) {
      this.wantedScale = scale;
      this.wantedSince = now;
      return;
    }
    if (this.bakedScale === 0 || now - this.wantedSince > 150) this.bake(scale);
  }

  private buildField(s: Stadium): void {
    const pitch = pitchTexture(s);
    const field = new Sprite(pitch.texture);
    field.position.set(pitch.x, pitch.y);
    field.width = pitch.w;
    field.height = pitch.h;
    this.fieldLayer.addChild(field);
  }

  private buildLines(s: Stadium): void {
    drawPitchLines(this.lines, s);
  }

  /**
   * Avatar label drawn into its own texture with the visible glyphs (not the font's line box)
   * centred, so digits, letters and emoji all sit in the middle of the disc.
   */
  private avatarTexture(label: string, fontSize: number): Texture {
    const key = `${label}|${fontSize}|${this.textResolution}`;
    const cached = this.avatarCache.get(key);
    if (cached) return cached;
    const res = this.textResolution;
    const font = `700 ${fontSize * res}px ${AVATAR_FONT}`;
    if (!this.fontsPending && !document.fonts.check(font)) {
      // Draw now with the fallback font, and again once the real one has loaded.
      this.fontsPending = true;
      document.fonts.load(font).finally(() => {
        this.fontsPending = false;
        this.fontsVersion++;
        this.clearAvatarCache();
      });
    }
    const canvas = document.createElement('canvas');
    const c = canvas.getContext('2d')!;
    c.font = font;
    const m = c.measureText(label);
    const stroke = 2 * res;
    const w = Math.ceil(Math.max(m.actualBoundingBoxLeft + m.actualBoundingBoxRight, 1) + stroke * 2 + 4);
    const h = Math.ceil(Math.max(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, 1) + stroke * 2 + 4);
    // Even sizes keep the centre on a pixel boundary.
    canvas.width = w + (w % 2);
    canvas.height = h + (h % 2);
    c.font = font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    const x = canvas.width / 2 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2;
    const y = canvas.height / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    c.lineJoin = 'round';
    c.lineWidth = stroke;
    c.strokeStyle = 'rgba(0,0,0,0.35)';
    c.strokeText(label, x, y);
    c.fillStyle = '#ffffff';
    c.fillText(label, x, y);
    const tex = Texture.from(canvas);
    this.avatarCache.set(key, tex);
    return tex;
  }

  private clearAvatarCache(): void {
    const old = [...this.avatarCache.values()];
    this.avatarCache.clear();
    for (const v of this.players.values()) v.avatarKey = '';
    // Destroy after the sprites have switched to new textures.
    requestAnimationFrame(() => old.forEach((t) => t.destroy(true)));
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
    const avatar = new Sprite(Texture.EMPTY);
    avatar.anchor.set(0.5);
    root.addChild(halo, body, shade, avatar, ring);
    this.playerLayer.addChild(root);
    v = { root, body, shade, halo, ring, avatar, avatarKey: '', bodyKey: '', ringDrawn: false, ghosts: [] };
    this.players.set(id, v);
    return v;
  }

  private removePlayerView(id: number): void {
    const v = this.players.get(id);
    if (!v) return;
    v.root.destroy({ children: true });
    this.players.delete(id);
  }

  private updateCamera(ball: Vec | null, me: Vec | null, dt: number): void {
    const s = this.stadium!;
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const top = this.zoom > 0 ? 0 : 76;
    const bottom = this.zoom > 0 ? 0 : 18;
    let scale: number;
    if (this.zoom > 0) {
      scale = this.zoom;
    } else {
      scale = Math.min((W - 24) / (2 * s.width), (H - top - bottom) / (2 * s.height));
      if (s.maxViewWidth > 0) scale = Math.max(scale, W / s.maxViewWidth);
      scale = Math.max(0.45, Math.min(scale, 3));
    }
    if (Math.abs(scale * this.textResolution - this.scale * this.textResolution) > 0.01 || this.scale !== scale) {
      this.scale = scale;
      const res = Math.min(4, Math.max(1, scale * this.app.renderer.resolution));
      if (Math.abs(res - this.textResolution) > 0.25) {
        // Avatars are re-drawn at the new density on the next frame (their key includes it).
        this.textResolution = res;
        this.clearAvatarCache();
      }
    }
    const viewW = W / scale;
    const viewH = (H - top - bottom) / scale;
    // Like the original: follow the ball, pulled towards our player and never losing them off screen.
    let tx = 0;
    let ty = 0;
    if (me && s.cameraFollow === 'player') {
      tx = me.x;
      ty = me.y;
    } else if (ball) {
      tx = ball.x;
      ty = ball.y;
      if (me) {
        tx = (tx + me.x) / 2;
        ty = (ty + me.y) / 2;
        const mx = Math.max(0, viewW / 2 - 50);
        const my = Math.max(0, viewH / 2 - 50);
        tx = Math.max(me.x - mx, Math.min(me.x + mx, tx));
        ty = Math.max(me.y - my, Math.min(me.y + my, ty));
      }
    }
    const k = 1 - Math.pow(1 - 0.06, dt / 16.67);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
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
    this.ensureBaked(scale, performance.now());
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
    const pw = Math.max(1, this.parent.clientWidth);
    const ph = Math.max(1, this.parent.clientHeight);
    if (pw !== this.app.screen.width || ph !== this.app.screen.height) this.app.renderer.resize(pw, ph, this.app.renderer.resolution);
    const res = this.targetResolution();
    if (res !== this.app.renderer.resolution) {
      // Moved to a screen with a different pixel density.
      this.app.renderer.resize(pw, ph, res);
      this.bakedScale = 0;
    }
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
    this.ballGlow.width = this.ballGlow.height = ballR * (3.2 + Math.min(ballSpeed, 12) * 0.3);
    this.ballGlow.alpha = 0.1 + Math.min(ballSpeed / 10, 1) * 0.18;

    // Players.
    const seen = new Set<number>();
    let me: Vec | null = null;
    if (sim) {
      for (const p of sim.players) {
        seen.add(p.id);
        session.renderPos(p.id, p.disc.x, p.disc.y, pos);
        this.drawPlayer(p, meta.get(p.id), pos.x, pos.y, p.id === myId, dt, sim.rules.chargeTicks, sim.rules.dashCooldownTicks, sim.k);
        if (p.id === myId) me = { x: pos.x, y: pos.y };
      }
    }
    for (const id of [...this.players.keys()]) if (!seen.has(id)) this.removePlayerView(id);

    // Camera follows the ball (and the local player when the field does not fit).
    this.updateCamera(sim ? { x: ballX, y: ballY } : null, me, dt);
    this.shakeAmount *= Math.pow(0.86, dt / 16);

    this.drawUnderlay(sim ? { x: ballX, y: ballY, r: ballR, speed: ballSpeed } : null, dt);
    this.drawFx(dt);

    // Only touch the filter list when it changes; an empty list keeps rendering filter-free.
    const paused = !!sim && sim.pauseTimer > 0;
    const key = `${paused}|${this.shockwave !== null}`;
    if (key !== this.filterKey) {
      this.filterKey = key;
      const filters: Filter[] = [];
      if (paused) filters.push(this.gray);
      if (this.shockwave) filters.push(this.shockwave);
      this.stage.filterArea = filters.length ? this.app.screen : null!;
      this.stage.filters = filters.length ? filters : null!;
    }
    this.app.render();
  }

  private drawPlayer(p: SimPlayer, m: PlayerMeta | undefined, x: number, y: number, isMe: boolean, dt: number, chargeTicks: number, dashCd: number, k: number): void {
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
    const fontSize = Math.round(r * (Array.from(label).length > 1 ? 0.95 : 1.05));
    const avatarKey = `${label}|${fontSize}|${this.textResolution}|${this.fontsVersion}`;
    if (v.avatarKey !== avatarKey) {
      v.avatarKey = avatarKey;
      v.avatar.texture = this.avatarTexture(label, fontSize);
      v.avatar.scale.set(1 / this.textResolution);
    }

    // Glow: brighter while charging, always on for the local player.
    const t = p.charging ? Math.min(1, p.charge / Math.max(1, chargeTicks)) : 0;
    const full = t >= 1;
    const pulse = full ? 0.5 + 0.5 * Math.sin(performance.now() / 70) : 0;
    v.halo.width = v.halo.height = r * (3 + t * 1.2 + pulse * 0.4);
    v.halo.alpha = (isMe ? 0.16 : 0.07) + t * 0.25 + pulse * 0.12;
    if (p.charging) v.halo.tint = chargeColor(t);
    else v.halo.tint = color;

    const g = v.ring;
    const ringNeeded = p.charging || (isMe && dashCd > 0 && p.dashCd > 0);
    if (ringNeeded || v.ringDrawn) g.clear();
    v.ringDrawn = ringNeeded;
    if (p.charging) {
      // Drawn exactly at kick reach: releasing kick hits the ball if it is inside this ring.
      const ringR = r + KICK_MARGIN;
      g.circle(0, 0, ringR).stroke({ width: 2.5, color: 0x000000, alpha: 0.3 });
      if (t > 0) {
        g.moveTo(0, -ringR);
        g.arc(0, 0, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, t));
        g.stroke({ width: full ? 3 + pulse : 2.5, color: chargeColor(t), cap: 'round' });
      }
    }
    if (isMe && dashCd > 0) {
      if (p.dashCd > 0) {
        const prog = 1 - p.dashCd / dashCd;
        const rr = r + (p.charging ? 8.5 : 6);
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
    if (p.dashT * k < 14 && this.effectsEnabled) v.ghosts.push({ x, y, age: 0 });
    for (const gh of v.ghosts) gh.age += dt;
    v.ghosts = v.ghosts.filter((gh) => gh.age < 220).slice(-14);
  }

  private drawUnderlay(ball: { x: number; y: number; r: number; speed: number } | null, dt: number): void {
    if (ball) {
      this.ballTrail.push({ x: ball.x, y: ball.y, age: 0, speed: ball.speed });
      for (const p of this.ballTrail) p.age += dt;
      this.ballTrail = this.ballTrail.filter((p) => p.age < 160);
    } else this.ballTrail = [];
    const trail = this.effectsEnabled && this.ballTrail.some((p) => p.speed > 2.5);
    const ghosts = [...this.players.values()].some((v) => v.ghosts.length > 0);
    // Skip rebuilding the layer while there is nothing to draw on it.
    if (!trail && !ghosts && !this.underDrawn) return;
    this.underDrawn = trail || ghosts;
    const g = this.under;
    g.clear();
    // Dash ghosts.
    for (const [, v] of this.players) {
      const color = Number(v.halo.tint);
      for (const gh of v.ghosts) {
        const k = 1 - gh.age / 220;
        g.circle(gh.x, gh.y, (v.shade.width / 2) * (0.75 + 0.25 * k)).fill({ color, alpha: 0.14 * k });
      }
    }
    // Ball trail.
    if (ball && trail) {
      for (let i = 1; i < this.ballTrail.length; i++) {
        const a = this.ballTrail[i - 1];
        const b = this.ballTrail[i];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 40) continue;
        const k = 1 - b.age / 160;
        const fast = Math.min(1, Math.max(0, (b.speed - 2.5) / 6));
        if (fast <= 0) continue;
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: ball.r * 1.4 * k, color: 0xffffff, alpha: 0.2 * k * fast, cap: 'round' });
      }
    }
  }

  private drawFx(dt: number): void {
    const g = this.fx;
    const needed = this.particles.length > 0 || this.rings.length > 0;
    if (!needed && !this.fxDrawn) return;
    this.fxDrawn = needed;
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
    this.rings.push({ x, y, r0: 6, r1: 16 + strong * 22, age: 0, max: 240 + strong * 100, color: 0xffffff, width: 1.5 + strong * 2 });
    if (strong > 0.6) this.rings.push({ x, y, r0: 4, r1: 30 + strong * 26, age: 0, max: 360, color, width: 2 });
    if (!this.effectsEnabled) return;
    const n = Math.round(4 + strong * 10);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 1 + Math.random() * (1.5 + strong * 3.5);
      this.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 260 + Math.random() * 260, max: 520,
        size: 1.2 + Math.random() * 2.2, color: Math.random() < 0.5 ? 0xffffff : color,
      });
    }
    if (strong > 0.7) this.shakeAmount = Math.max(this.shakeAmount, 1.5 + strong * 3);
  }

  dashFx(x: number, y: number, vx: number, vy: number, team: number): void {
    if (!this.effectsEnabled) return;
    const color = TEAM_COLORS[team] ?? 0xffffff;
    const v = Math.hypot(vx, vy) || 1;
    for (let i = 0; i < 8; i++) {
      const spread = (Math.random() - 0.5) * 1.6;
      const a = Math.atan2(-vy / v, -vx / v) + spread;
      const s = 1 + Math.random() * 3;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 300, max: 300, size: 1.5 + Math.random() * 2, color: i % 2 ? 0x9be7ff : color });
    }
    this.rings.push({ x, y, r0: 14, r1: 26, age: 0, max: 220, color: 0x9be7ff, width: 1.5 });
  }

  goalFx(team: number, speed: number): void {
    const s = this.stadium;
    if (!s || !this.stage) return;
    const color = TEAM_COLORS[team] ?? 0xffffff;
    // The ball is in the net of the team that conceded.
    const ball = this.mapDiscs[0]?.position ?? { x: 0, y: 0 };
    const sp = this.worldToScreen(ball.x, ball.y);
    if (this.effectsEnabled) {
      const wave = new ShockwaveFilter({ center: { x: sp.x, y: sp.y }, amplitude: 14, wavelength: 120, speed: 900, brightness: 1.06, radius: -1 });
      this.shockwave = wave;
      gsap.fromTo(wave, { time: 0 }, { time: 1.2, duration: 1.2, ease: 'none', onComplete: () => { if (this.shockwave === wave) this.shockwave = null; } });
      for (let i = 0; i < 40; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = 1.5 + Math.random() * 5;
        this.particles.push({ x: ball.x, y: ball.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 700 + Math.random() * 500, max: 1200, size: 1.5 + Math.random() * 3, color: i % 3 ? color : 0xffffff });
      }
    }
    this.rings.push({ x: ball.x, y: ball.y, r0: 10, r1: 110, age: 0, max: 650, color, width: 4 });
    this.shakeAmount = Math.max(this.shakeAmount, 3 + Math.min(speed, 12) * 0.4);
    gsap.fromTo(this.zoomPunch, { v: 1.03 }, { v: 1, duration: 0.8, ease: 'elastic.out(1, 0.5)' });
  }

  pauseCountdown(sim: { pauseTimer: number } | null): number {
    if (!sim || sim.pauseTimer === 0) return 0;
    return sim.pauseTimer === PAUSED ? -1 : sim.pauseTimer;
  }

  colorHex(team: number): string {
    return hex(TEAM_COLORS[team] ?? 0xffffff);
  }
}
