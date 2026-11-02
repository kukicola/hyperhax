import { MAX_CHAT } from '@hyperhax/shared';
import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { send } from '../client';
import { useStore, type ChatLine } from '../store';

const lineColor: Record<ChatLine['kind'], string> = {
  chat: 'text-white/90',
  system: 'text-accent/80',
  goal: 'text-amber-200 font-semibold',
  join: 'text-emerald-300/80',
  leave: 'text-white/40',
};

export function Chat({ dim }: { dim: boolean }) {
  const chat = useStore((s) => s.chat);
  const players = useStore((s) => s.room?.players);
  const [focused, setFocused] = useState(false);
  const [now, setNow] = useState(Date.now());
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seenAt = useRef(new Map<number, number>());

  for (const l of chat) if (!seenAt.current.has(l.id)) seenAt.current.set(l.id, Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [chat, focused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && document.activeElement !== input.current && !(document.activeElement instanceof HTMLInputElement)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const teamOf = (id?: number) => players?.find((p) => p.id === id)?.team ?? 0;
  const visible = focused || !dim ? chat.slice(-60) : chat.slice(-8).filter((l) => now - (seenAt.current.get(l.id) ?? 0) < 9000);

  return (
    <div className="pointer-events-auto absolute bottom-3 left-3 z-20 w-[min(26rem,calc(100vw-1.5rem))]">
      <div
        ref={list}
        className={clsx(
          'scrollbar-thin mb-2 max-h-56 space-y-0.5 overflow-y-auto rounded-xl px-3 py-2 text-[13px] leading-snug transition',
          focused || !dim ? 'glass' : 'bg-transparent [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]',
          visible.length === 0 && 'hidden',
        )}
      >
        {visible.map((l) => (
          <div key={l.id} className={lineColor[l.kind]}>
            {l.kind === 'chat' && (
              <span className={clsx('mr-1.5 font-semibold', teamOf(l.from) === 1 ? 'text-[#ff8b9a]' : teamOf(l.from) === 2 ? 'text-[#86c0ff]' : 'text-white/60')}>
                {l.name}:
              </span>
            )}
            <span className="break-words">{l.text}</span>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const v = input.current!.value.trim();
          if (v) send({ t: 'chat', text: v });
          input.current!.value = '';
          if (dim) input.current!.blur();
        }}
      >
        <input
          ref={input}
          className={clsx('field !py-2 text-sm transition', !focused && dim && 'opacity-40')}
          placeholder={focused ? 'Say something… (/help for commands)' : 'Press Enter to chat'}
          maxLength={MAX_CHAT}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              input.current!.blur();
            }
          }}
        />
      </form>
    </div>
  );
}
