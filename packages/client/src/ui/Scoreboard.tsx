import { PHASE_KICKOFF } from '@hyperhax/shared';
import clsx from 'clsx';
import gsap from 'gsap';
import { useEffect, useRef } from 'react';
import { useStore } from '../store';

function Score({ value, team }: { value: number; team: 1 | 2 }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    gsap.fromTo(ref.current, { scale: 1.9, color: '#ffffff' }, { scale: 1, color: team === 1 ? '#ffd0d6' : '#d2e7ff', duration: 0.9, ease: 'elastic.out(1, 0.45)' });
  }, [value, team]);
  return (
    <span ref={ref} className="inline-block w-14 text-center font-display text-4xl font-bold tabular-nums" style={{ color: team === 1 ? '#ffd0d6' : '#d2e7ff' }}>
      {value}
    </span>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function Scoreboard() {
  const hud = useStore((s) => s.hud);
  const room = useStore((s) => s.room);
  const game = useStore((s) => s.gameSettings);
  if (!room?.playing) return null;
  const settings = game ?? room.settings;
  const limit = settings.timeLimit * 60;
  const series = room.series;
  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-1">
      <div className="glass flex items-center gap-1 overflow-hidden rounded-2xl p-2">
        <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-red-team/60 to-red-team/20 py-1.5 pr-1 pl-5">
          <span className="font-display text-sm font-bold tracking-[0.2em] text-white/80">RED</span>
          <Score value={hud.red} team={1} />
        </div>
        <div className="flex min-w-32 flex-col items-center px-4">
          <span
            className={clsx(
              'font-display text-2xl font-bold tabular-nums',
              limit && !hud.overtime && limit - hud.seconds <= 10 ? 'animate-pulse text-red-300' : limit && !hud.overtime && limit - hud.seconds <= 30 && 'text-amber-300',
            )}
          >
            {fmt(hud.seconds)}
          </span>
          <span className="font-display text-xs font-bold tracking-[0.2em] text-white/45 uppercase">
            {hud.overtime ? <span className="text-amber-300">Overtime</span> : hud.phase === PHASE_KICKOFF ? 'Kick-off' : limit ? `of ${fmt(limit)}` : `first to ${settings.scoreLimit || '∞'}`}
          </span>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-gradient-to-l from-blue-team/60 to-blue-team/20 py-1.5 pr-5 pl-1">
          <Score value={hud.blue} team={2} />
          <span className="font-display text-sm font-bold tracking-[0.2em] text-white/80">BLUE</span>
        </div>
      </div>
      {series && (
        <div className="glass flex items-center gap-3 rounded-xl px-4 py-1 font-display text-sm font-bold tracking-[0.15em] uppercase">
          <span className="text-white/55">{series.game === 3 ? 'Decider' : `Game ${series.game}`} of 3</span>
          <span className="tabular-nums">
            <span className="text-[#ff8b9a]">{series.red}</span>
            <span className="mx-1.5 text-white/30">–</span>
            <span className="text-[#86c0ff]">{series.blue}</span>
          </span>
        </div>
      )}
    </div>
  );
}
