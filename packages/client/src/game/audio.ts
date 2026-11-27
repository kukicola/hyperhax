import { ZZFX } from 'zzfx';

type Params = (number | undefined)[];

// ZzFX parameter lists: volume, randomness, frequency, attack, sustain, release, shape,
// shapeCurve, slide, deltaSlide, pitchJump, pitchJumpTime, repeatTime, noise, modulation,
// bitCrush, delay, sustainVolume, decay, tremolo, filter.
const KICK: Params = [1.4, 0.05, 120, 0, 0.012, 0.11, 0, 1.6, -9, 0, 0, 0, 0, 0.9, 0, 0, 0, 0.7, 0.03];
const KICK_HARD: Params = [1.6, 0.05, 90, 0, 0.02, 0.22, 4, 1, -3, 0, 0, 0, 0, 0, 0, 0.1, 0, 0.6, 0.06, 0, -1200];
const DASH: Params = [0.55, 0.05, 520, 0.03, 0.05, 0.22, 4, 1.4, -6, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.1, 0, 2400];
const WHISTLE: Params = [0.9, 0, 2150, 0.02, 0.32, 0.08, 0, 1.2, 0, 0, 0, 0, 0, 0, 30, 0, 0, 0.8, 0.02, 0.35];
const CROWD: Params = [0.9, 0.2, 90, 0.25, 1.1, 1.6, 4, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6, 0.4, 0.2, 900];
const NOTE: Params = [0.5, 0, 440, 0.01, 0.12, 0.25, 1, 1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.7, 0.05];
const CHAT: Params = [0.25, 0, 880, 0, 0.02, 0.08, 0, 1, 0, 0, 440, 0.04];
const TICK: Params = [0.4, 0, 660, 0, 0.03, 0.06, 1];

const cache = new Map<Params, number[]>();
const samples = (p: Params) => {
  let s = cache.get(p);
  if (!s) {
    s = ZZFX.buildSamples(...p);
    cache.set(p, s);
  }
  return s;
};

class Audio {
  volume = 0.7;

  unlock(): void {
    if (ZZFX.audioContext.state !== 'running') ZZFX.audioContext.resume().catch(() => {});
  }

  private play(p: Params, gain = 1, rate = 1, pan = 0): void {
    if (this.volume <= 0 || ZZFX.audioContext.state !== 'running') return;
    ZZFX.volume = 0.3 * this.volume;
    ZZFX.playSamples([samples(p)], gain, rate, Math.max(-1, Math.min(1, pan)));
  }

  kick(power: number, pan: number): void {
    const hard = power > 1.15;
    this.play(hard ? KICK_HARD : KICK, 0.6 + Math.min(1, power) * 0.5, 0.85 + power * 0.25, pan);
  }

  dash(pan: number): void {
    this.play(DASH, 1, 1, pan);
  }

  whistle(): void {
    this.play(WHISTLE);
  }

  goal(): void {
    this.play(CROWD);
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => setTimeout(() => this.play(NOTE, 1, f / 440), i * 110));
    setTimeout(() => this.whistle(), 60);
  }

  victory(): void {
    const notes = [392, 523.25, 659.25, 783.99, 659.25, 1046.5];
    notes.forEach((f, i) => setTimeout(() => this.play(NOTE, 1.1, f / 440), i * 140));
    this.play(CROWD, 1.2);
  }

  chat(): void {
    this.play(CHAT);
  }

  tick(): void {
    this.play(TICK);
  }

  /** 30 seconds left: two rising notes. */
  timeWarning(): void {
    [659.25, 987.77].forEach((f, i) => setTimeout(() => this.play(NOTE, 1.1, f / 440), i * 170));
  }

  /** Final countdown, one beep per second; the last three are higher and louder. */
  countdown(secondsLeft: number): void {
    const last = secondsLeft <= 3;
    this.play(TICK, last ? 1.5 : 1, last ? 1.5 : 1);
  }
}

export const audio = new Audio();

const unlock = () => audio.unlock();
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
