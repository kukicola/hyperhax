import { describe, expect, it } from 'vitest';
import {
  BUILTIN_MAPS,
  DEFAULT_SETTINGS,
  INPUT_DASH,
  INPUT_KICK,
  INPUT_RIGHT,
  KICK_MARGIN,
  kickPowerFor,
  packAnalog,
  parseStadium,
  PHASE_GOAL,
  PHASE_KICKOFF,
  PHASE_PLAYING,
  RED,
  BLUE,
  Simulation,
  type SimEvent,
} from '../src';

const futsal = parseStadium(BUILTIN_MAPS[0].source);

function setup() {
  const sim = new Simulation(futsal, { ...DEFAULT_SETTINGS });
  sim.addPlayer(1, RED);
  sim.resetPositions();
  return sim;
}

/** Puts player 1 right behind the ball, touching distance. */
function placeAtBall(sim: Simulation) {
  const p = sim.getPlayer(1)!;
  p.disc.x = sim.ball.x - p.disc.radius - sim.ball.radius - 1;
  p.disc.y = sim.ball.y;
  p.disc.xspeed = p.disc.yspeed = 0;
  return p;
}

function shoot(holdTicks: number): { speed: number; events: SimEvent[] } {
  const sim = setup();
  placeAtBall(sim);
  const events: SimEvent[] = [];
  for (let i = 0; i < holdTicks; i++) {
    sim.setInput(1, INPUT_KICK);
    sim.step(events);
    placeAtBall(sim); // keep the ball in reach while charging
  }
  sim.setInput(1, 0);
  sim.step(events);
  return { speed: Math.hypot(sim.ball.xspeed, sim.ball.yspeed), events };
}

describe('stadium parsing', () => {
  it('parses the built-in maps', () => {
    for (const m of BUILTIN_MAPS) {
      const s = parseStadium(m.source);
      expect(s.goals).toHaveLength(2);
      expect(s.discs.length).toBeGreaterThan(0);
    }
    expect(futsal.playerPhysics.kickStrength).toBe(4.5);
    expect(futsal.discs[0].radius).toBe(6.3);
  });
});

describe('futsal x2', () => {
  const x3 = parseStadium(BUILTIN_MAPS.find((m) => m.id === 'futsal-x3')!.source);
  const x2 = parseStadium(BUILTIN_MAPS.find((m) => m.id === 'futsal-x2')!.source);

  it('is smaller but keeps physics and the margins beyond the pitch', () => {
    expect(BUILTIN_MAPS.map((m) => m.id)).toEqual(['futsal-x3', 'futsal-x2']);
    expect(x2.bg.width).toBeLessThan(x3.bg.width);
    expect(x2.playerPhysics).toEqual(x3.playerPhysics);
    expect(x2.discs[0]).toEqual(x3.discs[0]);
    // Goal line sits the same distance behind the pitch edge, run-off is the same size.
    expect(x2.goals[1].p0x - x2.bg.width).toBeCloseTo(x3.goals[1].p0x - x3.bg.width);
    expect(x2.width - x2.bg.width).toBeCloseTo(x3.width - x3.bg.width);
    expect(x2.height - x2.bg.height).toBeCloseTo(x3.height - x3.bg.height);
    expect(Math.abs(x2.goals[0].p1y - x2.goals[0].p0y)).toBeCloseTo(120);
  });

  it('scores goals on both maps', () => {
    for (const stadium of [x3, x2]) {
      const sim = new Simulation(stadium, { ...DEFAULT_SETTINGS });
      sim.addPlayer(1, RED);
      sim.resetPositions();
      sim.ball.x = stadium.bg.width - 50;
      placeAtBall(sim);
      sim.setInput(1, INPUT_KICK);
      sim.step();
      sim.setInput(1, 0);
      for (let i = 0; i < 80 && sim.red === 0; i++) sim.step();
      expect(sim.red).toBe(1);
    }
  });
});

describe('charged kick', () => {
  it('does not kick while the button is held', () => {
    const sim = setup();
    placeAtBall(sim);
    for (let i = 0; i < 10; i++) {
      sim.setInput(1, INPUT_KICK);
      sim.step();
    }
    expect(sim.getPlayer(1)!.charging).toBe(true);
    expect(sim.phase).toBe(PHASE_KICKOFF);
  });

  it('kicks on release, harder the longer it was held', () => {
    const tap = shoot(1);
    const mid = shoot(15);
    const full = shoot(DEFAULT_SETTINGS.chargeTicks + 30);
    expect(tap.events.some((e) => e.type === 'kick')).toBe(true);
    expect(tap.speed).toBeGreaterThan(0);
    expect(mid.speed).toBeGreaterThan(tap.speed);
    expect(full.speed).toBeGreaterThan(mid.speed);
    expect(kickPowerFor(DEFAULT_SETTINGS, 1000)).toBeCloseTo(DEFAULT_SETTINGS.maxKickPower);
  });

  it('fires within the grace window when the ball arrives after release', () => {
    const sim = setup();
    const p = sim.getPlayer(1)!;
    p.disc.x = sim.ball.x - 40;
    p.disc.y = sim.ball.y;
    sim.setInput(1, INPUT_KICK);
    sim.step();
    sim.setInput(1, 0);
    sim.step();
    expect(p.armed).toBeGreaterThan(0);
    placeAtBall(sim);
    const events: SimEvent[] = [];
    sim.step(events);
    expect(events.some((e) => e.type === 'kick')).toBe(true);
  });

  it('slows the player while charging (original kicking acceleration)', () => {
    const run = (bits: number) => {
      const sim = setup();
      const p = sim.getPlayer(1)!;
      p.disc.y = 150;
      for (let i = 0; i < 30; i++) {
        sim.setInput(1, bits);
        sim.step();
      }
      return p.disc.xspeed;
    };
    expect(run(INPUT_RIGHT | INPUT_KICK)).toBeLessThan(run(INPUT_RIGHT));
  });
});

describe('kick reach (original margin)', () => {
  it('kicks the ball as it enters reach while kick is held, before touching', () => {
    const sim = setup();
    sim.phase = PHASE_PLAYING;
    const p = sim.getPlayer(1)!;
    p.disc.x = -60;
    const events: SimEvent[] = [];
    let gapAtKick = -1;
    for (let i = 0; i < 80 && gapAtKick < 0; i++) {
      const gap = Math.hypot(sim.ball.x - p.disc.x, sim.ball.y - p.disc.y) - p.disc.radius - sim.ball.radius;
      sim.setInput(1, INPUT_RIGHT | INPUT_KICK);
      sim.step(events);
      if (events.some((e) => e.type === 'kick')) gapAtKick = gap;
    }
    expect(gapAtKick).toBeGreaterThan(0);
    expect(gapAtKick).toBeLessThan(KICK_MARGIN);
    expect(sim.ball.xspeed).toBeGreaterThan(1);
  });

  it('does not fire when pressing with the ball already at the feet, fires on release', () => {
    const sim = setup();
    placeAtBall(sim);
    const events: SimEvent[] = [];
    for (let i = 0; i < 20; i++) {
      sim.setInput(1, INPUT_KICK);
      sim.step(events);
    }
    expect(events.some((e) => e.type === 'kick')).toBe(false);
    sim.setInput(1, 0);
    sim.step(events);
    expect(events.some((e) => e.type === 'kick')).toBe(true);
  });
});

describe('analog input', () => {
  const terminal = (input: number) => {
    const sim = setup();
    sim.phase = PHASE_PLAYING; // no kick-off barrier
    const p = sim.getPlayer(1)!;
    p.disc.y = 150;
    for (let i = 0; i < 300; i++) {
      sim.setInput(1, input);
      sim.step();
      if (p.disc.x > 300) p.disc.x = -300;
      if (p.disc.y > 200) p.disc.y = -200;
    }
    return { vx: p.disc.xspeed, vy: p.disc.yspeed };
  };

  it('moves slower with a half tilted stick and in any direction', () => {
    const full = terminal(packAnalog(0, 1, 0)).vx;
    expect(full).toBeCloseTo(terminal(INPUT_RIGHT).vx, 1);
    expect(terminal(packAnalog(0, 0.5, 0)).vx).toBeCloseTo(full / 2, 1);
    const angled = terminal(packAnalog(0, Math.cos(0.3), Math.sin(0.3)));
    expect(Math.atan2(angled.vy, angled.vx)).toBeCloseTo(0.3, 1);
  });
});

describe('ball safety', () => {
  it('does not tunnel through a wall on a very hard shot', () => {
    const sim = setup();
    sim.phase = PHASE_PLAYING;
    sim.ball.x = 530;
    sim.ball.y = 160; // beside the goal, the wall at x=550 is a thin segment
    sim.ball.xspeed = 30;
    for (let i = 0; i < 5; i++) sim.step();
    expect(sim.ball.x).toBeLessThan(550);
  });

  it('drops a ball stuck out of play back onto the pitch', () => {
    const sim = setup();
    sim.phase = PHASE_PLAYING;
    sim.ball.x = 600;
    sim.ball.y = 160;
    const events: SimEvent[] = [];
    for (let i = 0; i < 100; i++) sim.step(events);
    expect(Math.abs(sim.ball.x)).toBeLessThan(550);
    expect(events.some((e) => e.type === 'ballReset')).toBe(true);
  });

  it('can put the ball back on the centre spot', () => {
    const sim = setup();
    sim.ball.x = 200;
    sim.ball.xspeed = 3;
    sim.resetBall();
    expect([sim.ball.x, sim.ball.y, sim.ball.xspeed]).toEqual([0, 0, 0]);
  });
});

describe('dash', () => {
  it('boosts in the input direction and then cools down', () => {
    const sim = setup();
    const p = sim.getPlayer(1)!;
    p.disc.y = 150;
    const events: SimEvent[] = [];
    sim.setInput(1, INPUT_RIGHT | INPUT_DASH);
    sim.step(events);
    expect(events.filter((e) => e.type === 'dash')).toHaveLength(1);
    expect(p.disc.xspeed).toBeGreaterThan(DEFAULT_SETTINGS.dashImpulse * 0.9);
    expect(p.dashCd).toBe(DEFAULT_SETTINGS.dashCooldownTicks);
    // Holding or re-pressing during cooldown does nothing.
    sim.setInput(1, INPUT_RIGHT);
    sim.step();
    sim.setInput(1, INPUT_RIGHT | INPUT_DASH);
    sim.step(events);
    expect(events.filter((e) => e.type === 'dash')).toHaveLength(1);
    for (let i = 0; i < DEFAULT_SETTINGS.dashCooldownTicks; i++) {
      sim.setInput(1, 0);
      sim.step();
    }
    sim.setInput(1, INPUT_RIGHT | INPUT_DASH);
    sim.step(events);
    expect(events.filter((e) => e.type === 'dash')).toHaveLength(2);
  });
});

describe('scoring', () => {
  it('detects a goal and credits the scorer', () => {
    const sim = setup();
    sim.addPlayer(2, BLUE);
    sim.resetPositions();
    const events: SimEvent[] = [];
    // Shoot from just in front of the blue goal.
    sim.ball.x = 500;
    sim.ball.y = 0;
    placeAtBall(sim);
    sim.setInput(1, INPUT_KICK);
    sim.step(events);
    sim.setInput(1, 0);
    sim.step(events); // kick, kickoff -> playing
    expect(sim.phase).toBe(PHASE_PLAYING);
    for (let i = 0; i < 60 && sim.phase === PHASE_PLAYING; i++) sim.step(events);
    expect(sim.phase).toBe(PHASE_GOAL);
    expect(sim.red).toBe(1);
    const goal = events.find((e) => e.type === 'goal');
    expect(goal).toMatchObject({ team: RED, scorer: 1, ownGoal: false });
  });

  it('round-trips snapshots exactly', () => {
    const a = setup();
    a.addPlayer(2, BLUE);
    for (let i = 0; i < 50; i++) {
      a.setInput(1, INPUT_RIGHT | (i % 20 < 10 ? INPUT_KICK : 0));
      a.setInput(2, i % 30 === 0 ? INPUT_DASH : 0);
      a.step();
    }
    const b = new Simulation(futsal, { ...DEFAULT_SETTINGS });
    b.load(JSON.parse(JSON.stringify(a.snapshot())));
    for (let i = 0; i < 200; i++) {
      for (const s of [a, b]) {
        s.setInput(1, i % 7 < 4 ? INPUT_RIGHT | INPUT_KICK : INPUT_DASH);
        s.setInput(2, INPUT_RIGHT);
        s.step();
      }
    }
    expect(b.snapshot()).toEqual(a.snapshot());
  });
});
