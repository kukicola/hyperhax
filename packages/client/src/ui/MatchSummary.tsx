import type { MatchPlayerStats } from '@hyperhax/shared';
import clsx from 'clsx';
import gsap from 'gsap';
import { Crown, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from '../store';
import { AvatarBadge } from './common';

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

function Delta({ p, rated }: { p: MatchPlayerStats; rated: boolean }) {
  if (!rated) return <span className="text-white/30">–</span>;
  const d = p.ratingAfter - p.ratingBefore;
  return (
    <span className={clsx('font-display font-bold tabular-nums', d > 0 ? 'text-emerald-300' : d < 0 ? 'text-red-300' : 'text-white/50')}>
      {p.ratingAfter} <span className="text-[11px]">({d > 0 ? '+' : ''}{d})</span>
    </span>
  );
}

function TeamTable({ team, players, rated }: { team: 1 | 2; players: MatchPlayerStats[]; rated: boolean }) {
  return (
    <div className={clsx('rounded-2xl p-3', team === 1 ? 'team-col-red' : 'team-col-blue')}>
      <div className="mb-2 px-1 font-display text-sm font-bold tracking-[0.2em] uppercase">{team === 1 ? 'Red' : 'Blue'}</div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-[10px] tracking-wider text-white/45 uppercase">
            <th className="pb-1.5 text-left font-semibold">Player</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Goals">G</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Assists">A</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Shots on target">SoT</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Saves">Sv</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Possession">Poss</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold" title="Fastest shot">km/h</th>
            <th className="px-1.5 pb-1.5 text-right font-semibold">Rating</th>
          </tr>
        </thead>
        <tbody>
          {players.map((p) => (
            <tr key={p.profileId} className="border-t border-white/5">
              <td className="py-1.5">
                <div className="flex items-center gap-2">
                  <AvatarBadge avatar={p.avatar} name={p.name} team={team} size={24} />
                  <span className="max-w-44 truncate font-medium">{p.name}</span>
                  {p.mvp && (
                    <span className="flex items-center gap-1 rounded-full bg-amber-300/15 px-1.5 py-0.5 font-display text-[10px] font-bold text-amber-200">
                      <Crown size={11} /> MVP
                    </span>
                  )}
                  {p.ownGoals > 0 && <span className="text-[10px] text-red-300/80">{p.ownGoals} OG</span>}
                </div>
              </td>
              <td className="px-1.5 py-1.5 text-right font-display font-bold tabular-nums">{p.goals}</td>
              <td className="px-1.5 py-1.5 text-right tabular-nums text-white/80">{p.assists}</td>
              <td className="px-1.5 py-1.5 text-right tabular-nums text-white/80">{p.shotsOnTarget}</td>
              <td className="px-1.5 py-1.5 text-right tabular-nums text-white/80">{p.saves}</td>
              <td className="px-1.5 py-1.5 text-right tabular-nums text-white/80">{pct(p.possession)}</td>
              <td className="px-1.5 py-1.5 text-right tabular-nums text-white/80">{p.fastestShot || '–'}</td>
              <td className="py-1.5 pl-1.5 text-right">
                <Delta p={p} rated={rated} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** End-of-match screen: score, possession, per-player stats, MVP and rating changes. */
export function MatchSummary() {
  const summary = useStore((s) => s.matchSummary);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useStore.setState({ matchSummary: null });

  useLayoutEffect(() => {
    if (summary && ref.current) gsap.fromTo(ref.current, { opacity: 0, y: 24, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: 'power3.out' });
  }, [summary]);

  useEffect(() => {
    if (!summary) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [summary]);

  if (!summary) return null;
  const color = summary.winner === 1 ? '#ff4d63' : '#3d9bff';
  const red = summary.players.filter((p) => p.team === 1);
  const blue = summary.players.filter((p) => p.team === 2);
  return (
    <div className="absolute inset-0 z-[45] flex items-center justify-center bg-black/80 p-4">
      <div ref={ref} className="glass max-h-full w-full max-w-6xl space-y-4 overflow-y-auto rounded-3xl p-6 scrollbar-thin">
        <div className="flex items-start justify-between">
          <div>
            <div className="banner-title text-4xl" style={{ color, textShadow: `0 0 24px ${color}88` }}>
              {summary.winner === 1 ? 'RED' : 'BLUE'} WINS{summary.games && ' THE SERIES'}
            </div>
            {summary.games && (
              <div className="mt-2 flex flex-wrap gap-2">
                {summary.games.map((g, i) => (
                  <span key={i} className="rounded-lg bg-black/30 px-2.5 py-1 font-display text-sm font-bold tabular-nums">
                    <span className="mr-2 text-[11px] tracking-wider text-white/40 uppercase">{i === 2 ? 'Decider' : `Game ${i + 1}`}</span>
                    <span className="text-[#ff8b9a]">{g.red}</span>
                    <span className="mx-1 text-white/30">–</span>
                    <span className="text-[#86c0ff]">{g.blue}</span>
                  </span>
                ))}
              </div>
            )}
            <div className="mt-1 text-sm text-white/50">
              {summary.games && 'Best of 3 · games shown in the final colors · '}
              {summary.map} · {fmt(summary.duration)}
              {!summary.ranked ? ' · unranked match' : !summary.rated && ' · not rated (a team was empty)'}
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div className="font-display text-5xl font-bold tabular-nums">
              <span className="text-[#ff8b9a]">{summary.red}</span>
              <span className="mx-2 text-white/30">–</span>
              <span className="text-[#86c0ff]">{summary.blue}</span>
            </div>
            <button className="btn btn-ghost !p-2" onClick={close} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-[11px] font-semibold tracking-wider text-white/45 uppercase">
            <span>Possession {pct(summary.possession[0])}</span>
            <span>{pct(summary.possession[1])}</span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-black/40">
            <div className="bg-red-team" style={{ width: pct(summary.possession[0]) }} />
            <div className="bg-blue-team" style={{ width: pct(summary.possession[1]) }} />
          </div>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <TeamTable team={1} players={red} rated={summary.rated} />
          <TeamTable team={2} players={blue} rated={summary.rated} />
        </div>
        <div className="flex justify-end">
          <button className="btn btn-primary" onClick={close}>
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
