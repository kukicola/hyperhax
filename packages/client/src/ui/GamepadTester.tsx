import { useEffect, useState } from 'react';

interface PadState {
  id: string;
  mapping: string;
  buttons: number[];
  axes: string[];
}

/** Live readout of connected gamepads, to diagnose controllers with unusual layouts. */
export function GamepadTester() {
  const [pads, setPads] = useState<PadState[]>([]);
  useEffect(() => {
    let raf = 0;
    let last = '';
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const list = (navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
      const next = list.map((p) => ({
        id: p.id,
        mapping: p.mapping || 'none',
        buttons: p.buttons.flatMap((b, i) => (b.pressed || b.value > 0.5 ? [i] : [])),
        axes: p.axes.map((a) => a.toFixed(2)),
      }));
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setPads(next);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  if (!pads.length) return <p className="text-xs text-white/40">No gamepad detected. Press a button on it.</p>;
  return (
    <div className="space-y-2">
      {pads.map((p, i) => (
        <div key={i} className="rounded-xl bg-black/30 p-3 font-mono text-[11px] leading-relaxed text-white/70">
          <div className="truncate text-white/90">{p.id}</div>
          <div>
            layout: <span className={p.mapping === 'standard' ? 'text-emerald-300' : 'text-amber-300'}>{p.mapping}</span>
          </div>
          <div>buttons pressed: {p.buttons.length ? p.buttons.join(', ') : '–'}</div>
          <div className="truncate">axes: {p.axes.join('  ')}</div>
        </div>
      ))}
    </div>
  );
}
