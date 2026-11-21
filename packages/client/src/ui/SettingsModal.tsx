import { applyPrefs, saveProfile, signOut, ZOOM_LEVELS, zoomLabel } from '../client';
import { useStore } from '../store';
import { Modal, ProfileForm, Slider, Toggle } from './common';
import { ControlsList } from './Controls';
import { GamepadTester } from './GamepadTester';
import { GoogleButton } from './GoogleButton';

function Account() {
  const google = useStore((s) => s.googleClientId !== null);
  const account = useStore((s) => s.account);
  if (account) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-white/5 bg-black/20 p-4">
        <div className="min-w-0 flex-1 text-sm">
          <div className="text-white/50">Signed in with Google</div>
          <div className="truncate font-semibold">{account}</div>
        </div>
        <button
          className="btn btn-ghost !py-2 text-sm"
          onClick={() => {
            if (confirm('Sign out on this device? Your profile stays with your Google account.')) signOut();
          }}
        >
          Sign out
        </button>
      </div>
    );
  }
  if (!google) return null;
  return (
    <div className="space-y-3 rounded-2xl border border-white/5 bg-black/20 p-4">
      <p className="text-sm text-white/60">
        Playing as a guest: this profile lives only in this browser. Sign in to take your rating and stats to your other devices.
      </p>
      <GoogleButton />
    </div>
  );
}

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
          <Account />
          <ProfileForm
            key={`${prefs.name}|${prefs.avatar}`}
            initialName={prefs.name}
            initialAvatar={prefs.avatar}
            cta="Save profile"
            onSubmit={(n, a) => {
              saveProfile(n, a);
              useStore.getState().toast('Profile saved', 'success');
            }}
          />
          <div className="space-y-3 rounded-2xl border border-white/5 bg-black/20 p-4">
            <label className="block text-sm">
              <div className="mb-1 flex justify-between">
                <span className="text-white/70">Map zoom</span>
                <span className="text-xs text-white/40">keys = / - / 0</span>
              </div>
              <select className="field !py-2" value={prefs.zoom} onChange={(e) => update({ zoom: Number(e.target.value) })}>
                {ZOOM_LEVELS.map((z) => (
                  <option key={z} value={z}>
                    {z === 0 ? 'Fit whole pitch' : `${zoomLabel(z)} · camera follows the ball`}
                  </option>
                ))}
              </select>
            </label>
            <Slider label="Volume" value={Math.round(prefs.volume * 100)} min={0} max={100} step={1} format={(v) => `${v}%`} onChange={(v) => update({ volume: v / 100 })} />
            <Toggle label="Screen shake" checked={prefs.screenShake} onChange={(v) => update({ screenShake: v })} />
            <Toggle label="Particles & confetti" checked={prefs.effects} onChange={(v) => update({ effects: v })} />
            <Toggle label="Gamepad rumble" checked={prefs.rumble} onChange={(v) => update({ rumble: v })} />
            <Toggle label="Show FPS and ping" checked={prefs.showStats} onChange={(v) => update({ showStats: v })} />
          </div>
        </div>
        <div>
          <h3 className="mb-2 font-display text-sm font-bold tracking-widest text-white/60 uppercase">Controls</h3>
          <ControlsList />
          <h3 className="mt-5 mb-2 font-display text-sm font-bold tracking-widest text-white/60 uppercase">Gamepad test</h3>
          <GamepadTester />
        </div>
      </div>
    </Modal>
  );
}
