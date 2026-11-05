/**
 * Simulation steps per second. The original game runs at 60; stadium physics and game settings
 * stay expressed for 60 and are converted by the simulation (see tickrate.ts).
 */
export const TICK_RATE = 120;

export const SPECTATORS = 0;
export const RED = 1;
export const BLUE = 2;
export type TeamId = 0 | 1 | 2;
export type PlayingTeam = 1 | 2;

/** Input bit flags sent by clients every tick. */
export const INPUT_UP = 1;
export const INPUT_DOWN = 2;
export const INPUT_LEFT = 4;
export const INPUT_RIGHT = 8;
export const INPUT_KICK = 16;
export const INPUT_DASH = 32;

/** Collision flags, same bits as the original stadium format. */
export const CF = {
  ball: 1,
  red: 2,
  blue: 4,
  redKO: 8,
  blueKO: 16,
  wall: 32,
  kick: 64,
  score: 128,
  c0: 1 << 28,
  c1: 1 << 29,
  c2: 1 << 30,
  c3: 1 << 31,
  all: 63,
} as const;

/** Player discs collide with ball, red, blue and walls. */
export const PLAYER_CMASK = CF.ball | CF.red | CF.blue | CF.wall;
export const TEAM_CGROUP = [0, CF.red, CF.blue] as const;
/** Extra cMask bit for every player while the given team kicks off. */
export const KICKOFF_MASK = [-1, CF.redKO, CF.blueKO] as const;
/** Horizontal side of a team: red on the left, blue on the right. */
export const TEAM_SIDE = [0, -1, 1] as const;

export const PHASE_KICKOFF = 0;
export const PHASE_PLAYING = 1;
export const PHASE_GOAL = 2;
export const PHASE_END = 3;
export type Phase = 0 | 1 | 2 | 3;

/** Ticks the game stays frozen after a goal / after the final whistle. */
export const GOAL_PAUSE_TICKS = 150;
export const END_PAUSE_TICKS = 300;
/** pauseTimer value while paused; after resuming it counts down to 0. */
export const PAUSED = 120;

export const TEAM_NAMES = ['Spectators', 'Red', 'Blue'] as const;

/** Set when the input carries analog stick axes (bits 8-15: x, bits 16-23: y, offset by 128). */
export const INPUT_ANALOG = 64;
/** All bits a client may send. */
export const INPUT_MASK = 0xffffff;
/** Distance beyond touching from which a player can kick (original game). */
export const KICK_MARGIN = 4;

/** Ball speed (units per tick) to the km/h shown to players. */
export const SPEED_TO_KMH = 10;
