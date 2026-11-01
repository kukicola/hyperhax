import clsx from 'clsx';
import { Settings } from 'lucide-react';
import { useStore } from '../store';
import { Lobby } from './Lobby';
import { RoomScreen } from './RoomScreen';
import { SettingsModal } from './SettingsModal';
import { Welcome } from './Welcome';

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed top-4 right-4 z-[70] flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={clsx(
            'glass animate-[toast-in_0.3s_ease-out] rounded-xl px-4 py-3 text-sm',
            t.tone === 'error' && 'border-red-400/40 text-red-100',
            t.tone === 'success' && 'border-emerald-400/40 text-emerald-100',
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

function ConnectionBadge() {
  const status = useStore((s) => s.status);
  if (status === 'open') return null;
  return (
    <div className="fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-amber-400/15 px-4 py-2 text-xs font-semibold text-amber-200 ring-1 ring-amber-300/30 backdrop-blur">
      {status === 'connecting' ? 'Connecting to server…' : 'Disconnected — retrying…'}
    </div>
  );
}

export function App() {
  const name = useStore((s) => s.prefs.name);
  const inRoom = useStore((s) => s.room !== null);
  return (
    <>
      <div className="app-bg" />
      {!name ? <Welcome /> : inRoom ? <RoomScreen /> : <Lobby />}
      {inRoom && (
        <button className="btn btn-ghost glass fixed right-3 bottom-3 z-20 !p-2.5" onClick={() => useStore.setState({ settingsOpen: true })} title="Settings">
          <Settings size={18} />
        </button>
      )}
      <SettingsModal />
      <Toasts />
      <ConnectionBadge />
    </>
  );
}
