import gsap from 'gsap';
import { useLayoutEffect, useRef } from 'react';
import { useStore } from '../store';

export function Banner() {
  const banner = useStore((s) => s.banner);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!banner || !ref.current) return;
    const el = ref.current;
    const letters = el.querySelectorAll('.letter');
    const tl = gsap.timeline({ onComplete: () => useStore.setState((s) => (s.banner?.key === banner.key ? { banner: null } : {})) });
    tl.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.15 })
      .fromTo(letters, { y: 80, opacity: 0, scale: 0.4, rotate: -12 }, { y: 0, opacity: 1, scale: 1, rotate: 0, duration: 0.7, ease: 'back.out(2.2)', stagger: 0.045 }, 0)
      .fromTo(el.querySelector('.sub'), { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 0.35)
      .fromTo(el.querySelector('.bar'), { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'power3.out' }, 0.1)
      .to(el, { opacity: 0, y: -30, duration: 0.45, ease: 'power2.in' }, banner.kind === 'victory' ? 4.2 : 2.1);
    return () => {
      tl.kill();
    };
  }, [banner]);

  if (!banner) return null;
  const color = banner.team === 1 ? '#ff4d63' : '#3d9bff';
  return (
    <div ref={ref} className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center">
      <div className="bar absolute h-44 w-full" style={{ background: `linear-gradient(90deg, transparent, ${color}55 20%, ${color}88 50%, ${color}55 80%, transparent)` }} />
      <div className="banner-title relative text-[clamp(4rem,12vw,10rem)] text-white" style={{ textShadow: `0 0 40px ${color}, 0 8px 0 rgb(0 0 0 / 0.35)` }}>
        {Array.from(banner.title).map((ch, i) => (
          <span key={i} className="letter inline-block whitespace-pre">
            {ch}
          </span>
        ))}
      </div>
      {banner.subtitle && <div className="sub relative mt-2 font-display text-xl font-bold tracking-widest text-white/90 uppercase">{banner.subtitle}</div>}
    </div>
  );
}
