import { applyPrefs, saveProfile } from '../client';
import { useStore } from '../store';
import { Modal, ProfileForm, Slider, Toggle } from './common';
import { ControlsList } from './Controls';

export function SettingsModal() {
  const open = useStore((s) => s.settingsOpen);
  const prefs = useStore((s) => s.prefs);
  const setPrefs = useStore((s) => s.setPrefs);
  if (!open) return null;
  const close = () => useStore.setState({ settingsOpen: false });
  const update = (p: Partial<typeof prefs>) => {
    setPrefs(p);
    applyPrefs();
  };
  return (
    <Modal title="Settings" onClose={close} wide>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-5">
          <ProfileForm
            initialName={prefs.name}
            initialAvatar={prefs.avatar}
            cta="Save profile"
            onSubmit={(n, a) => {
              saveProfile(n, a);
              useStore.getState().toast('Profile saved', 'success');
            }}
          />
          <div className="space-y-3 rounded-2xl border border-white/5 bg-black/20 p-4">
            <Slider label="Volume" value={Math.round(prefs.volume * 100)} min={0} max={100} step={1} format={(v) => `${v}%`} onChange={(v) => update({ volume: v / 100 })} />
            <Toggle label="Screen shake" checked={prefs.screenShake} onChange={(v) => update({ screenShake: v })} />
            <Toggle label="Particles & confetti" checked={prefs.effects} onChange={(v) => update({ effects: v })} />
            <Toggle label="Gamepad rumble" checked={prefs.rumble} onChange={(v) => update({ rumble: v })} />
          </div>
        </div>
        <div>
          <h3 className="mb-2 font-display text-sm font-bold tracking-widest text-white/60 uppercase">Controls</h3>
          <ControlsList />
        </div>
      </div>
    </Modal>
  );
}
