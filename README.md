# HyperHax

A modern take on HaxBall: the same disc physics and movement, plus **charged shots**, a **dash**, gamepad support and a lot more juice.
Server and client are both TypeScript.

## Quick start

```bash
npm install
npm run dev        # server on :8787 + Vite client on http://localhost:5173
```

Production (one port, the server also serves the built client):

```bash
npm run build
PORT=8787 npm start   # open http://<host>:8787
```

Other scripts: `npm test` (vitest), `npm run typecheck`.

## Deploying with Dokku

The `Dockerfile` builds everything; `app.json` holds the health check. Profiles need persistent storage, owned by
uid 1000 (the container's user). One-time setup, replacing `<server>` and `<domain>`:

```bash
ssh dokku@<server> apps:create hyperhax
ssh root@<server> 'mkdir -p /var/lib/dokku/data/storage/hyperhax && chown 1000:1000 /var/lib/dokku/data/storage/hyperhax'
ssh dokku@<server> storage:mount hyperhax /var/lib/dokku/data/storage/hyperhax:/app/data
ssh dokku@<server> domains:set hyperhax <domain>
ssh dokku@<server> git:set hyperhax deploy-branch main
git remote add dokku dokku@<server>:hyperhax
```

Google sign-in needs an OAuth client: in the Google Cloud console, create an OAuth client ID of type
*Web application*, add `https://<domain>` (and `http://localhost:5173` for development) under *Authorized
JavaScript origins*, then:

```bash
ssh dokku@<server> config:set hyperhax GOOGLE_CLIENT_ID=<id>.apps.googleusercontent.com
```

No client secret is needed. Without `GOOGLE_CLIENT_ID` the sign-in button is hidden and everyone plays as a guest.

If the server is IPv6-only, its containers need IPv6 too, or the build can't install packages and Google sign-in
can't fetch Google's keys. As root, put `{ "ipv6": true, "fixed-cidr-v6": "fd00:d0c::/64", "ip6tables": true }` in
`/etc/docker/daemon.json` and restart Docker, then build on the host network:

```bash
ssh dokku@<server> docker-options:add hyperhax build "--network=host"
```

For HTTPS, install the [dokku-letsencrypt](https://github.com/dokku/dokku-letsencrypt) plugin and run
`letsencrypt:enable hyperhax` and `letsencrypt:cron-job --add`. Behind Cloudflare in Full (strict) mode the first
certificate can't be issued through the proxy (Cloudflare forwards the challenge to port 443, where there is no
certificate yet): switch the DNS record to "DNS only" for that one run, or load an existing certificate with
`certs:add` first. Renewals then work through the proxy.

Deploy by hand from a machine with Docker that can reach the server (over IPv6 if the server has no IPv4):
`scripts/deploy.sh`. It builds the image locally and streams it to Dokku with `git:load-image`, so a small
server only has to start it (`DOKKU_SSH` sets the SSH host alias, default `hyperhax-dokku`; `PLATFORM` the
server's architecture, default `linux/amd64`). `git push dokku main` also works, but builds on the server. Players are put back in their room automatically after a deploy, but a running
match is lost. Use HTTPS on the domain if you can; the client connects with `wss://` when the page is on HTTPS.

## Gameplay

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Move | WASD / arrows | Left stick (snapped to 8 directions) / D-pad |
| Kick, hold to charge | Space / X / K | A / X / RT |
| Dash | Shift / Z / L | B / LB / RB / LT |
| Chat | Enter | |
| Room menu | Esc | Share / View (or Options when not the admin) |
| Pause / resume (admin) | P | Options / Start |

- **Charged kick**: the kick happens when you *release* the button. A tap is a soft touch (50% of the map's
  `kickStrength`), holding for ~0.7s winds up to 140%. While you hold kick you move with the map's
  `kickingAcceleration`/`kickingDamping`, like holding kick in the original. If the ball isn't in reach when you
  release, the shot still fires if it arrives within a short grace window.
- **Dash**: adds a burst of speed in the direction you're holding (or the direction you're already moving), with a 3s cooldown.
- **Match format**: *Best of 3* (default) or *Single game*. In a best of 3, games 1 and 2 go to 10 goals or
  10 minutes and the decider to 5 goals or 5 minutes (the admin can change both), and the teams switch colors
  (and so sides) after every game. The series counts as one match for ratings and career stats; a 2-0 sweep
  moves ratings 1.5x as much as a 2-1 win. Stopping a series before it's decided rates nothing.
- **Clock sounds**: a warning with 30 seconds left, a beep for each of the last 10, and a whistle when a tied
  game goes to golden goal.
- The room admin can tune all of this (charge time, tap/full power, grace window, dash cooldown and strength) under
  *Gameplay tuning*, plus score/time limits, stadium, team lock and random teams. Admins drag players between teams.
- Stadiums: **Futsal x3** (default) and **Futsal x2**, a smaller 2v2 version of it, are built in; admins can load any HaxBall `.hbs` file. Every stadium is drawn with the HyperHax court style (lit court, glowing lines, team-tinted halves and nets) while the geometry stays exactly as defined.

## Profiles, stats and rejoin

- Players **sign in with Google** to keep one profile on all their devices. The first sign-in keeps the
  profile that browser already had, so existing players keep their rating and stats. Signing in on another
  device switches it to that profile, and a guest profile that device had is merged in (career totals added
  up, keeping the rating of whichever profile played more games). Signing out ends only that device's session.
- Without signing in you play as a guest: the profile lives in one browser (a secret session token in local
  storage). Signed-in browsers use the same token as their session, linked to the account on the server.
- A profile has a rating (Elo on team averages, K = 32, starting at 1000; x1.5 for a best-of-3 won 2-0) and career totals.
  To clear the ranking, raise `SEASON` in `packages/server/src/store.ts` and deploy: every profile goes back
  to 1000 with empty stats, keeping names, avatars and Google sign-ins. The lobby shows a leaderboard, and
  admins can **Balance teams** by rating.
- Every finished match shows a summary: goals, assists, shots on target, saves, possession, fastest shot,
  MVP and rating changes. Only matches with players on both teams are rated.
- After a disconnect or page reload, the client rejoins its room and team automatically (for 2 minutes). If
  the server restarted, the room is recreated with the same name and the first player back becomes admin.
  If the same profile is already in the room (an old connection, another tab, or another device signed in
  to the same account), the newcomer takes over its seat, so nobody plays twice in one room. Connections that
  stop answering pings are dropped after 10 seconds.
- Profiles are stored in `packages/server/data/profiles.json` (override with `DATA_DIR`).

## Architecture

```
packages/shared   physics, .hbs parser, deterministic game simulation, protocol (msgpack)
packages/server   Node + ws: lobby, rooms, authoritative 60 Hz simulation
packages/client   Vite + React + Tailwind UI, PixiJS renderer, GSAP, canvas-confetti, ZzFX sound
```

- **Tick rate**: the game runs at 120 Hz. Stadium physics and settings stay in the original 60 Hz units and are
  converted per step (`shared/src/tickrate.ts`), so it plays at the original speed (within ~1%) with input applied
  twice as often.
- **Physics** (`shared/src/physics.ts`) follows the original game's collision order and formulas. It is checked to be
  bit-identical to an independent HaxBall reimplementation over 20k steps on the Futsal map when given the
  original per-step constants.
- **Netcode**: the server is authoritative and sends a full snapshot every tick. The client predicts its own player
  by replaying unacknowledged inputs on top of the newest snapshot (other players are extrapolated with their last
  input, like the original). Corrections are smoothed out visually, and the client nudges its tick rate so the server's
  input queue stays short but never runs empty.
