import { saveProfile } from '../client';
import { useStore } from '../store';
import { Logo, ProfileForm } from './common';
import { ControlsCard } from './Controls';

export function Welcome() {
  const prefs = useStore((s) => s.prefs);
  return (
    <div className="relative flex h-full flex-col items-center justify-center gap-10 p-6">
      <div className="text-center">
        <Logo />
        <p className="mt-3 font-display text-sm tracking-[0.35em] text-white/50 uppercase">Classic physics · Charged shots · Dash</p>
      </div>
      <div className="grid w-full max-w-3xl gap-5 md:grid-cols-[1.1fr_1fr]">
        <div className="glass rounded-2xl p-6">
          <h2 className="mb-4 font-display text-lg font-bold">Who's playing?</h2>
          <ProfileForm initialName={prefs.name} initialAvatar={prefs.avatar} cta="Enter the lobby" onSubmit={saveProfile} />
        </div>
        <ControlsCard />
      </div>
    </div>
  );
}
