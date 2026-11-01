import { useEffect, useRef } from 'react';
import { attachRenderer, input, session } from '../client';
import { Renderer, type PlayerMeta } from '../game/renderer';
import { useStore } from '../store';

/** Full-screen canvas; owns the render loop. */
export function GameView() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const renderer = new Renderer();
    let raf = 0;
    let alive = true;
    const meta = new Map<number, PlayerMeta>();
    const syncMeta = () => {
      meta.clear();
      for (const p of useStore.getState().room?.players ?? []) meta.set(p.id, { name: p.name, avatar: p.avatar, team: p.team });
    };
    syncMeta();
    const unsub = useStore.subscribe((s, prev) => {
      if (s.room?.players !== prev.room?.players) syncMeta();
    });
    renderer.init(el).then(() => {
      if (!alive) return;
      attachRenderer(renderer);
      const loop = (now: number) => {
        raf = requestAnimationFrame(loop);
        const bits = input.poll();
        session.frame(now, bits);
        renderer.draw(session, meta, session.myId);
      };
      raf = requestAnimationFrame(loop);
    });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      unsub();
      attachRenderer(null);
      renderer.destroy();
    };
  }, []);
  return <div ref={ref} className="absolute inset-0" />;
}
