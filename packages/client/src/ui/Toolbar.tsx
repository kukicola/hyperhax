import clsx from 'clsx';
import { Menu, Settings, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { applyPrefs } from '../client';
import { useStore } from '../store';

/** FPS and ping, top-left. */
export function Stats() {
  const show = useStore((s) => s.prefs.showStats);
  const myId = useStore((s) => s.myId);
  const ping = useStore((s) => s.room?.players.find((p) => p.id === myId)?.ping ?? 0);
  const fpsRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!show) return;
    let raf = 0;
    let frames = 0;
    let since = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      frames++;
      if (now - since >= 500) {
        if (fpsRef.current) fpsRef.current.textContent = String(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [show]);

  if (!show) return null;
  return (
    <div className="pointer-events-none absolute top-3 left-3 z-20 flex gap-3 rounded-lg bg-black/45 px-2.5 py-1 font-display text-xs font-bold tabular-nums text-white/75 ring-1 ring-white/10 backdrop-blur">
      <span>
        <span ref={fpsRef}>–</span> <span className="text-white/40">FPS</span>
      </span>
      <span className={clsx(ping < 80 ? 'text-emerald-300' : ping < 160 ? 'text-amber-300' : 'text-red-300')}>
        {ping} <span className="text-white/40">ms</span>
      </span>
    </div>
  );
}

function VolumeControl() {
  const volume = useStore((s) => s.prefs.volume);
  const setPrefs = useStore((s) => s.setPrefs);
  const [open, setOpen] = useState(false);
  const lastVolume = useRef(volume || 0.7);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const set = (v: number) => {
    if (v > 0) lastVolume.current = v;
    setPrefs({ volume: v });
    applyPrefs();
  };
  const Icon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  return (
    <div ref={ref} className="relative">
      <button className="btn btn-ghost glass !p-2.5" onClick={() => setOpen(!open)} title="Volume">
        <Icon size={18} />
      </button>
      {open && (
        <div className="glass absolute top-full right-0 mt-2 flex w-56 items-center gap-3 rounded-xl p-3">
          <button className="text-white/70 hover:text-white" onClick={() => set(volume > 0 ? 0 : lastVolume.current)} title={volume > 0 ? 'Mute' : 'Unmute'}>
            <Icon size={18} />
          </button>
          <input type="range" className="flex-1" min={0} max={100} value={Math.round(volume * 100)} onChange={(e) => set(Number(e.target.value) / 100)} />
          <span className="w-9 text-right font-display text-xs font-bold text-accent">{Math.round(volume * 100)}%</span>
        </div>
      )}
    </div>
  );
}

/** Top-right buttons: volume, settings and (in a match) the room menu. */
export function Toolbar({ showMenu }: { showMenu: boolean }) {
  return (
    <div className="absolute top-3 right-3 z-50 flex gap-2">
      <VolumeControl />
      <button className="btn btn-ghost glass !p-2.5" onClick={() => useStore.setState({ settingsOpen: true })} title="Settings">
        <Settings size={18} />
      </button>
      {showMenu && (
        <button className="btn btn-ghost glass !p-2.5" onClick={() => useStore.setState({ panelOpen: true })} title="Room (Esc)">
          <Menu size={18} />
        </button>
      )}
    </div>
  );
}
