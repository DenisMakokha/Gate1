# Working on Gate 1

For the people who change the system: what runs the tests, what every change
must keep true, and how a change reaches the server.

For using the system, see the training manuals in this folder.

## The parts

| Part | Where | Made of |
|---|---|---|
| Server (the API) | `backend/` | Laravel 10, PHP 8.3, PostgreSQL 15, Redis |
| Server image | `backend/Dockerfile` | Built from the repository root: the dashboard, PHP, nginx, supervisor and ffmpeg |
| The server's own machine (the NAS) | `deploy/nas/` | The stack and its reverse proxy (Caddy) |
| Desktop agent | `desktop-agent/` | Electron, TypeScript |
| Dashboard | `web-dashboard/` | React, Vite |

## Running the tests

Everything below is what CI runs, so a green run on your machine means a green
run there.

### Server

Needs Docker. The first run builds an image and starts a PostgreSQL and a
Redis that exist only for the tests.

```bash
docker compose -f docker-compose.test.yml run --rm app php artisan test
```

One file:

```bash
docker compose -f docker-compose.test.yml run --rm app php artisan test tests/Feature/Auth
```

The tests stop unless the database is called `gate1_test`, the cache lives in
memory, queued work runs at once and no mail can leave. They cannot touch a
real database by mistake.

### Desktop agent

```bash
cd desktop-agent
npm ci
npm ci --prefix renderer
npm ci --prefix ../web-dashboard           # the kit the window is built on
npm test                                  # the main process's tests and the window's
npx tsc --noEmit -p tsconfig.json         # types, the main process
npx tsc --noEmit -p renderer/tsconfig.json  # types, the window
npm run build:renderer                    # the window's bundle
```

The window is built on the dashboard's kit (`web-dashboard/src/ui`), read as it
is: its components say what they take in JSDoc, and CI type-checks the window
with the kit's dependencies installed.

The first run can be seen in a browser while it is built. `npm run dev:renderer`,
then `http://localhost:5173/?preview&step=2&folder=full&join=pending`: a stand-in
for the main process answers (`renderer/src/dev/previewBridge.ts`), with `step`
1 to 5, `machine=windows`, `server=public|unreachable|strange`,
`folder=ok|hdd|missing|share|full` and `join=approved|pending|revoked|other|refused`.
Nothing of it is in what is built.

### Dashboard

```bash
cd web-dashboard
npm ci
npm test
npx vite build --outDir /tmp/gate1-dashboard --emptyOutDir
```

For a look at a page while signed in, point the development server at a
Gate 1 that is running: `GATE1_DEV_API=https://localhost npm run dev` sends
`/api` there (the rehearsal stack on this machine, for example).

After a change to `tailwind.config.js`, start the development server again:
it went on serving the colours it had loaded, and a page looked unchanged
while the build was already right.

Build somewhere other than the default folder. `web-dashboard/dist` is kept in
the repository, so a build there changes tracked files, and the server does not
use it anyway: the image builds the dashboard fresh.

The dashboard lives at `/dashboard/` on the server. Its links and its routes
follow that path (`npm run build -- --base=/dashboard/`, and the router reads
the same base), so a build meant for the server uses the flag.

The dashboard's look comes from `design/tokens.json`, one level above it. A
build that has the dashboard without the rest of the repository (the image)
gets the `design/` folder inside it instead, and the Tailwind configuration
reads whichever of the two is there; a test builds a copy laid out that way.

### The server image

Needs internet, for the base images and the packages. CI builds it on every
push and starts it once to see that the dashboard answers.

```bash
docker build --file backend/Dockerfile --tag gate1-app:dev .
```

### On its own server

[`deploy/nas/`](../deploy/nas/README.md) holds what puts Gate 1 on a machine
of its own, with no internet there: `bundle.sh` makes a release from built
images; `install.sh` installs it (the settings and their secrets, the folders,
Gate 1's own certificate authority, the migrations, the first administrator);
`upgrade.sh`, `rollback.sh` and `backup.sh` keep it running. The welcome page
in `deploy/nas/www/` (its stylesheet `gate1.css`, its script `gate1.js`, and
`build-manuals.mjs`, which makes the manuals of `docs/` into its pages when
`bundle.sh` runs) tells people how to trust the server, and
`rehearse-uploads.sh` plays one editor's computer against the server: clips
in, previews made, watched back.

The installers of the agent have a bundle of their own: `bundle-installers.sh`
makes it from the installers of one version, and `publish-installers.sh` puts
it on the server, where the welcome page's installers page lists it.

Much of it can be tried on a developer's machine without root, by starting
`deploy/nas/docker-compose.yml` with paths under a folder of your own and the
functions of `lib.sh` called by hand. The parts that need root (owners of the
folders, ports 80 and 443) are exercised by CI.

## What CI runs

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs on every push
and on every pull request: the server on PHP 8.3 with PostgreSQL 15 and Redis
7, the agent on Node 20, the dashboard on Node 22, the server image, which is
built, scanned for known vulnerabilities in its packages (Trivy), looked into
and started once, and the installation: the bundle is made
and checked, installed from scratch behind the reverse proxy with the
certificate authority, the first administrator signs in over HTTPS, the audit
records are verified, a copy is made, an upgrade and a rollback with the copy
put back are run, stand-ins for the agent's installers are published to the
welcome page (a changed one is refused; every file served is the one its list
names; a later version takes its place), the installer runs a second time, and
one editor brings twenty clips in end to end (with **Run workflow** and `clips = 100`, the
hundred that Gate 1 of the plan asks for). The test report and the list of
routes are kept with each run.

Every run audits the dependencies too (`06-infrastructure-security-testing.md`,
section 7.2): `composer audit` on the server, which fails on any advisory not
listed by id in `backend/composer.json`, and `npm audit --omit=dev` on the
agent, its renderer and the dashboard. When a new advisory appears, the run
goes red until it is fixed or, if the fix is a major the owner has not taken,
listed with its reason beside the others. Each run also keeps the installers of the three
systems for fourteen days.

[`.github/workflows/agent-release.yml`](../.github/workflows/agent-release.yml)
is started by hand with the number of a run of CI that passed, and bundles that
run's installers with the list the welcome page reads. It publishes nothing and
writes to no server; the bundle is put on a server by hand
(`deploy/nas/README.md`, "The installers of the app").

## Rules every change keeps

Each one has a test that fails when it is broken.

- **Every route is one of three things**: public, open to every signed-in
  account, or open to the roles it names. A route added without saying which
  fails `tests/Feature/Authorization/RouteAuthorizationTest.php`.
  `php artisan gate1:route-report` lists them all.
- **Audit records go through `AuditLog::log`**, which chains every entry to
  the one before it. The database refuses any other write to the audit log.
  `php artisan gate1:audit-verify` checks the chain.
- **A clip's details come from its file name**, read by
  `App\Support\ClipName`, never from what a client says about the clip.
- **A clip is stored only after the server has hashed the file itself** and
  found it equal to the clip's `checksum`. Otherwise the upload is `failed`
  and nothing reaches the masters folder. A file in the masters folder is
  never overwritten. `tests/Feature/Upload/UploadProtocolTest.php`.
- **Upload slots are counted from the upload records**, never from counters
  sent by devices, so they are right again by themselves after any restart.
  A device gets no more than its share (`upload.*` in the settings).
- **The routes of the device flow are called by a device.** `X-Agent-Id`
  must name an approved device of the signed-in account, or the answer is
  `403`. A device an administrator has withdrawn is refused on every one of
  them until an administrator lets it back.
  `tests/Feature/Devices/DeviceEnrolmentTest.php`.
- **The server counts from records, never from what devices say.** A device's
  heartbeat reports its own counts for its own screen; nothing keeps them.
- **A link to a clip's file is signed and lasts ten minutes.** A browser's
  video tag cannot send a token, so the link is the permission: it is tied
  to one clip and one kind of file. `tests/Feature/Media/ClipPlaybackTest.php`.
- **A clip is never modified, and its preview is made from the stored file
  on the server.** The media job is safe to run twice.
- **Sign-in tokens last 60 minutes.** The agent and the dashboard each replace
  theirs once half that has passed, and once more if the server refuses it. A
  token can be replaced for two weeks from the moment of signing in; after
  that the person signs in again.
- **Limits**: signing in five times a minute per account, replacing a token
  sixty times a minute, everything else 240 times a minute per account.
- **The agent deletes a local copy only by the server's cleanup plan** after a
  meeting closes, and only for a clip that is on the server and on a backup disk
  with the server's hash; the copy goes to the computer's trash first and can be
  put back (`cleanup.*` settings, `docs/upgrade/07-delivery-plan.md`, 6.4).

## Commands on the server

Run them as `docker compose exec -T app php artisan <command>`. The exception is
`gate1:admin:create`, which asks for anything not given as an option: pass
`--name= --email=` or run it without `-T` so that it can ask.

| Command | What it does |
|---|---|
| `gate1:admin:create` | Creates an administrator. Asks for name and email, or takes `--name= --email= --password=`. Prints a generated password once. |
| `gate1:audit-verify` | Walks the audit log and stops at the first entry that does not match its hash or does not follow the one before. Exit code 1 means the log is not intact. |
| `gate1:route-report --format=markdown` | Lists every route and who may call it. |
| `gate1:media:reparse` | Reports the clips whose stored details differ from what their file name says. Changes nothing unless `--apply` is given. `--event=` limits it to one meeting. |
| `gate1:seeded-accounts` | Finds the accounts the first setup created with a known password. `--deactivate` switches them off; it refuses to switch off the last administrator. |
| `gate1:uploads:sweep` | Runs every minute by itself: removes the part files of uploads that stopped, finishes an upload left half-checked, and removes part files that belong to no upload. |

## Scheduled work

The stack runs the scheduler (the `scheduler` service, in both stacks), which
starts these commands:

| When | Command | What it does |
|---|---|---|
| Every minute | `gate1:uploads:sweep` | Housekeeping of uploads |
| When a clip is stored | `ProcessStoredClip` (queue `media`) | Reads the clip, takes its picture, makes its preview |
| When a second administrator approves a removal request | `RemoveStoredClips` (queue `default`) | Removes the footage, the preview and the picture of each of its clips; the copies on computers go by the cleanup plan and on disks when next at a desk |
| Every day at 07:30 | `gate1:retention` | Says once when a closed meeting may be archived, to the administrators, the coordinator and the backup team; an administrator archives it as a record on Data protection |
| Every fifteen minutes | `gate1:cleanup` | Says once when a closed meeting's local cleanup begins on the computers, and once when it is done; the computers do the cleaning when they ask for their plan |

## The server's own machine

`deploy/nas/docker-compose.yml` is the stack for when Gate 1 runs on a
server on the venue's own network ([the plan](upgrade/06-infrastructure-security-testing.md),
section 3). What matters when changing it:

- **Only the reverse proxy (Caddy) publishes ports.** PostgreSQL, Redis and
  the application speak to each other inside the stack's network.
- **Every Gate 1 service is the same image.** `app` runs nginx, PHP and one
  queue worker; `worker`, `worker-media` and `scheduler` are more copies of
  it with another command.
- **The media folders have fixed paths inside the container**
  (`/srv/gate1/masters`, `landing`, `proxies`, `thumbs`). The stack maps the
  server's folders (`.env`) onto them, and nginx serves clip files from
  `/srv/gate1/` through one location that no request reaches from outside.
- **Uploads have a PHP pool of their own** (`docker/php-fpm/uploads.conf`),
  so a slow upload never holds up the API.
- **Redis never drops anything to make room** (`noeviction`): keys expire by
  their own time, and a Redis that is full refuses writes loudly instead of
  losing a queued job.
- **The reverse proxy sets the security headers**, among them a
  Content-Security-Policy for the dashboard, under which the dashboard was
  loaded in a browser and found to work.

The paths and the secrets are listed in `deploy/nas/.env.example`.

## How work is committed

One local commit per slice, made as soon as that slice's tests pass, with a
message that says what changed and why. A finished slice is never left in the
working tree while the next one is started: two slices that touched the same
file cost far more to separate afterwards than the commit costs. Each commit
on its own passes the tests. Pushing and deploying are separate steps, below.

## Releasing to the existing server

1. Push. Wait for CI to be green.
2. In GitHub, run **Deploy Gate1 to Production** by hand (Actions, choose the
   workflow, **Run workflow**). It runs CI again first and stops if anything
   fails.
3. The deployment, in order: saves a copy of the settings file and of the
   database, puts the app in maintenance mode, syncs the code, builds and
   starts the containers, runs the migrations, rebuilds the caches, copies the
   dashboard in, leaves maintenance mode.

Nothing deploys on a push. The deployment is always started by a person.

### After a deployment

- Open `/api/health`.
- Sign in and open two or three pages.
- Make sure `TRUSTED_PROXIES` is set in the server's `.env` (`*` there: only
  the host's nginx reaches the app). Without it every request looks like
  plain HTTP from the proxy, and a link to a clip comes out as `http://`.
  `docker compose exec -T app php artisan tinker --execute='echo var_export(config("trustedproxy.proxies"), true);'`
- `docker compose exec -T app php artisan gate1:audit-verify`
- `docker compose exec -T app php artisan migrate:status`
- `docker compose exec -T app php artisan gate1:media:reparse` and read the
  report. If it lists clips, correct them with `--apply` once you have read
  what will change.

### Accounts with a known password

The first setup could create eight accounts that all share a password printed
in the repository: `admin@gate1.com`, `leader@gate1.com`, `editor@gate1.com`,
`teamlead@gate1.com`, `qalead@gate1.com`, `qa@gate1.com`,
`backuplead@gate1.com` and `backup@gate1.com`. The repository is public, so
that password is public.

The setup no longer creates them on a server. Accounts created earlier stay
until someone switches them off:

```bash
docker compose exec -T app php artisan gate1:admin:create --name="Your name" --email=you@example.com   # a real administrator first
docker compose exec -T app php artisan gate1:seeded-accounts        # look
docker compose exec -T app php artisan gate1:seeded-accounts --deactivate
```

Switched-off accounts still exist. An administrator can switch one back on
from **Users**.

### Rolling back

- **Code and configuration:** deploy the previous commit again.
- **Database:** every deployment first saves a copy under
  `/opt/apps/gate1/backups/` (the ten most recent are kept). Restoring one
  replaces everything recorded since it was taken, so it is a decision for the
  owner, never a reflex:

  ```bash
  cd /opt/apps/gate1
  docker compose exec -T db pg_restore --list < backups/gate1-YYYYMMDDHHMMSS.dump   # look inside first
  docker compose exec -T app php artisan down --retry=60
  docker compose exec -T db sh -c 'dropdb --if-exists -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
  docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' < backups/gate1-YYYYMMDDHHMMSS.dump
  docker compose exec -T app php artisan up
  ```

## Not there yet

So that nobody is surprised:

- **The tunnel is gone from the server; the dashboard's players still read
  the `source` object** of `playback-source`, which now points at the
  preview on the server. They move to `stream-url` with Phase 5.
- **Clips indexed by the earlier agent have no file on the server.** They
  cannot be watched once the tunnel is retired; `playback-source` says
  "Only on the editor's machine".
- **The agent still carries its tunnel client**, which this server no longer
  answers. It is removed with the cutover (1.7), together with the first
  agent (`desktop-agent/`) and the agent's fixed server address.
- **No real NAS has run this yet.** The installation, the upgrade and the
  rollback are proven by CI on a generic Linux machine on every push, not on
  the NAS the meeting will use: its Docker, its volumes and their permissions
  are first tried at the cutover rehearsal (1.7), with the restore drill
  AT-17.
- **The server certificate is renewed by nobody on its own.** It lives two
  years; `upgrade.sh` renews it when fewer than 90 days remain, and so does
  `install.sh` when it is run again. A server that runs two years without
  either needs one before the certificate ends.
- **A request that is throttled is a server error while Redis is away**, and
  the server's own health answer needs the database: in a bare container
  every API call, `/api/health` included, is a 500. That is why the image's
  smoke test checks the dashboard alone and the API is checked behind a whole
  stack.
- **The media workers and the scheduler run on the current server only from
  the stack**, not from the image: the stack in the repository root has a
  `scheduler` service, and it gets no `worker-media` service until the
  cutover, because no clip is uploaded there before then.
- **`php artisan cache:clear` also forgets which tokens were withdrawn.** A
  token that was replaced or signed out then works again until it runs out,
  at most an hour later. The deployment's final step clears the cache this
  way once.
- **The agent's installer installs for the whole machine**, not for the
  signed-in person.
- **Clips arrive in `MEDIA_LANDING_PATH` and are stored under
  `MEDIA_MASTERS_PATH`** (`.env`). Both folders are on the NAS when the
  system moves there (Phase 1.7); the upload flow is not switched on the
  existing server.
- **The pool that takes uploads exists in the image only.** The existing
  server keeps its layout until the cutover; the settings are those of
  06-infrastructure, section 3.4.
- **The `upload.*` settings have no screen yet.** An administrator can change
  them through `PUT /api/settings` today; the screen comes with the sync
  work of Phase 3.
- **Devices have no screen yet.** `/agent/devices` lists them and approves or
  withdraws them; an administrator reaches it through the API today.
- **The current agent keeps `/agent/register`, `/agent/config` and
  `/agent/heartbeat`.** The new agent uses `/agent/enrol`,
  `/agent/device/config` and `/agent/device/heartbeat`; the old three go
  when the current agent is retired.
