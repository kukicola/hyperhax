import { Lock, Play, Plus, RefreshCw, Settings, Trophy, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { send } from '../client';
import { useStore } from '../store';
import { AvatarBadge, Logo, Modal } from './common';
import { ControlsCard } from './Controls';
import { Leaderboard } from './Leaderboard';

function CreateRoom({ onClose }: { onClose: () => void }) {
  const name = useStore((s) => s.prefs.name);
  return (
    <Modal title="Create room" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          send({
            t: 'createRoom',
            name: String(f.get('name') ?? ''),
            password: String(f.get('password') ?? ''),
            maxPlayers: Number(f.get('max') ?? 12),
          });
          onClose();
        }}
      >
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold tracking-wider text-white/50 uppercase">Room name</span>
          <input name="name" className="field" maxLength={40} defaultValue={`${name}'s room`} autoFocus />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold tracking-wider text-white/50 uppercase">Password</span>
            <input name="password" className="field" maxLength={64} placeholder="optional" type="password" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold tracking-wider text-white/50 uppercase">Max players</span>
            <select name="max" className="field" defaultValue={12}>
              {[2, 4, 6, 8, 10, 12, 16, 20, 30].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn btn-primary w-full !py-3">
          <Play size={16} /> Create & join
        </button>
      </form>
    </Modal>
  );
}

function PasswordPrompt({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <Modal title="Password required" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          send({ t: 'joinRoom', id, password: String(new FormData(e.currentTarget).get('password') ?? '') });
          onClose();
        }}
      >
        <input name="password" type="password" className="field" autoFocus placeholder="Room password" />
        <button className="btn btn-primary w-full">Join</button>
      </form>
    </Modal>
  );
}

export function Lobby() {
  const rooms = useStore((s) => s.rooms);
  const prefs = useStore((s) => s.prefs);
  const rating = useStore((s) => s.profile?.rating);
  const status = useStore((s) => s.status);
  const [creating, setCreating] = useState(false);
  const [locked, setLocked] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'open') return;
    send({ t: 'listRooms' });
    const t = setInterval(() => send({ t: 'listRooms' }), 5000);
    return () => clearInterval(t);
  }, [status]);

  return (
    <div className="relative mx-auto flex h-full max-w-6xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <Logo size="sm" />
        <div className="flex items-center gap-2">
          <button className="btn btn-ghost !py-1.5 !pl-1.5" onClick={() => useStore.setState({ settingsOpen: true })}>
            <AvatarBadge avatar={prefs.avatar} name={prefs.name} team={1} size={28} />
            <span className="max-w-40 truncate">{prefs.name}</span>
            {rating !== undefined && <span className="font-display text-xs font-bold text-accent">{rating}</span>}
            <Settings size={15} className="text-white/50" />
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 gap-6 md:grid-cols-[1fr_22rem]">
        <section className="glass flex min-h-0 flex-col rounded-2xl">
          <div className="flex items-center justify-between border-b border-white/5 p-5">
            <div>
              <h2 className="font-display text-xl font-bold">Rooms</h2>
              <p className="text-xs text-white/45">{rooms.length ? `${rooms.length} open` : 'Nobody is playing yet — start a room!'}</p>
            </div>
            <div className="flex gap-2">
              <button className="btn btn-ghost !p-2.5" onClick={() => send({ t: 'listRooms' })} aria-label="Refresh">
                <RefreshCw size={16} />
              </button>
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                <Plus size={16} /> Create room
              </button>
            </div>
          </div>
          <div className="scrollbar-thin min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {rooms.length === 0 && (
              <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 text-white/35">
                <Users size={40} strokeWidth={1.2} />
                <span className="text-sm">No rooms yet</span>
              </div>
            )}
            {rooms.map((r) => (
              <button
                key={r.id}
                className="group flex w-full items-center gap-4 rounded-xl border border-white/5 bg-white/[0.03] p-4 text-left transition hover:border-accent/30 hover:bg-white/[0.07]"
                onClick={() => (r.locked ? setLocked(r.id) : send({ t: 'joinRoom', id: r.id, password: '' }))}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-red-team/40 to-blue-team/40 font-display font-bold">
                  {r.players}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-semibold">
                    <span className="truncate">{r.name}</span>
                    {r.locked && <Lock size={13} className="text-amber-300" />}
                    {r.ranked && (
                      <span className="flex items-center gap-1 rounded-full bg-amber-300/10 px-2 py-0.5 font-display text-[10px] font-bold tracking-wider text-amber-200/90 uppercase">
                        <Trophy size={10} /> Ranked
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-white/45">
                    {r.map} · {r.players}/{r.maxPlayers} players
                  </div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 font-display text-[11px] font-bold tracking-wider uppercase ${r.playing ? 'bg-emerald-400/15 text-emerald-300' : 'bg-white/10 text-white/50'}`}
                >
                  {r.playing ? 'Live' : 'Waiting'}
                </span>
                <Play size={16} className="text-white/30 transition group-hover:text-accent" />
              </button>
            ))}
          </div>
        </section>
        <aside className="scrollbar-thin min-h-0 space-y-6 overflow-y-auto">
          <Leaderboard />
          <ControlsCard />
        </aside>
      </div>
      {creating && <CreateRoom onClose={() => setCreating(false)} />}
      {locked && <PasswordPrompt id={locked} onClose={() => setLocked(null)} />}
    </div>
  );
}
