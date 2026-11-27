import { Gamepad2, Keyboard } from 'lucide-react';
import { useStore } from '../store';

function Row({ label, keys, pad }: { label: string; keys: string[]; pad: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="text-white/70">{label}</span>
      <span className="flex flex-wrap items-center justify-end gap-1">
        {keys.map((k) => (
          <span key={k} className="kbd">
            {k}
          </span>
        ))}
        <span className="ml-2 w-16 text-right font-display text-xs font-bold text-accent/80">{pad}</span>
      </span>
    </div>
  );
}

export function ControlsList() {
  return (
    <div className="divide-y divide-white/5">
      <Row label="Move" keys={['WASD', '←↑↓→']} pad="L-stick" />
      <Row label="Kick (hold to charge)" keys={['Space', 'X', 'K']} pad="A / RT" />
      <Row label="Dash" keys={['Shift', 'Z', 'L']} pad="B / RB" />
      <Row label="Chat" keys={['Enter']} pad="" />
      <Row label="Room menu" keys={['Esc']} pad="Share/View" />
      <Row label="Pause / resume (admin)" keys={['P']} pad="Options" />
      <Row label="Zoom in / out / fit" keys={['=', '-', '0']} pad="" />
    </div>
  );
}

export function ControlsCard() {
  const gamepad = useStore((s) => s.gamepad);
  return (
    <div className="glass rounded-2xl p-6">
      <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold">
        <Keyboard size={18} className="text-accent" /> Controls
      </h2>
      <ControlsList />
      <div className="mt-4 flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2 text-xs text-white/60">
        <Gamepad2 size={16} className={gamepad ? 'text-emerald-300' : 'text-white/40'} />
        {gamepad ? <span className="truncate">{gamepad}</span> : <span>Press any button on a gamepad to connect it</span>}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-white/45">
        Tap kick for a soft touch, hold it to wind up a rocket: the ring around your player shows the charge and your kick reach. Let go to shoot: the ball is kicked if it is inside the ring, or if it reaches the ring right after you let go. Dash bursts you forward and recharges in a few seconds. Type /help in chat for commands.
      </p>
    </div>
  );
}
