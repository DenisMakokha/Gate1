# Gate 1 on its own server: the runbook

### Version 2.1, 31 December 2026

This is the operator's book: what to run, in which order, and what to look at
when something is wrong. The scripts it names are in [`deploy/nas/`](../deploy/nas/),
and their own README, [`deploy/nas/README.md`](../deploy/nas/README.md), says what
each does in detail. The plan behind them is in
[`docs/upgrade/06-infrastructure-security-testing.md`](upgrade/06-infrastructure-security-testing.md),
sections 3 to 6. Where a step below is proven by a run of CI, it says so; where
it has only ever been done on a generic machine and not on the real server, it
says that too.

Gate 1 is one Docker image, run as five services (the API, two queue workers,
the clock, and the web server with PHP), beside PostgreSQL, Redis and the Caddy
reverse proxy. Only ports 80 and 443 are open, and only by the reverse proxy —
or two others where the NAS's own system keeps those, as a Synology's does
(section 3, *On a Synology NAS*). The server needs no internet. Nothing is
installed by hand: a **release bundle** carries the four images and the stack's
files, and the scripts do the rest.

---

## 1. Before the first installation

| What | How much | Why |
|---|---|---|
| Linux, Docker Engine with its compose plugin, `openssl` | — | The scripts check for them and stop without them |
| Processors and memory | 4 and 8 GB at the least; 16 GB for a meeting | Previews are made while editors upload |
| Room for the masters | A few terabytes for a meeting day | The masters and the landing folder live on this machine |
| Room for the database copies | Tens of gigabytes | The newest thirty copies are kept |
| An unbroken supply (a UPS) for the server and the main switch | — | The NAS shuts down cleanly at low battery; the stack returns by itself |
| A name for the server on the network, and its address | e.g. `gate1.local`, `192.168.1.50` | The certificate is made for them |
| On a Synology: Container Manager, and SSH | Package Center; Control Panel → Terminal & SNMP | They are Docker and the shell the scripts need; DSM does not install them as it comes (section 3) |

The server's clock must be right. The audit log chains entries in the order
they are written, and every alert rule counts minutes.

---

## 2. Make a release bundle

On any machine with internet and Docker, from the repository root:

```bash
docker build --file backend/Dockerfile --tag gate1-app:<version> .
docker pull caddy:2-alpine
docker pull postgres:15-alpine
docker pull redis:7-alpine
deploy/nas/bundle.sh <version>            # → gate1-release-<version>.tar.gz
```

`<version>` is the commit the image was built from. The bundle holds the four
images, the stack's files, the scripts, the welcome page with its stylesheet
and script, the manuals (this guide and the six training manuals, made into
pages of the welcome page from the documents of this commit; Node.js is needed
on the machine that makes the bundle, and without it the welcome page leaves
out its Manuals part), `VERSION` and `SHA256SUMS`, which covers every file of
the bundle. CI builds the image on every push and scans it (section 9 below).

A bundle need not be made by hand. On every push, CI's `install` job makes one
for a 64-bit x86 server (as the Synology DS723+ is), installs from it, and
rehearses on it; when all of that passes, the bundle is kept with the run for
two weeks, under the job's artifacts, as `gate1-release-ci-<run number>`. It
is the very bundle that was installed and rehearsed, so nothing is built on
the NAS: download it (`gh run download <run id> -n gate1-release-ci-<number>`
on a machine with the GitHub command line, or from the run's page), and carry
it to the server with the `SHA256SUMS` inside it.

Carry the bundle to the server by hand, with its `SHA256SUMS`.

---

## 3. Install, the first time

```bash
tar xzf gate1-release-<version>.tar.gz
cd <the folder where it was unpacked>
sha256sum -c SHA256SUMS                    # everything arrived whole
sudo ./install.sh
```

Without questions, for a test or a scripted installation:

```bash
sudo env GATE1_SITE=gate1.local GATE1_ADDRESS=192.168.1.50 \
  GATE1_ADMIN_NAME="Name" GATE1_ADMIN_EMAIL=who@example.org ./install.sh
```

Leave `GATE1_ADMIN_PASSWORD` out unless the machine is thrown away afterwards:
what is typed on a command line stays in the shell's history. Without it the
installer makes one up and prints it **once**.

In order, `install.sh` loads the bundle's images into Docker when the server
has none of them; writes `.env` with a secret for each of `APP_KEY`,
`JWT_SECRET`, `POSTGRES_PASSWORD` and `REDIS_PASSWORD` (an existing `.env` is
kept); checks the server, and that the volume of every folder is on it; makes
the folders and gives each to the service that writes in it; makes **Gate 1 CA**, the certificate authority (10 years), and the
server certificate it signs (2 years); prints two fingerprints; starts the
stack, waits until it is healthy, runs the migrations and the role seeder, and
caches the configuration and the routes; and creates the first administrator.

**Write the two fingerprints down before the window closes.** Every device will
compare one of them:

```
Authority's certificate: 60:42:79:33:…:2F      (what a device shows on installation)
Authority's public key:   sha256/SpoBwa3Ne89Z…  (what the app for computers asks people to compare)
```

*Proven:* CI's `install` job does all of this on every push, on a generic Linux
machine from which the images are taken away first, so the bundle's are
loaded as on a new server (until 31 December 2026 the installer only looked
for the image, and CI's machine still had the ones it had built: the real NAS
showed it), and signs in as the first administrator over HTTPS.
*Not proven:* the real NAS — its Docker, its volumes, its permissions. That is
the cutover rehearsal, work package 1.7.

`install.sh` can be run again at any time: it keeps what exists.

### On a Synology NAS

A Synology is the server the venue has (a DS723+ was looked at on 31 December
2026, read-only, and nothing on it was changed; what follows is what the look
found). Its DiskStation Manager (DSM) does three things differently from a
generic Linux machine, and the scripts are written for them:

1. **Docker is not installed as it comes.** Open **Package Center**, find
   **Container Manager** and install it (free; it is Docker Engine with the
   compose plugin, and the installer's `need_docker` check is content with it).
2. **SSH is off.** Open **Control Panel → Terminal & SNMP**, tick **Enable SSH
   service** (the port stays 22), and Apply. The scripts are run over SSH with
   `sudo`, by an account of the *administrators* group. Turn SSH off again
   after the installation if nobody is to use the shell; the stack does not
   need it.
3. **DSM keeps ports 80 and 443 for itself**, so no container can have them.
   The server is reached on other ports, and the port is part of its address.

What is different in the installation:

- **The ports.** `install.sh` finds that it is on a Synology and, with a fresh
  settings file, writes `GATE1_HTTP_PORT=8080` and `GATE1_HTTPS_PORT=8443` of
  its own (other numbers may be given: `GATE1_HTTP_PORT=… GATE1_HTTPS_PORT=…`
  on the command line). With a settings file that names 80 or 443 it stops
  before anything is made, and says why. People then reach the server at
  `https://<name>:8443`, and the welcome page shows that address with its
  port; the agent takes it as it is (a port is allowed in its address), and
  the invitation links the server sends carry the port too. Should DSM's
  firewall be on, the two ports are allowed in it (Control Panel → Security →
  Firewall → Edit Rules).
- **The folders.** As it came, the NAS has one volume, `/volume1`, and the
  settings put every folder on it (`/volume1/gate1/…`). With an NVMe volume
  made in Storage Manager, put landing, proxies and thumbs on it (the work in
  progress, which is hard on a disk); the comments in `.env.example` say how.
  `install.sh` refuses a path whose volume is not on the server — on any
  server, not only a Synology — for it would otherwise be made on the system
  disk, which is small and where the footage must not go.
- **The preview workers' cap.** The compose file caps the two preview workers
  at `GATE1_MEDIA_CPUS` processors so the API keeps its share, but DSM's
  kernel has no CPU quota and Docker refuses a cap there (the real NAS showed
  it on 31 December 2026: the stack stopped being made at that service).
  `install.sh` sets `GATE1_MEDIA_CPUS=0` (no cap) on a Synology, and the
  workers run at a lower priority instead (`nice`), which every kernel has:
  they use what is spare and give way to the API.
- **The rehearsal** (section 9) needs `jq` and `ffmpeg`. The DS723+ looked at
  had both in `/usr/bin`, but DSM's ffmpeg is Synology's own trimmed build: it
  decodes and has no x264 or aac encoder, so it cannot make the rehearsal's
  clips (shown on 31 December 2026). The rehearsal therefore takes a tool from
  the host only when it can do the work, and otherwise from the server's own
  image, each call a container of a moment; it says so when it does.
- **The name.** DSM announces the NAS on the network by its own name
  (`<server name>.local`, found from a Mac on the network for the DS723+), and
  it takes its address from the router by DHCP as it comes: give it a
  reservation so the address does not change, or a fixed address.

So, on a Synology, the installation is (the bundle is carried to the server
with File Station, or with `scp` from a computer; the folders of the stack are
root's, as on any server):

```bash
ssh <administrator>@<the server>           # the shell DSM opens once SSH is on
sudo -i
mkdir -p /volume1/gate1/stack
tar xzf <where the bundle was carried>/gate1-release-<version>.tar.gz -C /volume1/gate1/stack
cd /volume1/gate1/stack
sha256sum -c SHA256SUMS                    # everything arrived whole
env GATE1_SITE=<server name>.local GATE1_ADDRESS=<its address> \
  GATE1_ADMIN_NAME="Name" GATE1_ADMIN_EMAIL=who@example.org ./install.sh
```

and the last lines say the address with its port: `https://<server
name>.local:8443/dashboard/`.

*Proven:* on every push, CI's `install` job runs the installer as on a
Synology (a file stands in for DSM's own): the settings that name 80 and 443
are refused, a fresh settings file is given 8080 and 8443 and no cap on the
preview workers, the server answers
on 8443 and its plain-HTTP redirect names the port, the rehearsal runs there
with the host's `jq` and `ffmpeg` taken out of its way, and a path under a
volume that is not on the machine is refused before a folder is made.
*Proven since, on the NAS itself (31 December 2026):* Container Manager's
Docker (24.0.2, Compose 2.20.1) started the stack; DSM's own hold on 80 and
443 left ours on 8080 and 8443; the folders took the image's owners under
`sudo`; the rehearsal ran there with the image's ffmpeg, twenty clips end to
end and every role's journey. *Not proven:* the rollback on the real server,
the hundred, the other devices of the network, and a meeting's load (the
DS723+ made the twenty clips in 200 s where CI's machine takes 40, and stored
them at 7 MB per second; D-32 in `08`).

---

## 4. Have people trust the server

The server issues its own certificates, so the first visit shows a warning.
That is by design: nothing and nobody outside the network is involved.

### The server's name on the network

What people type to reach the server is decided once, here, before the first
person opens it. The certificate `install.sh` makes covers three things at
once: the name in `GATE1_SITE` (the default, `gate1.local`), `localhost`, and
the server's address (`GATE1_ADDRESS`, or the one `install.sh` finds on its
own). So every one of them is trusted; what remains is for the network to
answer for the name.

1. **A fixed address.** Give the server a fixed address, or a reservation by
   which it always gets the same one (the router's DHCP reservations), and
   name it at the installation: `GATE1_ADDRESS=192.168.1.50`. The welcome page
   shows the address it was opened at, with a Copy button, and that address
   works on every device with nothing else done. It is the way that cannot
   fail, and the one for phones where no name does. (Until 31 December 2026
   the reverse proxy answered by name only, and the handshake failed by
   address; the real NAS showed it, and the proxy now answers by both.)
2. **The name, `gate1.local`, for people rather than numbers.** A name ending
   in `.local` is answered by mDNS (Bonjour), not by the network's DNS alone;
   devices differ in what they ask: Apple's ask mDNS only, Windows and Linux
   ask mDNS first and the network's DNS after, Android phones ask the network's
   DNS. So that every device finds the name, do both, or use the address:
   - **The server announces itself.** Set the server's own name to `gate1`:
      the NAS systems that run mDNS answer `gate1.local` on their own. A
      Synology does: DSM 7.3.2 answered `Menengai9.local` for the DS723+
      looked at on 31 December 2026, from a Mac on the network, with
      nothing switched on by hand (Control Panel → File Services →
      Advanced has the setting). The server's own name is what it
      announces, so there it is `<server name>.local`, and the installation
      names it: `GATE1_SITE=<server name>.local`.
   - **The router's local DNS.** A host entry, `gate1.local` pointing at the
      server's address. Where the network prefers another ending
      (`gate1.lan`), install with `GATE1_SITE=gate1.lan`, so that the
      certificate covers that name too.
   - **The `hosts` file** of a computer that finds neither: one line, the
      server's address and `gate1.local` (Windows,
      `C:\Windows\System32\drivers\etc\hosts`; macOS and Linux,
      `/etc/hosts`). It needs an administrator of that computer, and it is not
      possible on a phone.
3. **Say it once, on the welcome page.** Each person opens the server at the
   address or the name that works in your network, and copies it from there
   into the app, which asks for it the first time it starts.

### The certificate

1. Open `https://<the server>/`. The welcome page offers **Save the server's
   certificate** and shows the fingerprint, with steps for Windows, macOS,
   iPhone and iPad, Android, and Ubuntu and other Linux.
2. Install that certificate once on each device. The warning goes away.
3. The app for computers shows a fingerprint the first time it starts. It must
   be the one on the welcome page; if it is not, the person stops and tells the
   coordinator. Nothing is sent to a server whose fingerprint is not the one
   pinned (`certificatePin.test.ts`).

The authority is made once. Renewing the server certificate does not change it,
so devices keep trusting the server. If the authority itself ever has to be
replaced, every device must trust the new one: that is a security event, not
maintenance.

---

## 5. Bring a new release

```bash
mkdir -p /tmp/gate1-next && tar xzf gate1-release-<version>.tar.gz -C /tmp/gate1-next
cd <the folder where Gate 1 is installed>
sudo ./upgrade.sh /tmp/gate1-next
```

`upgrade.sh` loads the images, **saves a copy of the database and of the
settings**, starts the new version, runs the migrations and caches again. If
the new version does not answer, or its migrations fail, the previous version
is started again and, where the migrations had begun, the database copy is put
back. The previous image stays on the server.

*Proven:* CI runs an upgrade and the return on every push (`install` job).
*Not proven:* on the real server.

Bring a release **between meetings**, never during one: editors' uploads in
progress wait for the server and go on when it is back, but nothing is gained
by asking them to.

---

## 6. Go back

```bash
sudo ./rollback.sh <version>                             # the previous program, the database as it is now
sudo ./rollback.sh <version> --restore-dump <a copy>     # and the database from that copy
```

The first is for a release that misbehaves while the records are sound. The
second replaces everything recorded since the copy was taken — every clip
registered, every tag saved, every audit row — so it is never done without
being asked for. A copy of the database as it was just before is made first.

Before putting a copy back, **make sure the meeting is not in progress**, and
say to the coordinator and the backup team what will be lost: clips the server
has stored since the copy are still in the masters folder, but the server no
longer knows them, and they must be brought in again or removed by hand.

*Proven:* CI runs a rollback with a copy put back on every push.
*Not proven:* on the real server, and within the RTO on scratch hardware
(AT-17).

---

## 7. A copy of the database

```bash
sudo ./backup.sh
```

One `pg_dump` copy and a copy of `.env`, in `GATE1_DB_BACKUP_PATH`, named with
the time, readable by root only. The newest thirty are kept.

| When | What |
|---|---|
| Before every upgrade and rollback | Automatic: `upgrade.sh` and `rollback.sh --restore-dump` make one first |
| Every day of a meeting, after the close-out | By hand, and a copy of that copy taken off the server |
| The masters | Not in a database copy. Their first copy is the server, their second the backup disks of Phase 6 (`06`, section 5); a RAID is not a backup |

To look at a copy: `pg_restore --list <the file>` names what it holds.

---

## 8. The installers of the app

The welcome page's **Get the app for your computer** leads to `/installers/`,
which hands out the app for the three systems. The installers are not in the
release bundle; they have a bundle of their own, made from a run of CI that
passed and brought to the server by hand:

```bash
mkdir -p /tmp/gate1-agent && tar xzf gate1-agent-installers-<version>.tar.gz -C /tmp/gate1-agent
sudo ./publish-installers.sh /tmp/gate1-agent
```

Every file is checked against the bundle's `SHA256SUMS` before anything is
touched. A bundle that does not check out leaves the server as it was, and says
what is wrong with it. `deploy/nas/README.md`, "The installers of the app", has
the whole way, including how to make the bundle before this branch is merged.

Until certificates are bought (an owner's decision), the installers are
unsigned, and the page's steps for opening an unsigned app are part of
installing it.

---

## 9. Before every meeting

Run these the day before, and read what they print:

```bash
docker compose ps                                     # app, worker, worker-media, scheduler, caddy, postgres, redis: all up
docker compose exec -T app php artisan migrate:status # no migration pending
docker compose exec -T app php artisan gate1:audit-verify
sudo ./backup.sh
sudo ./rehearse-uploads.sh --count 20                 # one editor brings twenty clips in end to end
```

`rehearse-uploads.sh` plays one editor's computer against the server, by the
agent's own sequence of calls: clips are made with ffmpeg; a card is seen and
named; its copy is begun with the files on it, and the server makes a record
for each; every file is reported copied with its hash and then named; the
clips go up over HTTPS in pieces; the copy is said to be over; the stack's
workers make the previews; and a QA account watches them back. (Until 31
December 2026 the clips were written into the database instead of being
brought in.) Then every role's journey is walked through the calls the
dashboard's pages make, since the same day: the coordinator's oversight of the
meeting and the closing begun; a group leader's nudge, which reaches the
editor as a notification, and the sign-off; QA's report of an issue and the
QA lead's taking it in hand and resolving it; the backup board, a disk put in
service and the coverage; and the administrator's closing of the meeting.
Where the sign-off is refused (the backup has not come), the administrator
exempts the editor, as in a meeting. It ends with what was measured: how
fast the clips came in, and how long the previews took, and it fails when a
step of any journey fails. What it leaves behind has a name: an event
`REHEARSAL-<time>`, completed when the rehearsal is over (a rehearsal that
fails may leave its own active, and the next one completes it first), a group
and a card `REH-<number>`, a disk `REH-<time>`, and an account of each role,
`rehearsal-<role>-<time>@gate1.local`, nothing else. A meeting that is not a
rehearsal's, active, stops the rehearsal before anything is made: the server
has one active meeting, which it finds by its date, and the rehearsal makes
its own (until 31 December 2026 it wrote a second active one beside the
first, and on the real NAS twenty clips went to the rehearsal before). One account more, `rehearsal-admin-<time>`, is made for the rehearsal
alone and loses its role the moment the rehearsal ends, however it ends;
should the machine stop it outright, take its role away on Users.

The server certificate lives two years. `upgrade.sh` and `install.sh` make a
new one when fewer than 90 days remain; a server that runs two years without
either needs one before the certificate ends.

The rehearsal needs `curl`, `jq`, `openssl` and `ffmpeg`. Where the host has no
`jq` or `ffmpeg` that can do the work (a Synology's ffmpeg is there but encodes
no x264), the rehearsal takes them from
the server's own image, each call a container of a moment, and says so; its
clips are made on the volume where the footage goes, never in the system's
temporary folder, and are gone when it ends.

On the day, the backup team's disks are registered and marked at their desks
(`docs/TRAINING_MANUAL_BACKUP_TEAM.md`), and an administrator has looked at
Data protection once.

---

## 10. When something is wrong

| What you see | Look at | Then |
|---|---|---|
| The dashboard does not answer | `docker compose ps`, then `docker compose logs --tail 100 caddy` and `app` | If `app` is restarting: the `.env`, the database, the masters folder. If the migrations are pending: `php artisan migrate --force` |
| An editor's app says the server is not to be trusted | The fingerprint on the welcome page | The certificate was replaced without the authority. Stop; tell the coordinator; it is a security event |
| Uploads wait and never go on | `docker compose logs --tail 200 app` for `upload` | The landing volume may be full: `df -h` on it. The device is told to wait, nothing is lost; free room or move the landing folder |
| Previews pile up | `docker compose logs --tail 100 worker-media` | The preview worker; restart it: `docker compose restart worker-media` |
| A notification says *Redis refuses writes* | `docker compose exec -T redis redis-cli info memory` | Redis is at its limit under `noeviction`. Nothing queued is lost. Raise `REDIS_MAXMEMORY` in `.env` and restart the stack, between meetings; the clock closes the alert when a write is taken again |
| A notification says *Server space* | `df -h` on the volume of the masters | Under 10 % free, critical under 5 %. Uploads pause when none is. Bring a volume with room, or archive a meeting and take its masters off by hand (Data protection says which may be) |
| An alert was not sent | `docker compose exec -T app php artisan gate1:alerts` (the clock's minute by hand) | Then the settings of the mail on Settings, and **Send a test** |
| Nobody is told by mail (an approval, a refused account, a new password) | `docker compose logs --tail 200 app` for `A letter was not sent` | The server has no mail server set, or the post refused it. The settings of the mail on Settings, and **Send a test**; meanwhile the Approvals page says so, and the forgotten-password page tells the person to ask an administrator |
| The audit chain does not verify | `php artisan gate1:audit-verify` | Nothing was changed by hand: the database refuses it. Keep the output, and the database copy before anything else |
| The clock jumped | `timedatectl` | `php artisan gate1:audit-verify`; the chain is sequence and hash, whatever the clock said |
| A backup disk was lost | Backup page on the dashboard: mark it lost | Its copies count for nothing until it is read back; the editors concerned are told which clips to bring again |
| The installer stops and says *This is a Synology, and its DSM keeps ports … for itself* | `.env`: `GATE1_HTTP_PORT`, `GATE1_HTTPS_PORT` | DSM keeps 80 and 443. Set the two to other ports (8080 and 8443) and run it again; people reach the server at `https://<name>:<port>` |
| The installer stops and says *… is not on this server: /volume… does not exist* | `df -h` | A path in `.env` names a volume that is not on the server (`/volumeNVMe` on a NAS without an NVMe volume). Set the path under a volume that is, or make the volume in Storage Manager first |
| `docker compose up` fails with *port is already allocated* or *address already in use* | `sudo ss -ltnp` for the port | Another service has the port. Name another in `.env` (`GATE1_HTTP_PORT`, `GATE1_HTTPS_PORT`) and run `install.sh` again |

`/api/health` answers without a sign-in and says whether the database and the
cache are reached. Nothing else does.

---

## 11. What is proven, and what is not

| Step | On a generic Linux machine, on every push (CI, job `install`) | On the real server |
|---|---|---|
| The bundle is made and checked | Yes | Yes, 31 December 2026: `ci-166` and `ci-170` carried to the DS723+ and their sums checked there |
| Installed from scratch behind the reverse proxy, the authority made | Yes | Yes, 31 December 2026 (DS723+, Container Manager 24.0.2), after what the day showed, each fixed in the kit: the bundle's images not loaded, the preview workers' cap refused, the address not answered, DSM's ffmpeg, the server not saying its own name |
| The first administrator signs in over HTTPS; the records are verified | Yes | Yes, 31 December 2026: the sign-in from a Mac with Gate 1's certificate; the audit chain verified on the NAS |
| A copy is made; an upgrade and a rollback with the copy put back are run | Yes | The copy and the upgrade (`ci-166` to `ci-170`), 31 December 2026; the rollback not yet on the real server |
| The installer runs a second time and keeps what exists | Yes | Yes, 31 December 2026: a second run kept the settings, the authority and the certificate |
| One editor brings clips in end to end (a hundred with `clips = 100`), then every role's journey on what it made | Yes | Yes with twenty, 31 December 2026: stored in 56 s (7.2 MB/s, two at a time), previews in 22 s, all watched back, 18 steps of the journeys; the hundred not yet |
| The welcome page with its policy, its script as a file, and the seven manuals | Yes | Over HTTPS, 31 December 2026: every file asked for and answered, the installers among them; not yet seen in a browser on a device of the network |
| The server on other ports than 80 and 443, its address, its links and its redirect naming the port | Yes | Yes, 31 December 2026: 8080 and 8443 beside DSM's own 80 and 443, by name and by address |
| As on a Synology: 80 and 443 refused with the reason, a fresh settings file given 8080, 8443 and no cap on the preview workers, the rehearsal through the image's `jq` and `ffmpeg`, a path under a volume that is not there refused | Yes, with a file standing in for DSM's | Yes, the NAS itself, 31 December 2026; a path under a volume that is not there was refused on CI's machine only |
| Every device finds `gate1.local` (mDNS, the router's DNS, the address) | No | A Mac on the network finds `Menengai9.local`; the NAS does not resolve its own name (the rehearsal speaks to it by its address); other devices not yet |
| The image is scanned for known vulnerabilities | Yes | — |
| A restore on scratch hardware within the RTO | No | Not yet (AT-17) |
| A meeting's load | The shape of it, a hundred devices | Not yet (AT-19, `06` section 8.6) |
| The failure drills | The path of each, by tests | Not yet (AT-18, `06` section 8.6) |

A step reported as *not yet* is not a step that fails; it is a step nobody has
run where it matters. The cutover rehearsal (work package 1.7) runs each of
them on the real server with the real disks before the first meeting.
