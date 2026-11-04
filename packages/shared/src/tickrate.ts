import type { GameSettings } from './settings';
import type { Stadium } from './stadium';

/**
 * Length of one simulation step relative to the original 1/60 s. Physics constants of the
 * original are per 60 Hz step; at 120 Hz each step is half as long (scale 0.5).
 */
export function tickScale(tickRate: number): number {
  return 60 / tickRate;
}

/**
 * Converts per-step physics so the game plays at the same speed with shorter steps:
 * velocities scale with the step length, accelerations with its square, and damping is
 * applied per step so it compounds to the same amount per second. At 60 Hz the stadium is
 * returned untouched, keeping the physics bit-identical to the original.
 */
export function scaleStadium(stadium: Stadium, k: number): Stadium {
  if (k === 1) return stadium;
  const pp = stadium.playerPhysics;
  return {
    ...stadium,
    discs: stadium.discs.map((d) => ({
      ...d,
      xspeed: d.xspeed * k,
      yspeed: d.yspeed * k,
      xgravity: d.xgravity * k * k,
      ygravity: d.ygravity * k * k,
      damping: d.damping ** k,
    })),
    joints: stadium.joints.map((j) => ({ ...j, strength: Number.isFinite(j.strength) ? j.strength * k * k : j.strength })),
    playerPhysics: {
      ...pp,
      acceleration: pp.acceleration * k * k,
      kickingAcceleration: pp.kickingAcceleration * k * k,
      damping: pp.damping ** k,
      kickingDamping: pp.kickingDamping ** k,
      kickStrength: pp.kickStrength * k,
      kickback: pp.kickback * k,
      xgravity: pp.xgravity * k * k,
      ygravity: pp.ygravity * k * k,
    },
  };
}

/** Game rules counted in steps (charge, grace, cooldown) and the dash impulse, converted for the tick rate. */
export function scaleRules(settings: GameSettings, k: number): GameSettings {
  if (k === 1) return settings;
  return {
    ...settings,
    chargeTicks: Math.max(1, Math.round(settings.chargeTicks / k)),
    kickGraceTicks: Math.round(settings.kickGraceTicks / k),
    dashCooldownTicks: Math.round(settings.dashCooldownTicks / k),
    dashImpulse: settings.dashImpulse * k,
  };
}
