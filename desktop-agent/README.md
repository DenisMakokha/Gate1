# Gate 1 Agent

The desktop agent of Gate 1 for Windows, macOS and Linux: a camera card put into the computer is
copied, checked as it goes, named for the server, and given back to the camera once every clip
is safe. The design is in `docs/upgrade/04-editor-agent.md`; the window's look in `08`.

## Run it while it is built

```bash
npm install
npm run dev            # the window's development server, and the app on it
npm run dev:renderer   # the window alone, in a browser, on a stand-in for the app
```

With `dev:renderer`, `http://localhost:5173/?preview` opens the first run (`?preview&step=3`) or
Today in any of its states (`?preview&today=copying`, `paused-out`, `done`, `cleared`, …).

## Test, check, build

```bash
npm test               # the main process's tests, and the window's
npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p renderer/tsconfig.json
npm run build          # dist/: the main process, the preload and the window
npm run dist:win       # the installer, on its own system (dist:mac, dist:linux)
```

CI builds the installers of the three systems on every push (`docs/upgrade/04-editor-agent.md`,
section 13). Nothing in the agent is native: no module is compiled where it is built.

## Release

A release is a run of CI that passed. In GitHub: **Actions** → **Agent release** → **Run
workflow**, with the run's number; the workflow bundles that run's installers with the list the
server's welcome page reads (`scripts/release-manifest.mjs` writes it; its tests are in
`scripts/release-manifest.test.mjs`) and keeps the bundle for ninety days. It publishes nothing.
The bundle is put on the server by hand: `deploy/nas/README.md`, "The installers of the app".

## Where things are

- `src/main.ts`: the app. Its windows, the tray, the mascot, and how the modules are wired at start.
- `src/preload.ts`: what the window may ask of the app, and what the app may tell it unprompted.
- `src/core/`: the work. `device` (the first run, joining the server, the folder, start at login,
  the heartbeat every thirty seconds), `drives`, `cards`, `ingest` (the copy in its thread, its
  reports, the clip registry, clearing), `config` (the server's address, the certificate, what the
  server tells this device), `issues`, connectivity, the queue, the audit log.
- `renderer/src/`: the window. `onboarding`, `today`, `pages`, `shell`, and every word it says in
  `messages/en.ts`. It is built on the dashboard's kit (`web-dashboard/src/ui`), and has one
  stylesheet, `kit.css`: the reset and the page's base as the dashboard has them.

A fresh install has no server: the first run asks for the address, and nothing is sent anywhere
until one is chosen. The sign-in is kept with the operating system's own safe storage.
