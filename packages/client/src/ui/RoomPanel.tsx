import { BLUE, BUILTIN_MAPS, RED, SPECTATORS, type GameSettings, type PlayerInfo, type TeamId } from '@hyperhax/shared';
import clsx from 'clsx';
import { ArrowLeftRight, ChevronDown, Scale, Crown, LogOut, Pause, Play, Shuffle, Square, Upload, UserX, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { send } from '../client';
import { useStore } from '../store';
import { AvatarBadge, Slider, Toggle } from './common';

const TEAM_META: Record<TeamId, { label: string; cls: string; btn: string }> = {
  1: { label: 'Red', cls: 'team-col-red', btn: 'btn-red' },
  0: { label: 'Spectators', cls: 'team-col-spec', btn: 'btn-ghost' },
  2: { label: 'Blue', cls: 'team-col-blue', btn: 'btn-blue' },
};

function PlayerChip({ p, isAdmin, me }: { p: PlayerInfo; isAdmin: boolean; me: number }) {
  const [open, setOpen] = useState(false);
  const move = (team: TeamId) => {
    send({ t: 'setTeam', id: p.id, team });
    setOpen(false);
  };
  return (
    <div className="relative">
      <div
        draggable={isAdmin}
        onDragStart={(e) => e.dataTransfer.setData('text/player', String(p.id))}
        onClick={() => isAdmin && setOpen(!open)}
        onContextMenu={(e) => {
          if (!isAdmin) return;
          e.preventDefault();
          setOpen(true);
        }}
        className={clsx(
          'flex items-center gap-2.5 rounded-xl border border-white/5 bg-black/25 px-2.5 py-2 transition',
          isAdmin && 'cursor-grab hover:border-white/20 active:cursor-grabbing',
          p.id === me && 'ring-1 ring-accent/40',
        )}
      >
        <AvatarBadge avatar={p.avatar} name={p.name} team={p.team} size={28} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
        {p.rating > 0 && <span className="shrink-0 font-display text-[11px] font-bold text-accent/70" title="Rating">{p.rating}</span>}
        {p.admin && <Crown size={14} className="shrink-0 text-amber-300" />}
        <span className={clsx('shrink-0 font-display text-[11px] tabular-nums', p.ping < 80 ? 'text-emerald-300/70' : p.ping < 160 ? 'text-amber-300/70' : 'text-red-300/80')}>
          {p.ping}ms
        </span>
      </div>
      {open && (
        <div className="glass absolute top-full right-0 left-0 z-10 mt-1 space-y-1 rounded-xl p-1.5 text-sm" onMouseLeave={() => setOpen(false)}>
          <div className="truncate px-1.5 pt-0.5 text-[11px] font-semibold tracking-wider text-white/40 uppercase">{p.name}</div>
          <div className="grid grid-cols-3 gap-1">
            <button className="btn btn-red !px-2 !py-1.5" onClick={() => move(RED)}>Red</button>
            <button className="btn btn-ghost !px-2 !py-1.5" onClick={() => move(SPECTATORS)}>Spec</button>
            <button className="btn btn-blue !px-2 !py-1.5" onClick={() => move(BLUE)}>Blue</button>
          </div>
          {p.id !== me && (
            <div className="grid grid-cols-2 gap-1">
              <button
                className="btn btn-ghost !px-2 !py-1.5 text-amber-200"
                onClick={() => {
                  send({ t: 'giveAdmin', id: p.id });
                  setOpen(false);
                }}
              >
                <Crown size={13} /> Make admin
              </button>
              <button className="btn btn-ghost !px-2 !py-1.5 text-red-300" onClick={() => send({ t: 'kickPlayer', id: p.id })}>
                <UserX size={13} /> Kick
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TeamColumn({ team, players, isAdmin, me, locked }: { team: TeamId; players: PlayerInfo[]; isAdmin: boolean; me: number; locked: boolean }) {
  const [over, setOver] = useState(false);
  const meta = TEAM_META[team];
  const mine = players.some((p) => p.id === me);
  return (
    <div
      className={clsx('flex min-h-56 flex-col rounded-2xl p-3', meta.cls, over && 'drop-target')}
      onDragOver={(e) => {
        if (!isAdmin) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = Number(e.dataTransfer.getData('text/player'));
        if (id) send({ t: 'setTeam', id, team });
      }}
    >
      <div className="mb-3 flex items-center justify-between px-1">
        <span className="font-display text-sm font-bold tracking-[0.2em] uppercase">{meta.label}</span>
        <span className="font-display text-xs text-white/50">{players.length}</span>
      </div>
      <div className="flex-1 space-y-1.5">
        {players.map((p) => (
          <PlayerChip key={p.id} p={p} isAdmin={isAdmin} me={me} />
        ))}
      </div>
      {!mine && (isAdmin || !locked) && (
        <button className={clsx('btn mt-3 w-full !py-2', meta.btn)} onClick={() => send({ t: 'setTeam', id: me, team })}>
          {team === SPECTATORS ? 'Spectate' : `Join ${meta.label}`}
        </button>
      )}
    </div>
  );
}

/** "10 goals or 10 min" for a pair of limits (0 = none). */
export function limitsText(score: number, time: number): string {
  return [score && `${score} goals`, time && `${time} min`].filter(Boolean).join(' or ') || 'no limit';
}

function LimitSelect({ label, value, unit, disabled, onChange }: { label: string; value: number; unit: string; disabled: boolean; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold tracking-wider text-white/45 uppercase">{label}</span>
      <select className="field !py-2" disabled={disabled} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {Array.from({ length: 15 }, (_, i) => (
          <option key={i} value={i}>{i === 0 ? '∞' : `${i}${unit}`}</option>
        ))}
      </select>
    </label>
  );
}

/** Best of 1 or best of 3, with the limits of a game and of the decider. */
function MatchFormat({ settings: s, bestOf3, disabled }: { settings: GameSettings; bestOf3: boolean; disabled: boolean }) {
  const patch = (p: Partial<GameSettings>) => send({ t: 'settings', settings: p });
  const setFormat = (v: boolean) => send({ t: 'settings', settings: {}, bestOf3: v });
  return (
    <div className="rounded-2xl border border-white/5 bg-black/20 p-4">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div>
          <span className="mb-1 block text-[11px] font-semibold tracking-wider text-white/45 uppercase">Match format</span>
          <div className="flex overflow-hidden rounded-xl border border-white/10">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                className={clsx('px-4 py-2 font-display text-sm font-bold transition disabled:opacity-50', bestOf3 === v ? 'bg-accent/80 text-black' : 'bg-black/20 text-white/70 hover:bg-white/10')}
                disabled={disabled}
                onClick={() => setFormat(v)}
              >
                {v ? 'Best of 3' : 'Single game'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-3">
          <LimitSelect label={bestOf3 ? 'Games 1–2: goals' : 'Goals'} value={s.scoreLimit} unit="" disabled={disabled} onChange={(v) => patch({ scoreLimit: v })} />
          <LimitSelect label={bestOf3 ? 'Games 1–2: time' : 'Time'} value={s.timeLimit} unit=" min" disabled={disabled} onChange={(v) => patch({ timeLimit: v })} />
        </div>
        {bestOf3 && (
          <div className="flex gap-3">
            <LimitSelect label="Decider: goals" value={s.deciderScoreLimit} unit="" disabled={disabled} onChange={(v) => patch({ deciderScoreLimit: v })} />
            <LimitSelect label="Decider: time" value={s.deciderTimeLimit} unit=" min" disabled={disabled} onChange={(v) => patch({ deciderTimeLimit: v })} />
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-white/40">
        {bestOf3
          ? 'First team to win 2 games takes the match. Teams switch sides after every game; the series is rated as one match, and a 2–0 win counts more than 2–1.'
          : 'One game decides the match.'}{' '}
        A game tied at the time limit goes to golden goal.
      </p>
    </div>
  );
}

function AdminSettings({ settings, disabled }: { settings: GameSettings; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const patch = (p: Partial<GameSettings>) => send({ t: 'settings', settings: p });
  return (
    <div className="rounded-2xl border border-white/5 bg-black/20">
      <button className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-white/80" onClick={() => setOpen(!open)}>
        <span>Gameplay tuning {disabled && <span className="ml-2 text-xs font-normal text-white/40">(locked during a match)</span>}</span>
        <ChevronDown size={16} className={clsx('transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
          <Slider label="Full charge time" value={settings.chargeTicks} min={5} max={120} step={1} disabled={disabled} format={(v) => `${(v / 60).toFixed(2)}s`} onChange={(v) => patch({ chargeTicks: v })} />
          <Slider label="Shot grace window" value={settings.kickGraceTicks} min={0} max={20} step={1} disabled={disabled} format={(v) => `${Math.round((v / 60) * 1000)}ms`} onChange={(v) => patch({ kickGraceTicks: v })} />
          <Slider label="Tap power" value={settings.minKickPower} min={0.1} max={1.5} step={0.05} disabled={disabled} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch({ minKickPower: v })} />
          <Slider label="Full charge power" value={settings.maxKickPower} min={0.5} max={2.5} step={0.05} disabled={disabled} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch({ maxKickPower: v })} />
          <Slider label="Dash cooldown" value={settings.dashCooldownTicks} min={0} max={600} step={10} disabled={disabled} format={(v) => `${(v / 60).toFixed(1)}s`} onChange={(v) => patch({ dashCooldownTicks: v })} />
          <Slider label="Dash strength" value={settings.dashImpulse} min={0} max={6} step={0.1} disabled={disabled} format={(v) => v.toFixed(1)} onChange={(v) => patch({ dashImpulse: v })} />
        </div>
      )}
    </div>
  );
}

export function RoomPanel() {
  const room = useStore((s) => s.room)!;
  const me = useStore((s) => s.myId);
  const isAdmin = room.adminId === me;
  const fileRef = useRef<HTMLInputElement>(null);
  const byTeam = (t: TeamId) => room.players.filter((p) => p.team === t);
  const s = room.settings;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[3px]">
      <div className="glass flex max-h-full w-full max-w-6xl flex-col gap-4 overflow-y-auto rounded-3xl p-6 scrollbar-thin">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate font-display text-2xl font-bold">{room.name}</h2>
            <p className="text-sm text-white/45">
              {room.mapName} · {room.players.length}/{room.maxPlayers} players ·{' '}
              {room.bestOf3
                ? `best of 3: games to ${limitsText(s.scoreLimit, s.timeLimit)}, decider to ${limitsText(s.deciderScoreLimit, s.deciderTimeLimit)}`
                : `single game to ${limitsText(s.scoreLimit, s.timeLimit)}`}{' '}
              · {room.ranked ? 'ranked' : 'unranked'}
            </p>
            {room.series && (
              <p className="mt-1 font-display text-sm font-bold tracking-wider text-white/70 uppercase">
                Game {room.series.game} of 3 · series <span className="text-[#ff8b9a]">{room.series.red}</span> – <span className="text-[#86c0ff]">{room.series.blue}</span>
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {room.playing && (
              <button className="btn btn-ghost" onClick={() => useStore.setState({ panelOpen: false })}>
                <X size={16} /> Back to game
              </button>
            )}
            <button className="btn btn-ghost text-red-200" onClick={() => send({ t: 'leaveRoom' })}>
              <LogOut size={16} /> Leave
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <TeamColumn team={RED} players={byTeam(RED)} isAdmin={isAdmin} me={me} locked={room.teamsLocked} />
          <TeamColumn team={SPECTATORS} players={byTeam(SPECTATORS)} isAdmin={isAdmin} me={me} locked={room.teamsLocked} />
          <TeamColumn team={BLUE} players={byTeam(BLUE)} isAdmin={isAdmin} me={me} locked={room.teamsLocked} />
        </div>

        {isAdmin ? (
          <>
            <div className="flex flex-wrap items-end gap-3">
              {!room.playing ? (
                <button className="btn btn-primary !px-6 !py-3 text-base" onClick={() => send({ t: 'start' })}>
                  <Play size={18} /> {room.bestOf3 ? 'Start best of 3' : 'Start game'}
                </button>
              ) : (
                <>
                  <button className="btn btn-ghost !py-3" onClick={() => send({ t: 'stop' })}>
                    <Square size={16} /> Stop
                  </button>
                  <button className="btn btn-ghost !py-3" onClick={() => send({ t: 'pause' })}>
                    {room.paused ? <Play size={16} /> : <Pause size={16} />} {room.paused ? 'Resume' : 'Pause'}
                  </button>
                </>
              )}
              <button className="btn btn-ghost !py-3" disabled={room.playing} onClick={() => send({ t: 'swapTeams' })}>
                <ArrowLeftRight size={16} /> Swap teams
              </button>
              <button className="btn btn-ghost !py-3" disabled={room.playing} onClick={() => send({ t: 'randomize' })}>
                <Shuffle size={16} /> Random teams
              </button>
              <button className="btn btn-ghost !py-3" disabled={room.playing} onClick={() => send({ t: 'balanceTeams' })} title="Split players into even teams by rating">
                <Scale size={16} /> Balance teams
              </button>
              <label className="block min-w-40 flex-1">
                <span className="mb-1 block text-[11px] font-semibold tracking-wider text-white/45 uppercase">Stadium</span>
                <div className="flex gap-2">
                  <select className="field !py-2" disabled={room.playing} value={room.mapId} onChange={(e) => send({ t: 'setMap', id: e.target.value })}>
                    {BUILTIN_MAPS.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                    {room.mapId === 'custom' && <option value="custom">{room.mapName}</option>}
                  </select>
                  <button className="btn btn-ghost !p-2.5" disabled={room.playing} title="Load a .hbs stadium" onClick={() => fileRef.current?.click()}>
                    <Upload size={16} />
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".hbs,.json,.json5,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) send({ t: 'uploadMap', source: await file.text() });
                    }}
                  />
                </div>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-6 px-1">
              <Toggle label="Lock teams" checked={room.teamsLocked} onChange={(v) => send({ t: 'settings', settings: {}, teamsLocked: v })} />
              <Toggle
                label="Ranked"
                checked={room.ranked}
                disabled={room.playing}
                onChange={(v) => send({ t: 'settings', settings: {}, ranked: v })}
              />
              <span className="text-xs text-white/40">Click or right-click a player to move them, make them admin or kick them. Drag to move between teams.</span>
            </div>
            <MatchFormat settings={s} bestOf3={room.bestOf3} disabled={room.playing} />
            <AdminSettings settings={s} disabled={room.playing} />
          </>
        ) : (
          <div className="rounded-2xl border border-white/5 bg-black/20 px-4 py-3 text-sm text-white/55">
            {room.playing ? (room.series ? `Best of 3 in progress: game ${room.series.game}.` : 'Match in progress.') : 'Waiting for the admin to start the game…'}
            <span className="ml-2 text-white/35">
              Tap {Math.round(s.minKickPower * 100)}% → charged {Math.round(s.maxKickPower * 100)}% in {(s.chargeTicks / 60).toFixed(2)}s · dash every{' '}
              {(s.dashCooldownTicks / 60).toFixed(1)}s
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
