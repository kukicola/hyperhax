import { INPUT_DASH, INPUT_DOWN, INPUT_KICK, INPUT_LEFT, INPUT_RIGHT, INPUT_UP, packAnalog } from '@hyperhax/shared';

export const KEY_BINDINGS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  kick: ['Space', 'KeyX', 'KeyK'],
  dash: ['ShiftLeft', 'ShiftRight', 'KeyZ', 'KeyL'],
} as const;

const BIT: Record<keyof typeof KEY_BINDINGS, number> = {
  up: INPUT_UP,
  down: INPUT_DOWN,
  left: INPUT_LEFT,
  right: INPUT_RIGHT,
  kick: INPUT_KICK,
  dash: INPUT_DASH,
};

const KEY_TO_BIT = new Map<string, number>();
for (const [action, codes] of Object.entries(KEY_BINDINGS)) {
  for (const code of codes) KEY_TO_BIT.set(code, BIT[action as keyof typeof KEY_BINDINGS]);
}

// Standard gamepad layout. Button numbers only mean this when the browser reports
// mapping === 'standard'; otherwise they follow the controller's own order.
const PAD_KICK = [0, 2, 7]; // A / X / RT
const PAD_DASH = [1, 4, 5, 6]; // B / LB / RB / LT
/** Start / Options / Menu, and Back / Share / View. */
const PAD_START = 9;
const PAD_SELECT = 8;
// Unknown layout: only trust the first stick and the face buttons, which nearly all controllers put first.
const RAW_KICK = [0, 2];
const RAW_DASH = [1, 3];
/** Stick travel ignored around the centre, and where it already counts as fully tilted. */
const STICK_DEADZONE = 0.2;
const STICK_FULL = 0.92;
const DIRECTION_BITS = INPUT_UP | INPUT_DOWN | INPUT_LEFT | INPUT_RIGHT;

const isTyping = (el: Element | null) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);

/** Combines keyboard and every connected gamepad into the per-tick input bits. */
export class InputManager {
  private keys = new Set<string>();
  private startWasDown = false;
  private selectWasDown = false;
  onStart: (() => void) | null = null;
  onSelect: (() => void) | null = null;
  onGamepadChange: ((name: string | null) => void) | null = null;

  constructor() {
    window.addEventListener('keydown', this.keydown);
    window.addEventListener('keyup', this.keyup);
    window.addEventListener('blur', this.clear);
    window.addEventListener('gamepadconnected', this.padChange);
    window.addEventListener('gamepaddisconnected', this.padChange);
  }

  dispose(): void {
    window.removeEventListener('keydown', this.keydown);
    window.removeEventListener('keyup', this.keyup);
    window.removeEventListener('blur', this.clear);
    window.removeEventListener('gamepadconnected', this.padChange);
    window.removeEventListener('gamepaddisconnected', this.padChange);
  }

  private keydown = (e: KeyboardEvent) => {
    if (isTyping(document.activeElement)) return;
    const bit = KEY_TO_BIT.get(e.code);
    if (bit === undefined) return;
    e.preventDefault();
    this.keys.add(e.code);
  };

  private keyup = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private clear = () => this.keys.clear();

  private padChange = () => {
    const pad = this.pads()[0];
    const name = pad ? pad.id.replace(/\s*\(.*\)\s*/g, ' ').trim() || 'Gamepad' : null;
    this.onGamepadChange?.(pad && name ? (pad.mapping === 'standard' ? name : `${name} (basic layout: stick + face buttons)`) : null);
  };

  private pads(): Gamepad[] {
    return (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
  }

  poll(): number {
    let bits = 0;
    if (!isTyping(document.activeElement)) {
      for (const code of this.keys) bits |= KEY_TO_BIT.get(code) ?? 0;
    } else {
      this.keys.clear();
    }
    let start = false;
    let select = false;
    let ax = 0;
    let ay = 0;
    let analog = false;
    for (const pad of this.pads()) {
      const b = (i: number) => !!pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.5;
      const standard = pad.mapping === 'standard';
      if (standard) {
        if (b(12)) bits |= INPUT_UP;
        if (b(13)) bits |= INPUT_DOWN;
        if (b(14)) bits |= INPUT_LEFT;
        if (b(15)) bits |= INPUT_RIGHT;
      }
      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      const m = Math.hypot(x, y);
      if (!analog && m > STICK_DEADZONE) {
        // Any direction, and speed follows how far the stick is tilted.
        const k = Math.min(1, (m - STICK_DEADZONE) / (STICK_FULL - STICK_DEADZONE)) / m;
        ax = x * k;
        ay = y * k;
        analog = true;
      }
      if ((standard ? PAD_KICK : RAW_KICK).some(b)) bits |= INPUT_KICK;
      if ((standard ? PAD_DASH : RAW_DASH).some(b)) bits |= INPUT_DASH;
      if (standard && b(PAD_START)) start = true;
      if (standard && b(PAD_SELECT)) select = true;
    }
    if (start && !this.startWasDown) this.onStart?.();
    this.startWasDown = start;
    if (select && !this.selectWasDown) this.onSelect?.();
    this.selectWasDown = select;
    if ((bits & INPUT_UP) && (bits & INPUT_DOWN)) bits &= ~(INPUT_UP | INPUT_DOWN);
    if ((bits & INPUT_LEFT) && (bits & INPUT_RIGHT)) bits &= ~(INPUT_LEFT | INPUT_RIGHT);
    // Keys and the D-pad win over the stick.
    if (analog && (bits & DIRECTION_BITS) === 0) return packAnalog(bits, ax, ay);
    return bits;
  }

  rumble(strong: number, weak: number, duration: number): void {
    for (const pad of this.pads()) {
      const act = (pad as Gamepad & { vibrationActuator?: GamepadHapticActuator }).vibrationActuator;
      act?.playEffect?.('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
    }
  }
}
