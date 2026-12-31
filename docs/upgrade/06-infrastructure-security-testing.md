# 06 — Infrastructure, security and testing

## 1. What exists today, and what changes

| Item | Today | Target |
|---|---|---|
| Host | Cloud server at `gate1.cloud`, reached over the internet | NAS at the venue, reached on the LAN |
| Entry point | Host nginx in front of the app container | Caddy: TLS, reverse proxy, welcome page |
| App image | `php:8.3-fpm-alpine` with nginx and FPM under supervisor; **no ffmpeg**; source bind-mounted | Self-contained multi-stage image: web dashboard built in, ffmpeg installed, two FPM pools |
| Services | app, db, redis, worker, scheduler | Same plus Caddy; separate workers for media jobs |
| Redis policy | `allkeys-lru` with 256 MB | `noeviction` with 1 GB: a queued job must never be evicted |
| Uploads | Proxies streamed through PHP from agents | Chunked uploads into `landing/`, downloads served by nginx (X-Accel) |
| TLS | Public certificate | Internal certificate authority, pinned in the agent |
| Time | Internet time | NAS serves time to the LAN |
| Backups | Backups of clips to USB drives | Unchanged (Phase 6), plus database dumps and NAS snapshots |

## 2. NAS requirements (to confirm against the chosen model)

| Requirement | Why | How it is checked |
|---|---|---|
| Docker (Container Manager or equivalent) | Runs the stack | Install step 1 |
| 4 cores or more, 8 GB RAM or more | ffmpeg proxies while the API serves 100 editors | Load test AT-19 |
| 10GbE, or two 1 GbE ports bonded | Section 7 of 01-architecture | Sustained upload test |
| RAID with two-disk redundancy; Btrfs or ZFS snapshots | Disk failure and accidental-loss recovery | Snapshot schedule runs |
| Separate SSD or NVMe volume for the database and `landing/` | Small random writes and upload bursts do not compete with clip storage | `landing/` mount |
| UPS with USB signalling | Clean shutdown; uploads resume | Power drill AT-18 |
| SHA-256 above the expected upload peak | The server re-hashes every clip | `openssl speed -sha256` on the NAS must exceed 480 MB/s (8 slots × 60 MB/s). Low-power ARM models usually do not; if the test fails, lower `upload.slots` or the per-editor cap |

The venue's NAS, looked at read-only on 31 December 2026 through DSM's own interface (nothing on it was changed): a **Synology DS723+**, DSM 7.3.2, a Ryzen R1600 (2 cores, 4 threads), 16 GB, one 1 GbE link, two drives as one volume of 5.7 TB with 26 GB used, no NVMe fitted, its clock by NTP, the time zone Amman. Against the table: Docker (**Container Manager**) is not installed as it comes, nor is SSH on (Control Panel → Terminal & SNMP); its **DSM keeps ports 80 and 443 for itself**, so no container can have them; it is under the 4-core and the two-port requirements, and has no separate volume for the database and `landing/`. `install.sh` is written for the first three (section 3.5); the load drill (section 8.5, AT-19) is what says whether the machine carries a meeting, and D-32 in `08` is the owner's to make.

## 3. Deployment on the NAS

### 3.1 Compose stack (`deploy/nas/docker-compose.yml`)

| Service | Image | Notes |
|---|---|---|
| `caddy` | `caddy:2` | Only service with published ports (80 redirects, 443 serves; inside the stack they are always these two, and the settings say which ports of the server they are: `GATE1_HTTP_PORT` and `GATE1_HTTPS_PORT`, 80 and 443 as they are, 8080 and 8443 on a Synology since 31 December 2026). Serves the welcome page and installer downloads from a static folder; proxies `/api/*` and the dashboard to `app` |
| `app` | Gate 1 image | nginx + FPM pool `www` (API) + FPM pool `uploads` (chunk writes), under supervisor |
| `worker` | Gate 1 image | `queue:work` on the `default` queue: notifications, renames on the NAS, database tasks. 2 instances (`deploy.replicas`) |
| `worker-media` | Gate 1 image | `queue:work` on the `media` queue: probe, thumbnail, proxy. 2 instances, CPU-limited (`GATE1_MEDIA_CPUS`) so the API keeps its share, and at a lower priority (`nice -n 10`) everywhere since 31 December 2026: a Synology's kernel has no CPU quota and Docker refuses the cap, so there it is 0 and the priority alone keeps the API's share |
| `scheduler` | Gate 1 image | `schedule:work` (runs the due commands every minute) |
| `postgres` | `postgres:15-alpine` | Data on the SSD volume. App connects as a non-superuser |
| `redis` | `redis:7-alpine` | `appendonly yes`, `maxmemory-policy noeviction`, password set, no published port |
| `ntp` | The NAS's own time-server setting | Serves time to the LAN; the NAS's clock is set manually or from a GPS/phone source once. Not a container: the NAS's own setting is kept, so there is one clock to set |

Only Caddy publishes ports. PostgreSQL, Redis and FPM are reachable inside the Compose network only.

### 3.2 Storage mounts

| Host path | Container path | Purpose |
|---|---|---|
| `/volume1/gate1/masters` | `/srv/gate1/masters` | Verified clips |
| `/volume1/gate1/landing` | `/srv/gate1/landing` | Uploads in progress |
| `/volume1/gate1/proxies`, `/volume1/gate1/thumbs` | `/srv/gate1/proxies`, `/srv/gate1/thumbs` | Previews |
| `/volume1/gate1/db-backups` | `/srv/gate1/db-backups` | Database dumps |
| `/volume1/gate1/www/installers` | Caddy static | The page people get the app from, the installers for the three systems, and their list (`manifest.json`); put there by a release or by hand |

The paths are variables in `.env`; the install script creates them with the right owner and mode. As it came, the NAS has one volume, so the template puts every folder on `/volume1` (until 31 December 2026 `landing`, `proxies` and `thumbs` were on `/volumeNVMe`, which is not a volume a Synology has unless one is made in Storage Manager; with one, the three go on it, as the comments in `.env.example` say). `install.sh` checks, on any server, that the volume of every path is on the server already, before it makes a folder: a path under one that is not would be made on the system disk, which is small and where the footage must not go.

### 3.3 Image (`backend/Dockerfile`)

```
stage 1  node:22-slim   → npm ci, build web-dashboard with --base=/dashboard/ → dist/
stage 2  composer:2     → composer install --no-dev
stage 3  php:8.3-fpm-alpine + ffmpeg, jq (lent to a host that has none), supervisor, nginx
         COPY backend, vendor from stage 2, dist into public/dashboard/
         composer dump-autoload (the application's classes are present here)
         FPM pools: www.conf (default), uploads.conf (uploads)
         supervisor: nginx, php-fpm, one queue worker on the default queue
         healthcheck: /api/health
```
```

Tags are the git commit. Images are built once and loaded on the NAS (section 3.5), so the NAS never needs internet or a compiler.

The image is built from the repository root, because the dashboard lives next to `backend/`: `docker build --file backend/Dockerfile .`. What goes into it is bounded by `.dockerignore`: no agent, no tests, no settings file, nothing installed on a developer's machine. CI builds it on every push and starts it once. The image's supervisor runs only what the `app` service is: the workers and the scheduler are services of the stack, each another copy of the image with another command.

### 3.4 nginx changes (`docker/nginx/default.conf`)

| Change | Detail |
|---|---|
| Chunk uploads | `location ~ ^/api/agent/clips/[^/]+/upload(/|$)` → FPM pool `uploads` (port 9001); `client_max_body_size 32m` (chunk 16 MB plus headroom); bodies larger than the buffer land on disk before PHP reads them |
| Downloads | `location ^~ /gate1-files/ { internal; alias /srv/gate1/; }` with `X-Accel-Redirect`; Laravel issues the signed link and sends the header. Files never pass through PHP |
| Timeouts | `fastcgi_read_timeout 120s` for the API (300 s until now), 300 s for the upload calls |
| Logging | A `log_format` with the path as asked for and not `$request`: what follows the `?` is not written down, because links to clip files are signed there. Since 31 December 2026 the path is `$request_uri` cut at its `?` (`$gate1_path`, a `map`), not `$uri`: `$uri` is `/index.php` for every call of the API once rewritten, so the log of the venue's NAS said `POST /index.php 422` eight times and not which call was refused |
| Dashboard | `location /dashboard/` falls back to the page itself, so a path inside the single page is answered |
| Headers | `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` in nginx; `Strict-Transport-Security` and the Content-Security-Policy for the dashboard where TLS ends (Caddy), the policy having been tried in a browser against the built dashboard |

The reverse proxy's configuration is `deploy/nas/Caddyfile`: TLS from Gate 1's own authority, answering by the server's name and by its address (`default_sni`, for a client that dials an address sends no name in the handshake; until 31 December 2026 the handshake failed by address, as the real NAS showed, and `ensure_address` in `lib.sh` writes the address to the settings for every script that starts the stack), the welcome page as files (with a Content-Security-Policy of its own since 31 December 2026: only what is on this server, no script inline, and `Cache-Control: no-cache`, so a browser asks again after a release and a `304` costs nothing), `/api/*` and the dashboard passed on to `app`, a limit of 32 MB on an API request body, and no query string in its access log. The application believes that proxy, and nothing else, about who asked and about the scheme (`TRUSTED_PROXIES: "*"` in the Compose file, read by the framework's `TrustProxies` middleware): without it every request would look like plain HTTP from the proxy's address, and a signed link to a clip would come out as `http://` on an `https` page.

### 3.5 Installing and upgrading without internet

The scripts are in `deploy/nas`, and `deploy/nas/README.md` is the guide for whoever looks after the server.

| Item | Content |
|---|---|
| Release bundle | `deploy/nas/bundle.sh <version>` makes `gate1-release-<version>.tar.gz`: the four images (`docker save` of `gate1-app:<version>`, `caddy:2-alpine`, `postgres:15-alpine`, `redis:7-alpine`), the Compose file, the `Caddyfile`, `.env.example`, the scripts, `README.md`, `www/` (the welcome page, its stylesheet and script, and `www/manuals/`, made from the documents of the commit by `build-manuals.mjs` when Node.js is on the machine), `VERSION` and `SHA256SUMS` (every file of the bundle). It is made on a machine with internet; the server needs none |
| `install.sh` | Can be run again at any time and keeps what exists. Writes `.env` from the template with one generated secret each for `APP_KEY`, `JWT_SECRET`, `POSTGRES_PASSWORD` and `REDIS_PASSWORD`; checks Docker, the processors (4), the memory (8 GB; 16 GB recommended), the room on the media folders and `openssl speed -seconds 1 sha256` (a warning below 480 MB/s, never a stop); makes the folders of `.env`, each owned by the service that writes in it; makes the authority and the server certificate and prints the two fingerprints; starts the stack, waits until it is healthy, runs the migrations and the role seeder, caches the configuration and the routes; creates the first administrator with `gate1:admin:create`, with a made-up password printed once when none is given. The bundle's images are loaded into Docker when the server has none of them (`docker load`, as `upgrade.sh` does for a release; until 31 December 2026 the installer only looked for the image, and a server installed from a bundle would have stopped there, which the real NAS showed). `GATE1_SITE`, `GATE1_ADDRESS`, `GATE1_ADMIN_NAME`, `GATE1_ADMIN_EMAIL` and `GATE1_ADMIN_PASSWORD` in the environment make it ask nothing. `GATE1_BIND_ADDRESS` names the interface the proxy's ports are opened on; unset, every interface of the server, as before (CI's rehearsal names `127.0.0.1`, because a GitHub machine has a proxy of its own on the loopback's 443). `GATE1_HTTP_PORT` and `GATE1_HTTPS_PORT` are the ports of the server the proxy's two are published on (80 and 443 as they are). On a Synology, found by `/etc/synoinfo.conf`, a fresh settings file is given 8080 and 8443, for DSM keeps 80 and 443; a settings file that names either there is refused with the reason before anything is made. There `GATE1_MEDIA_CPUS` is set to 0, for its kernel has no CPU quota (the real NAS showed Docker refusing the cap on 31 December 2026). The server's address then carries the port (`lib.sh`, `site_url`; the Compose file's `APP_URL` and `FRONTEND_URL`, and the proxy's redirect, say it too), and the certificate's names do not. Before any folder is made, the volume of every path in `.env` must be on the server already (`check_paths`), since 31 December 2026 |
| `upgrade.sh <folder>` | Loads the images; puts the release's files in place, each under its name at the end because the running script is among them; saves a copy of the database and of the settings; starts the new version; runs the migrations; caches the configuration and the routes; renews the server certificate when it has fewer than 90 days left (and restarts the proxy); publishes the welcome page. If the new version does not start, does not answer in five minutes, or its migrations fail, the previous version is started again and, where the migrations had begun, the database copy is put back |
| `rollback.sh <version> [--restore-dump <file>]` | Returns to a version whose image is on the server. With a copy, the database is put back from it: a copy of the state just before is made first, and the server is in maintenance mode meanwhile. It is never done without being asked for |
| `backup.sh` | One `pg_dump -Fc` copy and a copy of `.env` in `GATE1_DB_BACKUP_PATH` (root only), named with the time. The newest thirty are kept |
| Welcome page | `deploy/nas/www/index.html`, served by Caddy as files, with nothing from outside: the status from `/api/health`, the authority's certificate to save (`/gate1-ca.crt`), the fingerprint of its public key (`/fingerprint.txt`), the version, the server's address as the page was opened at and its fingerprint, each with a Copy button, the steps to trust the server on Windows, macOS, iPhone and iPad, Android and Ubuntu, and the way to the dashboard, the asking for an account (only while the server takes asks, `GET /api/auth/register`), the installers and the manuals. Since 31 December 2026 it has the dashboard's own look (`www/gate1.css`: the design's tokens in plain CSS), the name the administrator gave the server (`name` in `/api/health`), a card for each system from `manifest.json` or honest words when none is published, and its Manuals part only when `www/manuals/index.json` is there. Its script is a file (`www/gate1.js`), so the policy allows none inline. `/installers/` is a page of the same kind (`www/installers/index.html`): what installers are on the server, read from `manifest.json` beside them, and the steps for opening an unsigned app on each system. `/manuals/` holds the manuals as pages made by `deploy/nas/build-manuals.mjs` from `docs/`, with their parts at the top and the other manuals at the end |
| Rehearsal | `deploy/nas/rehearse-uploads.sh` needs `curl`, `openssl`, `jq`, `ffmpeg` and Docker on the host; where the host has no `jq` or `ffmpeg` that can do the work (a Synology has ffmpeg in `/usr/bin`, but DSM's build has no x264 or aac encoder, as the real NAS showed), the server's image has both and lends them, each call a container of a moment (the image has `jq` since 31 December 2026 for this). Its work folder is made on the volume of the landing folder, never in the system's temporary folder, and is gone when it ends. The CI job `install` does all of this on every push, on a generic Linux machine (section 8.4) |

What this does not do: the server has no Blade views, so nothing caches views; the configuration and the routes are cached in the `app` container alone, and the other services of the image read their settings from the environment.

## 4. TLS and trust

| Step | Detail |
|---|---|
| 1 | `install.sh` makes the root certificate authority **Gate 1 CA** once (RSA 4096, 10 years, `/O=Gate 1/CN=Gate 1 CA`) and the server certificate it signs (RSA 2048, 2 years), for the site's name, `gate1.local`, `localhost`, the server's address (`GATE1_ADDRESS`, else the first one found) and `127.0.0.1`. Both are in `GATE1_TLS_PATH` (`/volume1/gate1/tls`): the folder is `700 root`, the keys `600`. Where the server is reached on another port than 443 (a Synology), the port is part of its address and not of the certificate: the names are the same, and the agent's address may carry a port (`normalizeServerUrl`) |
| 2 | Two fingerprints are printed and written next to the authority: `fingerprint-cert.txt` (SHA-256 of the authority's certificate, what Windows and macOS show) and `fingerprint.txt` (`sha256/` and the base64 of its public key, the form a browser and the agent show). The welcome page shows the second |
| 3 | Browsers and phones: each person opens the server once, saves the authority's certificate and installs it; the welcome page has the steps for each kind of device |
| 4 | Agent: the wizard shows the **CA fingerprint** (SHA-256 of the CA public key). The editor compares it with the sticker on the NAS or the coordinator's sheet and confirms once |
| 5 | The agent stores the CA fingerprint and rejects any connection whose certificate does not chain to that CA. Renewing the server certificate does not change the CA, so agents keep working |
| 6 | If the CA itself must be replaced, a new agent release carries the new fingerprint; this is treated as a security event |

Renewal: `upgrade.sh` renews the server certificate when fewer than 90 days remain, and so does `install.sh` when it is run again; the proxy is restarted to read the new one. There is no scheduled renewal: a server that runs two years without either needs one before the certificate ends.

## 5. Backup and recovery

| What | Method | Frequency | Kept |
|---|---|---|---|
| Database | `pg_dump -Fc` to `db-backups/`, then copied to a USB drive kept apart | Every 6 hours during a meeting, nightly otherwise | 14 daily, 8 weekly |
| Masters | The second copy, on the registered backup disks: made at each editor's desk from the editor's own renamed copies, for what is new only, and counted only when its hash is the server's (07, 6.3) | At the backup team's rounds (`backup.round_times`, by default 13:00 and 18:00) | Until the meeting is archived: the retention report says when it may be (every kept clip on a disk in service, no copy on a computer, the days passed; 07, 6.6), and an administrator marks it |
| NAS snapshots | Btrfs or ZFS snapshot of the `gate1` volume | Hourly during a meeting | 24 |
| Settings and `.env` | Copy with each database dump | With dumps | Same |

The backup disks are registered and labelled like cards (02, section 2.9), marked with their code at the first desk they are plugged into, and each editor's current disk is the last one used at their desk. The server holds the record of what is on each disk; the backup team's dashboard says which disk to bring to which desk and where each one has reached, per editor and for the team (05, 08).

| Measure | Target | How it is proven |
|---|---|---|
| RPO (data that can be lost) | 6 hours of metadata; zero verified masters (they are on the editors' machines until replicated) | AT-17 |
| RTO (time to serve again) | 2 hours on a replacement NAS from bundle plus dump | AT-17, performed once on spare hardware |

**Restore drill (AT-17), run once before the pilot and after every major release:** load the bundle on a scratch machine, restore the latest dump, start the stack, sign in, open a clip record, and record the time taken.

**Backup drill (the second half of Gate 6), on real desks and real disks, once before the pilot:** three editors' machines with a day of test recordings named, and two disks. A backup lead registers both on the Backup page and writes each code on its label. The agent at the first desk of each disk asks for the code and marks it; the runs copy what is new while the Sync screen says so; the team's page says which disk to bring next to the third editor and where each one reached. A file is corrupted on one disk by hand, and the disk is marked lost: the numbers of its editors fall at once and the page says to assign another. The disk is found, plugged in, read back: the corrupted file is reported in *To do now* and copied again. Pass condition: for every editor the page's share equals a listing of the disks made by hand (every clip named in the record is on a disk with the server's hash), and the record downloaded at the end names the same clips. The day as the server plays it is green in CI on every push (`BackupDisksTest`, a day simulated from the morning to the night, every number compared with counts made from the records); the drill is the evidence that the desks, the disks and the agent do the same.

The numbers of the second copy are counted from the records on plain rows read in batches, never as models, and kept five seconds: on the test runner, for a hundred editors and thirty thousand clips with half of them on disks, the report answers in 577 ms the first time and 253 ms with a round open, the leaders' summary in 77 ms, the close-out board in 57 ms and the minute of the clock in 3 ms, 4 MB more at the most while answering (it was 336 and 277 ms before the count was kept, and at first it ran out of the 128 MB a request is given). Held by `BackupDisksTest`, timed on every push.

**Cleanup drill (the third part of Gate 6), on real desks, once before the pilot:** with the backup drill's meeting closed and its disks holding every clip, an administrator sets the policy on Data protection (the trash the day of the closing, the purge after seven days) and starts the meeting's cleanup. Each of the three agents moves its copies to `Gate 1 Trash` under its working folder and Today says so; the page's row says *Cleaning now* and, per computer, what is in the trash. One disk is marked lost before a purge: at the next plan the copies whose only other copy was on it are put back, and the page says them as kept back. The disk is found and read back, and the copies go to the trash again; seven days later (the clock moved ahead on the server) they are purged and the page says *Done*, with an audit row per report. Pass condition: at no moment does a copy leave a computer while its clip is on no disk in service, as the page and the audit rows show. The rule is green in CI on every push (`LocalCleanupTest`: a clip with the copy missing, on a lost disk, on a retired disk, unverified, not stored or legacy is kept back, and a computer that says it trashed one is told to put it back); the drill is the evidence that the real desks do it.

**Removal drill (with the cleanup drill), on real desks and disks:** an administrator asks on Data protection for one stored clip of the drill's meeting, with a reason; the other administrator approves. The footage, its preview and its picture are gone from the masters and proxies folders (`ls` shows nothing under the clip's name), the clip is not found in Broadcast search or the media library, and the audit rows `removal.requested`, `removal.approved`, `media.removed_from_storage` and `removal.carried_out` name who and what. Each computer holding the clip purges it at its next plan with the policy off; the disk holding its copy erases it when next plugged in at a desk, and the request's detail says so. Pass condition: the server has no file of the clip and no way to play it; every copy elsewhere is erased or said where it still is. The rule is green in CI on every push (`RemovalRequestsTest`); the drill is the evidence on the real folders.

A RAID is not a backup. The backup disks and the dumps are the backup.

## 6. Time, power, network

| Topic | Setting |
|---|---|
| Clocks | NAS is the time source for the LAN. Containers run in UTC; the meeting timezone is display-only. The agent shows a warning if the computer's clock differs from the server's by more than 60 seconds |
| Power | NAS and the main switch on the UPS. The NAS shuts down cleanly at low battery and the stack restarts with `restart: unless-stopped` |
| Switching | Editors on wired 1 GbE; a 10GbE (or bonded) link from the switch to the NAS; Wi-Fi only for dashboards |
| Addressing | Static address or DHCP reservation for the NAS; name `gate1.local` from the NAS's own name service |
| Isolation | The NAS management interface is on a management address, not exposed to the editor network |

## 7. Security controls

The standing of each control was walked on 29 December 2026 (section 7.1): every row names the test that holds it, or says plainly what is not done. Test names are of the backend suite unless an agent file is named.

| # | Control | Where | Phase | Standing (29 December 2026) |
|---|---|---|---|---|
| S-1 | Password reset no longer returns the token in the response | `PasswordResetController` | 0 | Done. `PasswordResetTest` (6): the token is in no answer; an unknown email gets the same answer as a known one; the account is not revealed by the validation message. |
| S-2 | Every route carries a role rule; the matrix in 03 section 8 is tested | `routes/api.php`, `RoleMiddleware` | 0 | Done. `RouteAuthorizationTest` (10): the public routes are exactly the declared ones; every other route requires an active, approved account and names its roles; a role not named is refused on every route; the report lists every route. |
| S-3 | Inactive or unapproved accounts are refused on every request | `EnsureAccountActive` middleware | 0 | Done. `AccountStateTest` (9): a token stops working when the account is not approved or is switched off; nobody switches their own account off or gives themselves a role. |
| S-4 | Audit rows are hash-chained and immutable; broken `AuditLog::log` calls fixed | `AuditLog`, migration | 0 | Done. `AuditLogTest` (13): each entry carries the hash of the one before; the hash covers every part; rows cannot be changed, removed or emptied; a rolled-back transaction leaves the chain whole; verification finds a changed or a removed row. |
| S-5 | Rate limits per account and per device; trusted proxies so limits and audit see real addresses | `RouteServiceProvider`, `TrustProxies` | 0 | Done. `TrustedProxiesTest` (5): a proxy named in the settings is believed, nobody else is, and a forwarded prefix that is not a plain path changes no link (section 7.2). `RouteAuthorizationTest`: signing in and resetting a password are limited per account. `UploadProtocolTest`: one device cannot take more than its share of the slots. |
| S-6 | Log-out revokes the token until it expires | `AuthController`, Redis deny list | 0 | Done, and tested since the walk: `LogoutTest` — after signing out, the same token is refused on `/auth/me` and on `/notifications`, and one row records the signing-out. |
| S-7 | Repository made private; production secrets and the documented admin password replaced | GitHub, `.env` | 0 | **Partly.** The tree and the whole history were checked: only the two `.env.example` files were ever committed and every secret in them is empty; no key, certificate or database dump was ever committed; no account with a known password is seeded on a real server (`AccountStateTest`). **The repository is public**; making it private is the owner's (D-23). |
| S-8 | Agent routes are bound to an enrolled device | `AgentDevice` middleware | 1 | Done. `DeviceEnrolmentTest` (12): a device of another account is refused; a withdrawn device is refused everywhere until an administrator lets it back; roles that do not use a device cannot join. `UploadProtocolTest`: the device must be known and allowed, and another device cannot take over an upload. |
| S-9 | Upload parts live outside the web root, carry a token, and are verified by hash before they become masters | `UploadService`, `MediaStorageService` | 1 | Done. Parts are written under the landing path (`gate1.media.landing_path`, `/srv/gate1/landing` by default), which nginx does not serve. `UploadProtocolTest` (31): a chunk with the wrong token is refused; a chunk at the wrong offset is answered with the server's offset; a file that does not hash as expected never becomes a master; another person's clip is refused. |
| S-10 | The agent never mounts NAS shares and never holds NAS credentials | Architecture | 1 | Holds by construction. The agent names network file systems only to refuse them, as a card (`linux.ts`, `SHARED`) and as a working folder (`workingFolder.ts`, `NETWORK_PROTOCOLS`); `workingFolder.test.ts`. It holds one secret, its own device token, encrypted (S-12). |
| S-11 | Clearing is refused unless the server's release check and the agent's five checks pass; admins have a kill switch | `clear_card.enabled` | 2 | Done, and the one gap closed by the walk: the switch was the agent's alone, so a modified agent could still ask. The server now refuses first (`ClearingTest`: 403 `clearing_disabled` from the release check and from the report, lifted when the switch is on again), the agent reads the server's 403 as *switched off*, and the switch has a place an administrator can reach: a card on Data protection, turned after a word of what it means, recorded in the audit log (`ClearingTest`, `Protection.test.jsx`) (`ingestClear.test.ts`, 12: refused when the switch is off, the server is gone, a copy is under way, the card is unknown, the server did not say all clear, a clip is not held here or is of another size or volume; everything asked again before anything is deleted). |
| S-12 | Tokens are stored encrypted by the operating system | `safeStorage` | 2 | Done. `secureToken.test.ts` (8). |
| S-13 | Server identity is pinned in the agent | 04 section 3 | 2 | Done. `certificatePin.test.ts` (7). |
| S-14 | Person names and conditions never appear in log lines or notification payloads; notifications carry ids | Logging policy, `NotificationService` | 3 | Done, and tested since the walk. `TaggingTest`: a name nobody else has is in no log line and no notification of a save, and in the record and its revisions. Every notification payload since carries flags and ids only (`removal`, `cleanup`, `backup`, `retention`, `event_id`), as `RetentionReportTest` and `RemovalRequestsTest` assert of theirs. |
| S-15 | Group leaders can read only their own groups, in the query | `OversightService` | 4 | Done. `OversightTest`: a group leader sees only their own groups and cannot reach another by id. |
| S-16 | Downloads use signed URLs that expire; every download is recorded | `MediaStreamController`, `download_events` | 5 | Done, and one fix of the framework stood in for since the walk (section 7.2). `ClipPlaybackTest`: links last ten minutes and are refused after, made up, changed or kept; `BroadcastTest`: downloads are a manifest of signed links with a row each. `SignedLinkExpiryTest` (3): a link whose expiry did not survive parsing is refused. `MediaAuditTest`: watching and taking out are recorded. |
| S-17 | Broadcast sees only `broadcast.visible_fields`; clips with consent *no* are excluded from Broadcast search | `BroadcastController` | 5 | Done. `BroadcastTest`: a person of broadcast sees only the visible fields; a clip with consent *no* is not found. |
| S-18 | Deleting from the NAS is possible only through the removal-request flow: an administrator's reason, a second administrator's approval, an audit row per request and per clip; the copies on computers and on disks go by their own ways and are said where they still are | Phase 6 | 6 | Done. `RemovalRequestsTest` (8); the agent's `backup` tests of erasing at a desk. |
| S-19b | A meeting is archived as a record only when every kept clip is on a disk in service and no copy is left on a computer; the masters then leave the server by hand, the disks being the only copy, and the clock said so once | Phase 6 | 6 | Done. `RetentionReportTest` (5). |
| S-19 | Local cleanup removes only clips that are `stored` and replicated, and only after the meeting is closed; checked at the trash and again at the purge, with the copy put back when it no longer holds. The clips nobody kept (set aside, or unnamed at closing) are the one exception, by the administrator's policy, and have no copy anywhere by design | Phase 6 | 6 | Done. `LocalCleanupTest` (10); the agent's `cleanup` tests. |
| S-20 | Dependency audit (`composer audit`, `npm audit`) in CI; container image scan | CI | 0 | Done since the walk (section 7.2): the three audits and the image scan are steps of CI. What remains is recorded, not hidden: the server's framework is past its security fixes (D-21), and the agent's Electron has advisories fixed only in a later major (D-22). |
| S-21 | Legal review of processing under the Kenya Data Protection Act before real footage is used | Owner | 7 | Waits for the owner. Nothing here can stand in for it. |

### 7.1 The walk of 29 December 2026

Phase 7.2 went through every control above and through the dependencies, and changed what it found:

| Finding | What was done |
|---|---|
| The clearing switch (S-11) lived in the agent's settings alone: a modified agent could ask the server anyway | The server refuses first, from `clear_card.enabled`; the agent reads the refusal as *switched off*. Tests on both sides. |
| Log-out (S-6) and the privacy of the person filmed (S-14) had no test of their own | `LogoutTest` and a test in `TaggingTest` that listens to every log line and reads every notification of a save. |
| No dependency was audited in CI and the image was not scanned (the dashboard's tests and build already ran, in the `web` job) | CI gained three audit steps, one a tree, and a Trivy scan of the image (section 8.4). |
| The server's dependencies were a year behind within their majors | Updated within the majors: Laravel 10.50.5, Symfony 6.4.53 and the rest. The suite is green on them. |
| The dashboard's router, react-router 6, had an advisory fixed in 7 | Moved to react-router 7.18; 383 tests and the build are green, and the tabs were clicked in a real browser. |
| The agent carried an unused package, `uuid` | Removed; the agent uses `randomUUID`. |
| Of the advisories left on Laravel 10, four name a path Gate 1 uses | Each got a control of Gate 1's own, or a test pinning what the request library already does (section 7.2). |
| The repository is public | Recorded as D-23; the history holds no secret. |

### 7.2 The advisories accepted on Laravel 10, and what stands in for each

Laravel 10 stopped receiving security fixes in February 2025. On 29 December 2026 `composer audit` reports 41 advisories against it and three packages fixed only with Laravel 11 or 12. They are listed by id in `backend/composer.json` (`config.audit.ignore`), so the audit in CI fails on anything new while these stay visible here. The scan of the image reads the same list from the vendor folder and would fail the run on the three HIGH ones; `.trivyignore.yaml` at the root of the repository names those three with the control that stands in for each, and nothing else. Upgrade to a supported framework is the owner's decision (D-21); it cannot be a minor update: Laravel 11 asks for PHP 8.2 and replaces the HTTP kernel and the exception handler with `bootstrap/app.php`; Laravel 12 asks for 8.2 and Laravel 13 for 8.3. Gate 1 runs on PHP 8.3, so the language is not the obstacle; the structure is.

| Package | Advisories | Severity | What touches Gate 1 | What stands in |
|---|---|---|---|---|
| laravel/framework | 35 | 3 high, 28 medium, 4 low | *Denial of service through a crafted JSON body* (GHSA-8h64-cpq2-9h2g): the framework walks every value under a name built from the names above it, so one long name with many values cost minutes on a request of ordinary size. | `LimitsInputKeys`, before anything walks the input: the names of a request may not come to more than two megabytes together (`gate1.input.max_key_bytes`). `InputKeysBoundTest` (3) sends the advisory's own shape and is refused at once. |
| | | | *CRLF in the email rule* (GHSA-5vg9-5847-vvmq): an address with a line break passed validation, and a break in an address can add to a mail what nobody wrote. | `clean_email`, in `AppServiceProvider`: the same address check, with no line break and no address over 254 bytes; used at every place an address is taken. `EmailRuleTest` (2). |
| | | | *Expiry of a signed link* (GHSA-v5ch-g375-82r6): the signature is checked against the query as sent but the expiry is read from the query as parsed, so a link padded past PHP's `max_input_vars` kept its signature and lost its expiry. | `SignedLinkHasNotExpired`, before the framework's check on every clip link: a link is refused unless its expiry was parsed as a whole number that lies ahead. `SignedLinkExpiryTest` (3). nginx's own request-line limit (8 KB) already refuses the padding; this stands in for the day that limit is raised. |
| | | | *Forwarded prefix* (GHSA-mgcq-m6gm-6rf9, and two more of the kind): a proxy passing on a client's `X-Forwarded-Prefix` could put another address in front of every link. Gate 1 is reached through nginx, which passes client headers on. | Already closed by Symfony 6.4.53, which ignores a forwarded prefix that is not a path; the dependencies were a year behind it. Pinned by `TrustedProxiesTest`. The password reset link was never built from the request: it uses `app_url`. |
| | | | *Numeric validation with an extreme exponent*, `distinct`, `decimal`, `in`, `Rule::exists`, the two-argument `whereRelation`/`wherePivot`/`whereNot`, Sanctum, Blade, the JSON schema reader, the file rule with a colliding field, redirects to another origin, Forge and Vapor host detection. | Not used: none of these rules or methods appears in `app/`. Checked by grep on the day; the one `sometimes` rule (`UserController`) is top-level, where the advisory does not reach. |
| | | | *SQL injection in the PostgreSQL grammar*, *mass assignment through attribute names*: both need a column name or a JSON path taken from the request. | Not used: no column name, order or path comes from a request, and no model is filled from `$request->all()` (grep on the day). |
| laravel/serializable-closure | 1 | high | *Insecure deserialization on an empty or leaked `APP_KEY`*. | The installer makes `APP_KEY` once and never runs with it empty (`deploy/nas/lib.sh`). |
| lcobucci/jwt | 1 | medium | *ECDSA verification throws on a correct signature with leading zero bytes*; fixed only in the major Laravel 11 takes. | Nothing to compensate: it concerns ECDSA keys, and Gate 1 signs with HS256 (`config/jwt.php`). |
| nesbot/carbon | 4 | 3 medium, 1 low | *Quadratic time in `translateTimeString`, `CarbonInterval::createFromFormat` and `fromString`, `isoFormat` and `translatedFormat`* with a long format or duration string. | Not used: none of these methods appears in `app/` (grep on the day); Gate 1 formats dates in English only (D-13), with its own fixed formats. |

Of the npm trees, the production dependencies of the agent, its renderer and the dashboard are clean (`npm audit --omit=dev`), and CI fails on anything new. What remains is in build tooling and in one runtime:

| Tree | What remains | Standing |
|---|---|---|
| dashboard (development only) | `vite` (critical), `vitest` and `tinypool` (critical): fixed in vite 8 and vitest 5, both majors | The advisories concern the development server and the test runner, neither of which ships. The dashboard is built to static files. Recorded, not upgraded. |
| desktop-agent (development only) | `electron-builder` 24 and its `tar` (high, critical), `vitest` 3 and `tinypool` (critical) | Build tooling and the test runner, neither of which ships. Recorded, not upgraded. |
| desktop-agent (runtime) | `electron` 35.7.5: high, fixed in electron 45.8.2 | **The runtime does ship.** Electron 45 is ten majors away and cannot be verified without the three systems of AT-03: the owner's (D-22). Until then the agent is as safe as the network it runs on: it talks to the pinned server only (S-13) and renders no page of the internet. |
| renderer (development only) | `vite` 5 (critical): fixed in vite 8 | As the dashboard's. |

## 8. Tests

No automated tests exist today. The test pyramid is built in Phase 0 and grows with every phase: **no work package is done without its tests**.

### 8.1 Backend (PHPUnit, already configured; PostgreSQL and Redis services in CI)

| Kind | Examples |
|---|---|
| Unit | Filename template tokens; state transitions of every machine in 02; offset arithmetic; slot semaphore; `Decided` share; close-out rules |
| Route × role | One data provider lists every endpoint and every role. The test asserts the status for each cell of the matrix in 03 section 8. A new endpoint fails CI until it is added |
| Feature | Idempotency replay; revision conflict `409`; `423` after close; release check; clear report validation; upload protocol with small chunks and a wrong hash; duplicate SHA-256 detection; oversight numbers on a seeded meeting |
| Migrations | Each migration runs on a fresh database and on a database at the previous version; each `down` reverses it |
| Jobs | Probe, thumbnail and proxy on a two-second clip generated with `ffmpeg -f lavfi` (no real footage in tests) |
| Commands | Upload sweeper; alert rules; sign-off state changes; escalation |

### 8.2 Agent (Vitest for logic; Playwright for Electron against a mock server)

| Kind | Examples |
|---|---|
| Drive parsers | Recorded outputs of PowerShell, `diskutil` and `lsblk` are fixtures. Each parser is tested on all three systems' fixtures on any development machine |
| Copy logic | Chunk feeding into the hash; pause and resume bookkeeping; `.part` sweep; free-space check; release checks 1 to 5 |
| Tagging | Template preview while typing; Save, Back and revision handling; drafts survive a restart |
| Sync | Chunker; token bucket; `429` and `409` handling; rebuild of the queue from the registry |
| Screens | Onboarding flow and the tagging screen against a mock of the API (success, conflict, closed meeting) |
| Hardware matrix | Manual, recorded on a form: three systems × three card types × two readers |

### 8.3 Web dashboard (Vitest, Testing Library, Playwright)

Components render the seeded counts correctly; scoping hides other groups; end-to-end: sign in → oversight board → clip list → close-out.

### 8.4 Continuous integration (`.github/workflows/ci.yml`)

| Job | Steps |
|---|---|
| backend | Install dependencies → **audit the server's dependencies** (`composer audit`; fails on any advisory not accepted in section 7.2) → migrate an empty database → tests (PHP 8.3, PostgreSQL 15, Redis 7; ffmpeg for the media job) |
| agent | Type-check the main process → unit tests → build the renderer → **audit the agent's dependencies** (production dependencies of the agent and of its renderer fail; development-only advisories are warnings) |
| web | Install dependencies → **audit the dashboard's dependencies** (production dependencies) → unit tests → build |
| image | Build the image from the repository root (every package of the base image brought to its fixed version first) → **scan it with Trivy** (CRITICAL and HIGH, unfixed ones excepted; fails the run; the three accepted HIGH advisories of Laravel 10 are named with their reasons in `.trivyignore.yaml`) → look into it (ffmpeg, PHP, the dashboard, nginx and FPM configurations) → start it once and ask for the dashboard |
| install | Needs `image`. Make the bundle and check its sums → install from scratch as root, behind the reverse proxy, with the certificate authority → HTTPS checks → the first administrator signs in → the audit records are verified and refuse a change → no migration pending → a database copy, an upgrade, a rollback with the copy put back → the installer again, which keeps what exists → `rehearse-uploads.sh`: one editor brings twenty clips in end to end (with **Run workflow**, `clips = 100`) → **as on a Synology** (a file standing in for DSM's own, since 31 December 2026): the settings that name 80 and 443 refused with the reason, a path under a volume that is not on the machine refused before a folder is made, a fresh settings file given 8080 and 8443, the server answering on 8443 with its redirect and its links naming the port, and the rehearsal there with the host's `jq` and `ffmpeg` taken out of its way; then back on 80 and 443 → the bundle that was installed from and rehearsed is kept with the run for two weeks (`gate1-release-ci-<run number>`), made for a 64-bit x86 server, so the NAS builds nothing |
| reports | The JUnit report and the route × role report, kept with each run |

CI runs on every push, on every pull request and on `main`. Merging requires green CI and one review. The `install` job is the rehearsal of section 3.5: a generic Linux machine, not the NAS.

### 8.5 Load and failure drills (Phase 7)

| Drill | Pass condition |
|---|---|
| 100 simulated agents for 2 hours: heartbeat every 30 s, reports, 8 concurrent uploads | API p95 under 300 ms; oversight board under 200 ms; no lost report |
| NAS reboot during uploads | Every upload resumes from the server's offset; no clip `failed` |
| Redis restart | No queued job lost (append-only file); upload slots rebuilt |
| Storage volume full | Uploads pause with `503`; editors see *waiting for server*; admin alert |
| Redis and database under the `noeviction` policy | Writes fail loudly; an alert fires; nothing is silently dropped |
| NAS power loss on UPS battery | Clean shutdown; stack returns; offsets resume |
| Switch reboot | Agents reconnect with staggered backoff; no request storm |
| Certificate expired or replaced | Agents stop and show the identity screen; no credentials are sent |
| NAS clock jumps by one hour | Audit order stays consistent (sequence plus hash); alerts re-evaluate |
| Agent killed during copy; during tagging | `.part` swept and resumed; draft intact |

### 8.6 Drill log

Each drill has a part that runs on every push and a part that needs the server, its disks and its network. The first is evidence that the path behaves as the drill asks; the second is the drill, and it is reported as **not run** until it is run on the server (AT-18). The numbers of the load drill's target (p95 under 300 ms, board under 200 ms) are measured on the server (AT-19); what runs here is measured in process on a shared runner, without a network, and guards against a query per device.

| Drill | What runs on every push | On the server | Standing (29 December 2026) |
|---|---|---|---|
| 100 simulated agents for 2 hours | `HundredDevicesTest`: a hundred editors enrol a computer each, every computer sends its heartbeat and reads its own numbers, eight uploads are begun and fed twice, the leaders read the board over the hundred; nothing lost, each kind's p95 under a generous bound. On the runner: enrolment 6 ms, heartbeat 5 ms, own numbers 9 ms, upload begun 14 ms, chunk 7 ms, board 6 ms. | Two hours at the full rate, measured at the API | **Not run.** Needs the server. |
| NAS reboot during uploads | `UploadProtocolTest`: what is on disk decides the offset; a chunk at the wrong offset is refused with the server's; the sweeper finishes what was left. The agent's `uploadQueue.test.ts`: after a restart an upload continues from the bytes the server has and no byte is sent twice; a lost connection waits for the server and the clip goes on when it is back; the server having fewer bytes than were thought, the upload goes back to where it is. | The stack restarted under eight uploads; every one `stored`, none `failed` | **Not run.** Needs the server. |
| Redis restart | Slots are counted from the upload records, never from counters (`UploadProtocolTest`: uploads wait for a free slot and are told their place; one device cannot take more than its share). The compose file starts Redis with `--appendonly yes`. | Redis restarted under queued jobs; nothing lost | **Not run.** Needs the server. |
| Storage volume full | `UploadProtocolTest`: when the storage cannot be written the device is told to wait. The agent's `uploadQueue.test.ts`: a busy server gives a place in its queue and a time, and the clip waits there and goes on; `ingestSession.test.ts`: the computer waits when its disk has no room. `ServerAlertsTest`: under 10 % free the administrators and the coordinator are told, critical under 5 %, closed when room returns, whether or not a meeting is in progress. | The volume filled on the server; uploads paused; the administrator told | **Not run on the server.** The alert is tested with a server of the test's own. |
| Redis and database under `noeviction` | The compose file starts Redis with `--maxmemory-policy noeviction`, so a write that does not fit fails rather than dropping a queue entry. `ServerAlertsTest`: a Redis that refuses a write is told as critical to the administrators and the coordinator, and closed when it takes writes again. | Memory filled; the write failed loudly; the alert fired | **Not run on the server.** The alert is tested with a server of the test's own. A database that refuses a write cannot record an alert; that failure is loud in the log and in every answer. |
| NAS power loss on UPS battery | Nothing in the repository can stand in for it: the shutdown at low battery is the NAS's own setting, not the installer's (section 6); what the repository holds is `restart: unless-stopped` on every service. | Pulled on battery; the stack returned; offsets resumed | **Not run.** Needs the server and its UPS. |
| Switch reboot | The agent's `offlineQueue.test.ts` (exponential backoff with jitter), `tokenRefresh.test.ts` (waits before trying an unreachable server again), `deviceHeartbeat.test.ts` (a slow server piles nothing up), `apiClient.test.ts` (a request is sent again at most once), `uploadQueue.test.ts` (waits for the server's word). | The switch rebooted under a hundred agents; no request storm on the server's graph | **Not run.** Needs the server and its network. |
| Certificate expired or replaced | The agent's `certificatePin.test.ts` (7): a pinned connection goes through, and only to the server whose certificate the authority issued; an authority that did not issue the server's certificate is refused; the fingerprint prints exactly as the NAS prints it. | The certificate replaced on the server; a hundred agents stopped and showed the screen | **Not run.** Needs the server. |
| NAS clock jumps by one hour | `AuditLogTest` (13): the chain is the sequence and the hash, and verifies whatever the clock says; `AlertsTest`: a rule is told once, raised a level after its time, and closed when it stops being true. | The clock moved an hour ahead and back under writes; `gate1:audit-verify` clean | **Not run.** Needs the server. |
| Agent killed during copy; during tagging | The agent's `ingest.test.ts`: `.part` files are swept and nothing else; `ingestSession.test.ts`: a copy that was being made when the agent stopped is taken as waiting for its card, and what was waiting is found; `tagging.test.ts`: what was typed is kept across a restart, clip by clip. | The agent killed on each of the three systems, during a copy and during a save | **Not run.** Needs the three systems (AT-03). |

## 9. Acceptance catalogue

The reference blueprint lists twenty numbered acceptance items. We keep the idea (numbered, each producing evidence) and define our own list for this architecture.

| # | Item | Evidence |
|---|---|---|
| AT-01 | Install from the offline bundle on the NAS reaches a healthy API and the welcome page | Install log, `/api/health` output |
| AT-02 | Dashboard sign-in over HTTPS with the internal CA in Chrome, Edge, Firefox and Safari | Screenshots |
| AT-03 | Agent onboarding on Windows, macOS and Linux | Screen recordings |
| AT-04 | Card detection across the hardware matrix | Filled matrix form |
| AT-05 | Copy speed at 90 % or more of the card's own sequential read speed on reference equipment | Session log with measured rates |
| AT-06 | Card pulled mid-copy and reinserted resumes with no duplicates | Agent log, server records |
| AT-07 | Card is cleared only after two hashes and the server's confirmation; the camera accepts the card | Video of the test |
| AT-08 | Clearing is refused in each of: one failed file, server down, admin switch off, verified elsewhere | Test report |
| AT-09 | Tagging: Save, next, Back, second revision, template filename, `423` after close | Automated test output |
| AT-10 | Sync: only tagged clips upload; interruption at several points resumes; a corrupted upload is rejected | Test report |
| AT-11 | Oversight numbers equal direct counts from the database; group leaders see only their groups | Automated test output |
| AT-12 | Alerts arrive within 60 s for card overdue, local deletion and sync stuck | Notification timestamps |
| AT-13 | Close-out: sign-offs, exemption, upload as untagged, blocked close. The backup disks: every renamed clip and every clip kept without a name of a full test meeting is on a backup disk with the server's hash; a copy that hashes otherwise never counts; a lost disk counts for nothing until read back; the team's report, the leaders' summary and the close-out board equal the records | Automated test output (a day simulated, green in CI); the backup drill of section 5, with the disks listed by hand; the downloaded record |
| AT-14 | Broadcast: search, preview through the proxy, bulk download with manifest and audit rows | Screenshots, `download_events` rows |
| AT-15 | Every endpoint × every role returns the expected status | Route × role report from CI |
| AT-16 | Audit chain verifies; `UPDATE` and `DELETE` on `audit_logs` are rejected | Query output |
| AT-17 | Database restored from the latest dump on scratch hardware within the RTO | Timed drill record |
| AT-18 | Failure drills of section 8.5 | Drill log |
| AT-19 | Load targets met | Load report |
| AT-20 | On-site UAT with editors and group leaders using test recordings; sign-off sheet | Signed sheet |

**No phase gate is passed without its evidence attached to the release note.** A drill that was not run is reported as not run.

## 10. UAT scenarios (Phase 7, on site)

Borrowed in shape from the reference UAT checklist, rewritten for this architecture.

| Area | Scenario |
|---|---|
| Onboarding | A new editor installs from the welcome page and reaches "Insert an SD card" unaided, on each system |
| Intake | Card in → popup → copy → clear prompt → card back in the camera, timed |
| Problems | Unreadable card; card pulled early; low disk; card already copied by another editor |
| Tagging | Twenty clips tagged while listening; one corrected through Back; one discarded with a reason |
| Oversight | Leader finds an overdue card, an editor with undecided clips and a failed sync from the board alone |
| Close-out | Meeting ends with two editors unfinished; leader signs off one, admin exempts the other |
| Broadcast | Find flagged clips of one region, preview, download with checksums |
| Recovery | NAS restarted during all of the above; work continues and catches up |

The scenarios of the work packages built since (Phases 2 to 6), for the same sheet. Each names who does it, what they should see, and what is written down as evidence.

| Area | Scenario | Who | Evidence |
|---|---|---|---|
| Trust | A new editor installs the app; it shows a fingerprint; it is compared with the welcome page's, letter by letter, and only then is anything sent | An editor, a group leader | Screen recording; the two fingerprints written side by side |
| The second copy | The backup team registers two disks, brings them round at the set times; at each desk the app asks for the disk to be marked, copies the round's clips, reads them back; the report says what is on a disk and what is not | Backup lead, two editors | The report before and after each round; the per-editor lines |
| A lost disk | One disk is marked lost: its copies count for nothing, its editors are given another; found and plugged in, it is read back and counts again | Backup lead | The page's words at each step |
| The clearing switch | An administrator switches clearing off on Data protection; an editor's app is refused and says an administrator did it; on again, the card clears when every clip is safe | An administrator, an editor | The audit rows; the app's words |
| Close-out | Two editors unfinished: a leader signs off one group; an administrator exempts one editor with a reason; the close is refused while a reason stands and says which; then it closes | Coordinator, a group leader, an administrator | The close-out board at each step; the download of the record |
| Local cleanup | After the close, the plan for a computer is read; a clip on the server and on a disk goes to *Gate 1 Trash* and is purged after the set days; a clip not on a disk stays; a hold keeps everything until released | An administrator, an editor | The board per meeting and per computer; the trash folder's contents |
| Removal | One administrator asks for a clip by tag with a reason; the same administrator tries to approve and is refused; a second approves; the clip is gone from every list and its copies on the computer go at once; its copy on a disk is erased when the disk is next plugged in | Two administrators, the backup team | The request's page at each step; the audit rows |
| Retention | The report lists a closed meeting; an administrator changes the days and the list follows; archiving is refused with every reason until none stands; then it is marked, and the backup team sees it on their tab | An administrator, the backup team | The report at each step; the notification of the clock |
| Broadcast | A clip with consent *no* is not found by broadcast; one flagged by staff is listed first; the download comes with a manifest and checksums, and a row is written for each | A person of broadcast, QA | The manifest; the `download_events` rows |
| A nudge | A leader nudges an editor from the board; the editor's Today says *a nudge from your leader* and names the clips | A group leader, an editor | Screen recordings of both |

**AT-20 is signed by the editors and the group leaders who did these**, on test recordings, with the sheet naming the date, the build and the server. None of these has been run on site: they wait for the server (1.7) and for the editors (7.4).
