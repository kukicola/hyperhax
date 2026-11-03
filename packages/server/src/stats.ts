import { RED, SPEED_TO_KMH, type MatchPlayerStats, type MatchSummary, type SimEvent, type Simulation } from '@hyperhax/shared';

interface Line {
  profileId: string;
  name: string;
  avatar: string;
  team: 1 | 2;
  goals: number;
  assists: number;
  ownGoals: number;
  shotsOnTarget: number;
  saves: number;
  touches: number;
  possessionTicks: number;
  fastestShot: number;
}

export interface Participant {
  connId: number;
  profileId: string;
  name: string;
  avatar: string;
}

/** Collects one match's statistics from simulation events, keyed by profile so rejoins keep their line. */
export class MatchStats {
  private lines = new Map<string, Line>();
  private teamTicks: [number, number] = [0, 0];
  private lastToucher: number | null = null;
  private lineupSize = -1;

  constructor(private readonly resolve: (connId: number) => Participant | undefined) {}

  private line(connId: number, sim: Simulation): Line | undefined {
    const who = this.resolve(connId);
    const team = sim.getPlayer(connId)?.team;
    if (!who || !team) return undefined;
    let l = this.lines.get(who.profileId);
    if (!l) {
      l = { profileId: who.profileId, name: who.name, avatar: who.avatar, team, goals: 0, assists: 0, ownGoals: 0, shotsOnTarget: 0, saves: 0, touches: 0, possessionTicks: 0, fastestShot: 0 };
      this.lines.set(who.profileId, l);
    }
    l.team = team;
    l.name = who.name;
    l.avatar = who.avatar;
    return l;
  }

  /** Call after every simulation tick. */
  tick(sim: Simulation, events: readonly SimEvent[], playing: boolean): void {
    // Everyone who plays gets a line, even without touching the ball.
    if (sim.players.length !== this.lineupSize) {
      this.lineupSize = sim.players.length;
      for (const p of sim.players) this.line(p.id, sim);
    }
    for (const e of events) {
      switch (e.type) {
        case 'kick': {
          const l = this.line(e.id, sim);
          if (!l) break;
          if (e.onTarget) l.shotsOnTarget++;
          l.fastestShot = Math.max(l.fastestShot, Math.round(e.speed * SPEED_TO_KMH));
          break;
        }
        case 'save': {
          const l = this.line(e.id, sim);
          if (l) l.saves++;
          break;
        }
        case 'goal': {
          if (e.scorer !== null) {
            const l = this.line(e.scorer, sim);
            if (l) {
              if (e.ownGoal) l.ownGoals++;
              else l.goals++;
            }
          }
          if (e.assist !== null) {
            const l = this.line(e.assist, sim);
            if (l) l.assists++;
          }
          break;
        }
        default:
          break;
      }
    }
    const toucher = sim.lastToucher;
    if (toucher !== null && toucher !== this.lastToucher) {
      const l = this.line(toucher, sim);
      if (l) l.touches++;
    }
    this.lastToucher = toucher;
    if (playing && toucher !== null) {
      const l = this.line(toucher, sim);
      if (l) {
        l.possessionTicks++;
        this.teamTicks[l.team === RED ? 0 : 1]++;
      }
    }
  }

  /** Simple MVP score: goals weigh most, then assists, saves and shots on target. */
  private static score(l: Line, winner: 1 | 2): number {
    return l.goals * 3 + l.assists * 2 + l.saves * 1.5 + l.shotsOnTarget * 0.5 - l.ownGoals * 2 + (l.team === winner ? 1 : 0);
  }

  mvp(winner: 1 | 2): string | null {
    let best: Line | null = null;
    for (const l of this.lines.values()) if (!best || MatchStats.score(l, winner) > MatchStats.score(best, winner)) best = l;
    return best && MatchStats.score(best, winner) > 0 ? best.profileId : null;
  }

  /** Totals to add to each player's career. */
  careers(): Map<string, { goals: number; assists: number; ownGoals: number; saves: number; shots: number }> {
    const out = new Map<string, { goals: number; assists: number; ownGoals: number; saves: number; shots: number }>();
    for (const l of this.lines.values()) {
      out.set(l.profileId, { goals: l.goals, assists: l.assists, ownGoals: l.ownGoals, saves: l.saves, shots: l.shotsOnTarget });
    }
    return out;
  }

  summary(sim: Simulation, map: string, winner: 1 | 2, ranked: boolean, rated: boolean, ratings: Map<string, { before: number; after: number }>, mvp: string | null): MatchSummary {
    const total = this.teamTicks[0] + this.teamTicks[1];
    const players: MatchPlayerStats[] = [...this.lines.values()]
      .map((l) => ({
        profileId: l.profileId,
        name: l.name,
        avatar: l.avatar,
        team: l.team,
        goals: l.goals,
        assists: l.assists,
        ownGoals: l.ownGoals,
        shotsOnTarget: l.shotsOnTarget,
        saves: l.saves,
        touches: l.touches,
        possession: total ? l.possessionTicks / total : 0,
        fastestShot: l.fastestShot,
        mvp: l.profileId === mvp,
        ratingBefore: ratings.get(l.profileId)?.before ?? 0,
        ratingAfter: ratings.get(l.profileId)?.after ?? 0,
      }))
      .sort((a, b) => a.team - b.team || b.goals - a.goals || b.assists - a.assists);
    return {
      red: sim.red,
      blue: sim.blue,
      winner,
      duration: Math.round(sim.time),
      map,
      possession: total ? [this.teamTicks[0] / total, this.teamTicks[1] / total] : [0.5, 0.5],
      ranked,
      rated,
      players,
    };
  }
}
