# Gate 1 on its own server

Everything needed to put Gate 1 on a machine of its own and to keep it
running, with no internet on that machine. The plan behind it is in
[`docs/upgrade/06-infrastructure-security-testing.md`](../../docs/upgrade/06-infrastructure-security-testing.md),
sections 3 and 4.

| File | What it is for |
|---|---|
| `bundle.sh` | Makes a release bundle from images that are built or pulled on a machine with internet |
| `install.sh` | The first installation. Can be run again at any time: it keeps what exists |
| `upgrade.sh` | Brings a new release: a database copy first, then the new version; goes back if that fails |
| `rollback.sh` | Returns to a version that ran on this server before |
| `backup.sh` | One copy of the database and of the settings |
| `rehearse-uploads.sh` | Tries the whole chain by the agent's own sequence of calls: a card seen and named, its copy begun, each file reported copied and named, the clips brought in, previews made, watched back; then every role's journey by the calls the dashboard's pages make: oversight, a nudge, QA's report and its resolution, the backup board and a disk, the sign-off and the closing of the meeting |
| `bundle-installers.sh` | Makes the bundle of the agent's installers from a folder that holds those of one version, as CI keeps them, with the list the welcome page reads. Run it on a machine with the repository and Node.js, like `bundle.sh` |
| `publish-installers.sh` | Puts an unpacked bundle of the installers on this server, after checking every file against the bundle's list |
| `docker-compose.yml`, `Caddyfile` | The stack: one Gate 1 image as five services, PostgreSQL, Redis, the reverse proxy |
| `.env.example` | The settings, before `install.sh` fills them in |
| `www/index.html` | The welcome page: the server's name and state, its address and fingerprint with a Copy button, the way to the dashboard and the asking for an account, the app for the three systems, the steps to trust the server on each kind of device, and the manuals |
| `www/gate1.css`, `www/gate1.js` | The welcome page's look (the dashboard's own tokens, in plain CSS) and its script, as files: the policy Caddy sends for these pages allows no script inline |
| `www/installers/index.html` | The page people get the app from, with the steps for opening an unsigned app on each system. It reads `installers/manifest.json` beside the installers |
| `build-manuals.mjs` | Makes the manuals (`docs/TRAINING_MANUAL_*.md`, `docs/DEPLOYMENT_GUIDE.md`) into pages of the welcome page, `www/manuals/*.html` and `www/manuals/index.json`, when `bundle.sh` runs and Node.js is on the machine |
| `lib.sh` | What the scripts share |

## Before you start

The server needs Linux, Docker Engine with its compose plugin, and `openssl`.
Four processors and 8 GB of memory are the minimum; 16 GB is the
recommendation for a meeting. The masters need room: one meeting day can be a
few terabytes.

Only ports 80 and 443 are opened, and only by the reverse proxy — or two
others, `GATE1_HTTP_PORT` and `GATE1_HTTPS_PORT`, where the NAS's own system
keeps those: a Synology's DSM does, and there the server is reached at
`https://<name>:8443`.

On a Synology, Docker comes from **Container Manager** (Package Center) and the
shell from **Control Panel → Terminal & SNMP → Enable SSH service**; neither is
there as it comes. `install.sh` knows it is on a Synology and gives a fresh
settings file the ports 8080 and 8443. The steps in DSM, and what else is
different there, are in [`docs/DEPLOYMENT_GUIDE.md`](../../docs/DEPLOYMENT_GUIDE.md),
section 3, *On a Synology NAS*.

## 1. Make the release bundle

On any machine with internet and Docker, from the repository root:

```bash
docker build --file backend/Dockerfile --tag gate1-app:<version> .
docker pull caddy:2-alpine
docker pull postgres:15-alpine
docker pull redis:7-alpine
deploy/nas/bundle.sh <version>            # → gate1-release-<version>.tar.gz
```

`<version>` is usually the commit the image was built from. The bundle holds
the four images, the stack's files, the scripts, the welcome page with its
stylesheet, its script and the manuals, `VERSION` and `SHA256SUMS`; the sums
cover every file of the bundle. Node.js is needed for the manuals: without it
the bundle has none, and the welcome page leaves out its Manuals part.

## 2. Install, the first time

Copy the bundle to the server, then:

```bash
tar xzf gate1-release-<version>.tar.gz
cd <the folder where it was unpacked>
sha256sum -c SHA256SUMS                    # everything arrived whole
sudo ./install.sh
```

Without questions, for a test or a scripted installation, the settings are
named on the command line (sudo does not carry every environment):

```bash
sudo env GATE1_SITE=gate1.local GATE1_ADDRESS=192.168.1.50 \
  GATE1_ADMIN_NAME="Name" GATE1_ADMIN_EMAIL=who@example.org ./install.sh
```

Leave `GATE1_ADMIN_PASSWORD` out unless the machine is thrown away
afterwards: what is typed on a command line stays in the shell's history.
Without it the installer makes one up and prints it once.
```

In order, `install.sh`:

1. Loads the bundle's images (`images.tar`) into Docker when the server has
   none of them, and stops if any is still missing.
2. Writes `.env` from the template, with a secret for each of `APP_KEY`,
   `JWT_SECRET`, `POSTGRES_PASSWORD` and `REDIS_PASSWORD`. An existing `.env`
   is kept. On a Synology a fresh `.env` is given `GATE1_HTTP_PORT=8080` and
   `GATE1_HTTPS_PORT=8443`; one that names 80 or 443 there is refused, for
   DSM keeps them. There `GATE1_MEDIA_CPUS` is set to 0 (no cap on the preview
   workers), for its kernel has no CPU quota and Docker refuses one; they run
   at a lower priority instead.
3. Checks the server: the processors, the memory, how fast it hashes.
   Fewer than 480 MB per second of hashing is a warning, not a stop.
4. Checks that the volume of every folder in `.env` is on the server (a path
   under `/volumeNVMe` on a NAS without one would be made on the system disk),
   then makes the folders and gives each to the service that writes in it.
5. Makes **Gate 1 CA**, the certificate authority (10 years), and the server
   certificate it signs (2 years) for the site's name, `gate1.local`,
   `localhost`, the server's address and `127.0.0.1`.
6. Prints two fingerprints and puts the welcome page, the authority's
   certificate and the fingerprint where the server hands them out.
7. Starts the stack, waits until it is healthy, runs the migrations and the
   role seeder, and caches the configuration and the routes.
8. Creates the first administrator. Without `GATE1_ADMIN_PASSWORD` it makes up
   a password and prints it **once**.

Write the two fingerprints down before the window closes:

```
Authority's certificate: 60:42:79:33:…:2F      (what a device shows on installation)
Authority's public key:   sha256/SpoBwa3Ne89Z…  (what the app for computers asks people to compare)
```

## 3. Have people trust the server

The server issues its own certificates, so the first visit shows a warning.
That is by design: nothing and nobody outside the network is involved.

- Open `https://<the server>/`. The welcome page offers **Save the Gate 1
  certificate** and shows the fingerprint, with short steps for Windows,
  macOS, iPhone and iPad, and Android.
- Install that certificate once on each device. The warning goes away.
- The app for computers shows a fingerprint the first time it starts. It must
  be the one on the welcome page; if it is not, stop and tell the coordinator.

The certificate authority is made once. Renewing the server certificate does
not change it, so devices keep trusting the server.

## 4. Bring a new release

```bash
tar xzf gate1-release-<version>.tar.gz -C /tmp/gate1-next
cd <the folder where Gate 1 is installed>
sudo ./upgrade.sh /tmp/gate1-next
```

`upgrade.sh` loads the images, saves a copy of the database and of the
settings, starts the new version, runs the migrations and caches again. If the
new version does not answer, or its migrations fail, the previous version is
started again and, where the migrations had begun, the database copy is put
back. The previous image stays on the server.

## 5. Go back

```bash
sudo ./rollback.sh <version>                             # the previous program, the database as it is now
sudo ./rollback.sh <version> --restore-dump <a copy>     # and the database from that copy
```

Putting a copy back replaces everything recorded since it was taken, so it is
never done without being asked for. A copy of the database as it was just
before is made first.

## 6. A copy of the database

```bash
sudo ./backup.sh
```

One `pg_dump` copy and a copy of `.env`, in `GATE1_DB_BACKUP_PATH`, named with
the time, readable by root only. The newest thirty are kept. The copies of the
masters, the replicas on USB drives and the snapshots are the backup workflow
of Phase 6; a RAID is not a backup.

## Where everything lives

| What | Where (`GATE1_*_PATH` in `.env`) | Owner and mode |
|---|---|---|
| Settings, secrets, the stack's files | the folder of `install.sh` (`.env` is `600`) | root |
| The masters, the landing folder, the previews, the thumbnails | `masters`, `landing`, `proxies`, `thumbs` | `www-data` of the image, `775` |
| PostgreSQL, Redis | `postgres`, `redis` | the image's own user, `700` |
| The authority and the server certificate | `tls` (`ca.key` and `server.key` are `600`) | root, `700` |
| Database copies | `db-backups` | root, `700` |
| The welcome page | `www` | root, `755`; the files `644` |
| The manuals | `www/manuals` | root, `755`; the files `644` |
| The installers of the app and their list | `www/installers` | root, `755`; the files `644` |

To look at the stack:

```bash
docker compose ps
docker compose logs --tail 100 app
docker compose exec -T app php artisan migrate:status
```

## The server certificate

The server certificate lives two years. `upgrade.sh` makes a new one when
fewer than 90 days remain, and so does `install.sh` when it is run again; the
reverse proxy is restarted to read it. A server that runs two years without
either needs one before the certificate ends.

The authority stays. If the authority itself ever has to be replaced, every
device must trust the new one: that is a security event, not maintenance.

## 7. Try the whole chain once before a meeting

```bash
sudo ./rehearse-uploads.sh                    # a hundred clips
sudo ./rehearse-uploads.sh --count 20         # a shorter try
```

This plays one editor's computer against the server: clips are made with
ffmpeg (the host's, or the server image's where the host has none; thirteen
seconds each, so that each goes in two pieces), registered
for an editor and a QA of the rehearsal, uploaded two at a time over HTTPS as
the agent does it, made into previews by the stack's own workers, and watched
back. What comes back of the footage is checked against what was sent, the
previews and the thumbnails are asked for, and the records are checked to name
the person who asked rather than the proxy. It ends with what was measured:
how fast the clips came in, and how long the previews took. The work folder of
the rehearsal is made on the volume of the landing folder, never in the
system's temporary folder, and is gone when it ends.

What the rehearsal leaves behind has a name: an event `REHEARSAL-<time>`,
completed when the rehearsal is over, the accounts
`rehearsal-<time>@gate1.local` and `rehearsal-qa-<time>@gate1.local`, their
clips and files. Nothing else is touched. A meeting that is not a rehearsal's,
active, stops the rehearsal before anything is made; a rehearsal that failed
and left its own active, the next one completes.

The clips are registered over the API, on the routes the agent itself uses
(`/api/agent/enrol`, `/api/agent/clips/…`): nothing is written into the
database from here.

## What is proven, and what is not

CI (`.github/workflows/ci.yml`, job `install`) does the whole of this on every
push, on a generic Linux machine: the bundle is made and checked, installed
from scratch behind the reverse proxy with the certificate authority, the
first administrator signs in over HTTPS, the records are verified, a copy is
made, an upgrade and a rollback with the copy put back are run, the installer
is run a second time, and one editor brings twenty clips in end to end. With
**Run workflow** and `clips = 100`, the plan's hundred. Then the installer and
the rehearsal are tried as on a Synology, with a file standing in for DSM's
own: 80 and 443 refused with the reason, a fresh settings file given 8080 and
8443, the server answering on 8443, the rehearsal through the image's `jq`
and `ffmpeg`, a path under a volume that is not there refused. The bundle
that was installed from and rehearsed is kept with the run for two weeks
(`gate1-release-ci-<run number>`), made for a 64-bit x86 server: it is
carried to the NAS as it is.

The real NAS has shown most of it since (31 December 2026, a DS723+ with
Container Manager): installed from a bundle, upgraded from one, the
administrator's sign-in, the audit chain, and the rehearsal with twenty clips
and every role's journey. What no run has shown yet: a rollback on the real
server, the hundred clips there, a restore drill on spare hardware (AT-17),
and a meeting's load. Those remain of the cutover rehearsal (work package
1.7); the guide's section 11 says it row by row.

## The installers of the app

The welcome page's **Get the app for your computer** leads to `/installers/`, a page
in this bundle (`www/installers/index.html`) that names what is on the server and explains,
for each system, how to open an app that is not signed. The installers themselves are not
in the bundle: they have a bundle of their own, made from a run of CI and brought to the
server by hand.

1. **A run of CI that passed.** CI builds the installers of the three systems on every push
   and keeps them fourteen days as artefacts of the run (`agent-installers-Windows`,
   `-macOS`, `-Linux`).
2. **The bundle.** In GitHub: **Actions** → **Agent release** → **Run workflow**, with the
   number of that run. The workflow takes the installers of that run and nothing else (a run
   that is not CI's, or did not pass, is refused), writes the list the page reads, and keeps
   `gate1-agent-installers-<version>` for ninety days. It publishes nothing and writes to no
   server. GitHub lists a workflow under **Actions** only once its file is on the default
   branch: until this branch is merged, download the run's three artefacts
   (`agent-installers-Windows`, `-macOS`, `-Linux`) into one folder and run
   `deploy/nas/bundle-installers.sh <folder> --version <version>` there; the bundle is the same.
3. **On the server.** Carry the bundle there, unpack it, and run `publish-installers.sh` from
   the folder of the stack (where `install.sh` is) with the unpacked folder:

   ```bash
   mkdir -p /tmp/gate1-agent && tar xzf gate1-agent-installers-<version>.tar.gz -C /tmp/gate1-agent
   sudo ./publish-installers.sh /tmp/gate1-agent
   ```

   Every file is checked against the bundle's `SHA256SUMS` before anything is touched, and
   the copies again once they are made. Each then takes the place of the file of its name, the
   list last, which is what the page goes by; what is no longer listed (the installers of the
   version before) is removed. The folder itself stays, with the page in it. A bundle that does
   not check out leaves the server as it was, and says what is wrong with it.

They go in `GATE1_WWW_PATH/installers/`, beside the page, with a small list the page reads:

```
www/installers/
  manifest.json
  Gate 1 Agent-Setup-2.0.0-x64.exe
  Gate 1 Agent-2.0.0-arm64.dmg
  Gate 1 Agent-2.0.0-x64.dmg
  Gate 1 Agent-2.0.0-arm64.zip
  Gate 1 Agent-2.0.0-x64.zip
  Gate 1 Agent-2.0.0-x86_64.AppImage
```

`manifest.json` is

```json
{
  "version": "2.0.0",
  "builtAtIso": "2026-12-27T20:00:00Z",
  "files": [
    { "file": "Gate 1 Agent-Setup-2.0.0-x64.exe", "system": "win",   "arch": "x64",     "size": 98063000, "sha256": "…" },
    { "file": "Gate 1 Agent-2.0.0-arm64.dmg",     "system": "mac",   "arch": "arm64",   "size": 101000000, "sha256": "…" }
  ]
}
```

`system` is `win`, `mac` or `linux`; `size` is in bytes; `sha256` is the hash of the file, so
that a copy can be checked. Without the list the page says that nothing is on the server yet,
and still shows the steps. The bundle writes the list from the files themselves
(`desktop-agent/scripts/release-manifest.mjs`), and CI checks on every push that what the page
hands out is the file the list names.

Until certificates are bought (an owner decision), the installers are unsigned, and the
page's steps are part of installing the app.

Installers built by hand on the three systems (`npm run dist:win`, `dist:mac`, `dist:linux`,
each on its own system) go in one folder; `deploy/nas/bundle-installers.sh <folder>` makes
the same bundle from them, with the list. To put installers on the server without a bundle,
copy them and the list into the folder as above, as `root`, and make them readable:

```bash
sudo cp 'Gate 1 Agent-'*.exe 'Gate 1 Agent-'*.dmg 'Gate 1 Agent-'*.zip 'Gate 1 Agent-'*.AppImage manifest.json "$GATE1_WWW_PATH/installers/"
sudo chmod 755 "$GATE1_WWW_PATH/installers" && sudo chmod 644 "$GATE1_WWW_PATH"/installers/*
```
