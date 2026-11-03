import { PAUSED } from '@hyperhax/shared';
import { useEffect } from 'react';
import { useStore } from '../store';
import { Banner } from './Banner';
import { Chat } from './Chat';
import { GameView } from './GameView';
import { MatchSummary } from './MatchSummary';
import { Meters } from './Meters';
import { RoomPanel } from './RoomPanel';
import { Scoreboard } from './Scoreboard';
import { Stats, Toolbar } from './Toolbar';

function PauseOverlay() {
  const hud = useStore((s) => s.hud);
  const playing = useStore((s) => s.room?.playing);
  if (!playing || hud.pauseCountdown <= 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
      <div className="banner-title text-7xl text-white/90 [text-shadow:0_0_30px_rgb(155_231_255/0.6)]">
        {hud.pauseCountdown === PAUSED ? 'PAUSED' : Math.ceil(hud.pauseCountdown / 40)}
      </div>
    </div>
  );
}

export function RoomScreen() {
  const panelOpen = useStore((s) => s.panelOpen);
  const playing = useStore((s) => s.room?.playing ?? false);
  const showPanel = panelOpen || !playing;

  useEffect(() => {
    document.body.classList.add('in-game');
    return () => document.body.classList.remove('in-game');
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.activeElement instanceof HTMLInputElement) return;
      const s = useStore.getState();
      if (s.room?.playing && !s.settingsOpen) useStore.setState({ panelOpen: !s.panelOpen });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="absolute inset-0">
      <GameView />
      <Scoreboard />
      <Banner />
      <PauseOverlay />
      <Meters />
      <Stats />
      <Toolbar showMenu={playing && !showPanel} />
      {showPanel && <RoomPanel />}
      <MatchSummary />
      <Chat dim={playing && !showPanel} />
    </div>
  );
}
