/** Durations are in ticks of the original 60 Hz game; the simulation converts them to its own rate. */
export interface GameSettings {
  /** Goals needed to win a game, 0 = unlimited. In a best of 3: games 1 and 2. */
  scoreLimit: number;
  /** Minutes per game, 0 = unlimited. In a best of 3: games 1 and 2. */
  timeLimit: number;
  /** Score limit of the deciding game 3 of a best of 3. */
  deciderScoreLimit: number;
  /** Time limit (minutes) of the deciding game 3 of a best of 3. */
  deciderTimeLimit: number;
  /** Ticks of holding kick to reach full power. */
  chargeTicks: number;
  /** Kick strength multiplier for a tap. */
  minKickPower: number;
  /** Kick strength multiplier for a fully charged shot. */
  maxKickPower: number;
  /** After releasing kick, the shot still fires if the ball comes into reach within this many ticks. */
  kickGraceTicks: number;
  /** Ticks between dashes. */
  dashCooldownTicks: number;
  /** Velocity added by a dash. */
  dashImpulse: number;
}

export const DEFAULT_SETTINGS: GameSettings = {
  scoreLimit: 10,
  timeLimit: 10,
  deciderScoreLimit: 5,
  deciderTimeLimit: 5,
  chargeTicks: 42,
  minKickPower: 0.5,
  maxKickPower: 1.4,
  kickGraceTicks: 6,
  dashCooldownTicks: 180,
  dashImpulse: 2.6,
};

type Range = { min: number; max: number; step: number; int?: boolean };

export const SETTINGS_LIMITS: Record<keyof GameSettings, Range> = {
  scoreLimit: { min: 0, max: 14, step: 1, int: true },
  timeLimit: { min: 0, max: 14, step: 1, int: true },
  deciderScoreLimit: { min: 0, max: 14, step: 1, int: true },
  deciderTimeLimit: { min: 0, max: 14, step: 1, int: true },
  chargeTicks: { min: 1, max: 180, step: 1, int: true },
  minKickPower: { min: 0, max: 3, step: 0.05 },
  maxKickPower: { min: 0, max: 3, step: 0.05 },
  kickGraceTicks: { min: 0, max: 30, step: 1, int: true },
  dashCooldownTicks: { min: 0, max: 1200, step: 10, int: true },
  dashImpulse: { min: 0, max: 8, step: 0.1 },
};

/** Clamps untrusted settings into the allowed ranges. */
export function sanitizeSettings(base: GameSettings, patch: Partial<Record<keyof GameSettings, unknown>>): GameSettings {
  const out = { ...base };
  for (const key of Object.keys(SETTINGS_LIMITS) as (keyof GameSettings)[]) {
    const v = patch[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const r = SETTINGS_LIMITS[key];
    const clamped = Math.min(r.max, Math.max(r.min, v));
    out[key] = r.int ? Math.round(clamped) : clamped;
  }
  return out;
}

/** Kick strength multiplier for a charge of `charge` ticks. Ease-out so short holds still feel snappy. */
export function kickPowerFor(settings: GameSettings, charge: number): number {
  const t = Math.min(1, Math.max(0, charge / Math.max(1, settings.chargeTicks)));
  const eased = 1 - (1 - t) * (1 - t);
  return settings.minKickPower + (settings.maxKickPower - settings.minKickPower) * eased;
}

/** Games a team must win to take a best-of-3 series. */
export const SERIES_WINS = 2;

/** Settings of a best-of-3 game (1-based): game 3, the decider, has its own score and time limits. */
export function seriesGameSettings(settings: GameSettings, game: number): GameSettings {
  return game < 3 ? settings : { ...settings, scoreLimit: settings.deciderScoreLimit, timeLimit: settings.deciderTimeLimit };
}
