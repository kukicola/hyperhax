// A player coming from an old address of the game: the old page redirects here with its
// identity in the URL fragment (never sent to a server). Must run before anything reads storage.
const params = new URLSearchParams(location.hash.slice(1));
const token = params.get('transfer');

if (token) {
  if (/^[0-9a-f]{32,128}$/.test(token)) {
    localStorage.setItem('hyperhax.token', token);
    localStorage.removeItem('hyperhax.lastRoom');
    const prefs = JSON.parse(localStorage.getItem('hyperhax.prefs') ?? '{}') as Record<string, unknown>;
    const name = params.get('name');
    if (name) prefs.name = name;
    prefs.avatar = params.get('avatar') ?? prefs.avatar ?? '';
    localStorage.setItem('hyperhax.prefs', JSON.stringify(prefs));
  }
  history.replaceState(null, '', location.pathname + location.search);
}

export {};
