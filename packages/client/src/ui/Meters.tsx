import { useEffect, useRef } from 'react';
import { session } from '../client';

/** Bottom HUD with the local player's shot charge and dash cooldown, updated every frame without re-rendering. */
export function Meters() {
  const root = useRef<HTMLDivElement>(null);
  const charge = useRef<HTMLDivElement>(null);
  const dash = useRef<HTMLDivElement>(null);
  const dashLabel = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const sim = session.playing ? session.sim : null;
      const p = sim?.getPlayer(session.myId);
      if (!root.current) return;
      root.current.style.opacity = p ? '1' : '0';
      if (!p || !sim) return;
      const t = p.charging ? Math.min(1, p.charge / Math.max(1, sim.settings.chargeTicks)) : 0;
      charge.current!.style.transform = `scaleX(${t})`;
      charge.current!.style.filter = t >= 1 ? 'brightness(1.4) drop-shadow(0 0 8px #ff5a1f)' : '';
      const total = sim.settings.dashCooldownTicks;
      const d = total > 0 ? 1 - p.dashCd / total : 1;
      dash.current!.style.transform = `scaleX(${d})`;
      dash.current!.style.opacity = d >= 1 ? '1' : '0.55';
      dashLabel.current!.textContent = d >= 1 ? 'DASH READY' : `DASH ${(p.dashCd / 60).toFixed(1)}s`;
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div ref={root} className="pointer-events-none absolute bottom-4 left-1/2 z-20 w-64 -translate-x-1/2 space-y-1.5 opacity-0 transition-opacity">
      <div className="relative h-2.5 overflow-hidden rounded-full bg-black/40 ring-1 ring-white/10">
        <div ref={charge} className="absolute inset-0 origin-left bg-gradient-to-r from-white via-[#ffd23f] to-[#ff5a1f]" style={{ transform: 'scaleX(0)' }} />
      </div>
      <div className="relative h-1.5 overflow-hidden rounded-full bg-black/40 ring-1 ring-white/10">
        <div ref={dash} className="absolute inset-0 origin-left bg-accent" />
      </div>
      <div className="text-center font-display text-[10px] font-bold tracking-[0.25em] text-white/60">
        <span ref={dashLabel}>DASH READY</span>
      </div>
    </div>
  );
}
