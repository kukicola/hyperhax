import { PHASE_KICKOFF } from '@hyperhax/shared';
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
    <span ref={ref} className="inline-block w-10 text-center font-display text-3xl font-bold tabular-nums" style={{ color: team === 1 ? '#ffd0d6' : '#d2e7ff' }}>
      {value}
    </span>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function Scoreboard() {
  const hud = useStore((s) => s.hud);
  const room = useStore((s) => s.room);
  if (!room?.playing) return null;
  const limit = room.settings.timeLimit * 60;
  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2">
      <div className="glass flex items-center gap-1 overflow-hidden rounded-2xl p-1.5">
        <div className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-red-team/60 to-red-team/20 py-1 pr-1 pl-4">
          <span className="font-display text-xs font-bold tracking-[0.2em] text-white/80">RED</span>
          <Score value={hud.red} team={1} />
        </div>
        <div className="flex min-w-24 flex-col items-center px-3">
          <span className="font-display text-xl font-bold tabular-nums">{fmt(hud.seconds)}</span>
          <span className="font-display text-[10px] font-bold tracking-[0.2em] text-white/45 uppercase">
            {hud.overtime ? <span className="text-amber-300">Overtime</span> : hud.phase === PHASE_KICKOFF ? 'Kick-off' : limit ? `of ${fmt(limit)}` : `first to ${room.settings.scoreLimit || '∞'}`}
          </span>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-gradient-to-l from-blue-team/60 to-blue-team/20 py-1 pr-4 pl-1">
          <Score value={hud.blue} team={2} />
          <span className="font-display text-xs font-bold tracking-[0.2em] text-white/80">BLUE</span>
        </div>
      </div>
    </div>
  );
}
