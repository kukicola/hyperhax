export interface Prefs {
  name: string;
  avatar: string;
  volume: number;
  screenShake: boolean;
  effects: boolean;
  rumble: boolean;
}

const KEY = 'hyperhax.prefs';

const defaults: Prefs = { name: '', avatar: '', volume: 0.7, screenShake: true, effects: true, rumble: true };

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
