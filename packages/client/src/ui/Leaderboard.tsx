import clsx from 'clsx';
import { Trophy } from 'lucide-react';
import { useEffect } from 'react';
import { send } from '../client';
import { useStore } from '../store';
import { AvatarBadge } from './common';

export function Leaderboard() {
  const entries = useStore((s) => s.leaderboard);
  const me = useStore((s) => s.profile);
  const status = useStore((s) => s.status);

  useEffect(() => {
    if (status !== 'open') return;
    send({ t: 'leaderboard' });
    const t = setInterval(() => send({ t: 'leaderboard' }), 15000);
    return () => clearInterval(t);
  }, [status]);

  return (
    <div className="glass rounded-2xl p-5">
      <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold">
        <Trophy size={18} className="text-amber-300" /> Leaderboard
      </h2>
      {me && (
        <div className="mb-3 grid grid-cols-4 gap-2 rounded-xl bg-white/5 p-3 text-center">
          {[
            ['Rating', me.rating],
            ['W – L', `${me.wins}–${me.losses}`],
            ['Goals', me.goals],
            ['MVP', me.mvps],
          ].map(([label, value]) => (
            <div key={label}>
              <div className="font-display text-lg font-bold text-white">{value}</div>
              <div className="text-[10px] font-semibold tracking-wider text-white/40 uppercase">{label}</div>
            </div>
          ))}
        </div>
      )}
      {entries.length === 0 ? (
        <p className="py-4 text-center text-sm text-white/40">Finish a match to get on the board.</p>
      ) : (
        <div className="scrollbar-thin max-h-80 overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] tracking-wider text-white/40 uppercase">
                <th className="pb-2 font-semibold">#</th>
                <th className="pb-2 font-semibold">Player</th>
                <th className="pb-2 text-right font-semibold">Rating</th>
                <th className="pb-2 text-right font-semibold" title="Wins – losses">W–L</th>
                <th className="pb-2 text-right font-semibold" title="Goals">G</th>
                <th className="pb-2 text-right font-semibold" title="Assists">A</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={e.id} className={clsx('border-t border-white/5', e.id === me?.id && 'bg-accent/10')}>
                  <td className={clsx('py-1.5 font-display font-bold', i === 0 ? 'text-amber-300' : i < 3 ? 'text-white/80' : 'text-white/40')}>{i + 1}</td>
                  <td className="py-1.5">
                    <div className="flex items-center gap-2">
                      <AvatarBadge avatar={e.avatar} name={e.name} team={0} size={22} />
                      <span className="max-w-28 truncate">{e.name}</span>
                    </div>
                  </td>
                  <td className="py-1.5 text-right font-display font-bold text-accent">{e.rating}</td>
                  <td className="py-1.5 text-right text-white/70 tabular-nums">
                    {e.wins}–{e.losses}
                  </td>
                  <td className="py-1.5 text-right text-white/70 tabular-nums">{e.goals}</td>
                  <td className="py-1.5 text-right text-white/70 tabular-nums">{e.assists}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
