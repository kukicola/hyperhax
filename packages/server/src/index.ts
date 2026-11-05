import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Lobby } from './lobby';
import { ProfileStore } from './store';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const here = fileURLToPath(new URL('.', import.meta.url));
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? join(here, '../../client/dist'));
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(here, '../data'));

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.hbs': 'application/json',
};

// One-time profile import from the old server; removed again right after the move.
const IMPORT_KEY_SHA256 = '1d0b3ff0754c0bc615a58d1fbc54dfa473f4de27bdbd2a7775d9cbf2dab70a5b';

function importProfiles(req: IncomingMessage, res: ServerResponse): void {
  const key = String(req.headers['x-import-key'] ?? '');
  if (createHash('sha256').update(key).digest('hex') !== IMPORT_KEY_SHA256) {
    res.writeHead(403).end();
    return;
  }
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const added = store.importProfiles(JSON.parse(body));
    store.flush();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ added }));
  });
}

const http = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/admin/import-profiles') {
    importProfiles(req, res);
    return;
  }
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: lobby.rooms.size, players: lobby.conns.size }));
    return;
  }
  if (!existsSync(STATIC_DIR)) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('HyperHax server is running. Start the client with `npm run dev` or build it with `npm run build`.');
    return;
  }
  let file = normalize(join(STATIC_DIR, decodeURIComponent(url.pathname)));
  if (!file.startsWith(STATIC_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(STATIC_DIR, 'index.html');
  const ext = extname(file);
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': file.includes(`${join('dist', 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(res);
});

const store = new ProfileStore(join(DATA_DIR, 'profiles.json'));
const lobby = new Lobby(store);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
}
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 512 * 1024 });
wss.on('connection', (ws) => lobby.connect(ws));

// Each room steps at its own tick rate (60 or 120 Hz); this loop just checks often enough.
setInterval(() => {
  const now = performance.now();
  for (const room of lobby.rooms.values()) room.advance(now);
  lobby.flushRooms();
}, 2);

setInterval(() => lobby.pingAll(), 2000);

http.listen(PORT, HOST, () => {
  console.log(`HyperHax server listening on http://${HOST}:${PORT}`);
});
