import { MAX_AVATAR, type TeamId } from '@hyperhax/shared';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

export function Logo({ size = 'lg' }: { size?: 'sm' | 'lg' }) {
  return (
    <div className={clsx('select-none font-display font-bold tracking-tight', size === 'lg' ? 'text-6xl md:text-8xl' : 'text-2xl')}>
      <span className="logo-text">HYPER</span>
      <span className="text-white/90">HAX</span>
    </div>
  );
}

export const teamClass = (team: TeamId) => (team === 1 ? 'bg-red-team' : team === 2 ? 'bg-blue-team' : 'bg-slate-600');

export function AvatarBadge({ avatar, name, team, size = 32 }: { avatar: string; name: string; team: TeamId; size?: number }) {
  const label = avatar || name.slice(0, 1).toUpperCase();
  return (
    <div
      className={clsx('flex shrink-0 items-center justify-center rounded-full font-display font-bold text-white ring-2 ring-black/60', teamClass(team))}
      style={{ width: size, height: size, fontSize: size * (Array.from(label).length > 1 ? 0.4 : 0.48) }}
    >
      {label}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div className={clsx('glass max-h-full w-full overflow-y-auto rounded-2xl p-6 scrollbar-thin', wide ? 'max-w-5xl' : 'max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-display text-xl font-bold tracking-wide">{title}</h2>
          <button className="btn btn-ghost !p-2" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={clsx('flex cursor-pointer items-center justify-between gap-3 text-sm', disabled && 'pointer-events-none opacity-50')}>
      <span className="text-white/80">{label}</span>
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className={clsx('relative h-6 w-11 rounded-full transition-colors', checked ? 'bg-accent/80' : 'bg-white/15')}
      >
        <span className={clsx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </button>
    </label>
  );
}

export function Slider({
  label, value, min, max, step, onChange, format, disabled,
}: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string; disabled?: boolean;
}) {
  return (
    <label className={clsx('block text-sm', disabled && 'opacity-60')}>
      <div className="mb-1 flex justify-between">
        <span className="text-white/70">{label}</span>
        <span className="font-display font-bold text-accent">{format ? format(value) : value}</span>
      </div>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function ProfileForm({ initialName, initialAvatar, cta, onSubmit }: { initialName: string; initialAvatar: string; cta: string; onSubmit: (name: string, avatar: string) => void }) {
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const name = String(f.get('name') ?? '').trim();
        const avatar = Array.from(String(f.get('avatar') ?? '').trim()).slice(0, MAX_AVATAR).join('');
        if (name) onSubmit(name, avatar);
      }}
    >
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold tracking-wider text-white/50 uppercase">Nickname</span>
          <input name="name" className="field" maxLength={20} defaultValue={initialName} placeholder="Your name" autoFocus required />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold tracking-wider text-white/50 uppercase">Avatar</span>
          <input name="avatar" className="field text-center font-display font-bold" maxLength={8} defaultValue={initialAvatar} placeholder="10" />
        </label>
      </div>
      <p className="text-xs text-white/40">Avatar is shown on your disc: up to 2 characters or an emoji.</p>
      <button className="btn btn-primary w-full !py-3 text-base">{cta}</button>
    </form>
  );
}
