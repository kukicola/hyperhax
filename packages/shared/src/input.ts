import { INPUT_ANALOG, INPUT_DOWN, INPUT_LEFT, INPUT_RIGHT, INPUT_UP } from './constants';

/** Packs buttons with an analog stick direction (each axis in [-1, 1]). */
export function packAnalog(bits: number, x: number, y: number): number {
  const q = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 127) + 128;
  return (bits & 63) | INPUT_ANALOG | (q(x) << 8) | (q(y) << 16);
}

/**
 * Movement vector of an input. Digital directions give the original unit vectors;
 * analog input gives a vector of length <= 1 so a half-tilted stick moves at half acceleration.
 */
export function inputAxes(input: number, out: { x: number; y: number }): { x: number; y: number } {
  if (input & INPUT_ANALOG) {
    let x = (((input >> 8) & 255) - 128) / 127;
    let y = (((input >> 16) & 255) - 128) / 127;
    const len = Math.sqrt(x * x + y * y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    out.x = x;
    out.y = y;
    return out;
  }
  let x = 0;
  let y = 0;
  if (input & INPUT_UP) y--;
  if (input & INPUT_DOWN) y++;
  if (input & INPUT_LEFT) x--;
  if (input & INPUT_RIGHT) x++;
  if (x !== 0 && y !== 0) {
    // Same operation as the original so diagonal movement is bit-identical.
    const f = Math.sqrt(x * x + y * y);
    x /= f;
    y /= f;
  }
  out.x = x;
  out.y = y;
  return out;
}
