export interface Prefs {
  name: string;
  avatar: string;
  volume: number;
  screenShake: boolean;
  effects: boolean;
  rumble: boolean;
  /** Pixels per world unit; 0 fits the whole stadium on screen. */
  zoom: number;
  showStats: boolean;
}

const KEY = 'hyperhax.prefs';

const defaults: Prefs = { name: '', avatar: '', volume: 0.7, screenShake: true, effects: true, rumble: true, zoom: 0, showStats: true };

export function loadPrefs(): Prefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...defaults };
  }
}

export function savePrefs(p: Prefs): void {
  localStorage.setItem(KEY, JSON.stringify(p));
}
