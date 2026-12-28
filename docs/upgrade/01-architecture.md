# 01 — Target architecture

## 1. Constraints that shape the design

| Constraint | Consequence |
|---|---|
| 100+ editors on personal machines, mixed Windows/macOS/Linux | Self-service install; no shares to mount; no hand setup on laptops |
| Cards must return to cameras immediately after copying | Card clearing depends on the local verified copy only |
| Only renamed clips are synchronized | The NAS holds selected footage; upload volume is a fraction of ingest |
| No internet can be assumed | Server, auth, time sync and updates all live on the LAN |
| Footage is sensitive personal data | No plaintext credentials on laptops, revocable sessions, audit everything, nothing on the NAS is ever deleted by an editor |
| One NAS device | It is the server, the database host and the storage; it needs a UPS and a restore path |
| The second copy of every renamed clip is made at the editor's desk, on the backup team's disks | Nothing copies masters over the LAN: the agent copies from its own local file onto a registered disk, the server keeps the record and counts a copy only by its hash (07, 6.3) |

## 2. Logical architecture

```
 Camera SD cards
        │  (card reader)
 Editor personal machine ── Gate 1 agent (Electron)
   copy + hash + verify     tag while listening      upload renamed clips
   clear card               local drafts               resume + retry
   second copy onto the backup team's disk, at the desk, by rounds
        │                                                          │
        │  HTTPS (bearer session, device-bound)                    │ chunked upload
        ▼                                                          ▼
┌──────────────────────────── NAS at the venue ───────────────────────────────┐
│ Caddy (TLS, reverse proxy, welcome/setup page)                              │
│   ├─ web dashboard (static, built into the image)                           │
│   ├─ nginx ─ PHP-FPM (Laravel API)                                          │
│   │      pools: www (API) · uploads (streaming)                              │
│   ├─ PostgreSQL (metadata only)      Redis (cache, queues, rate limits)      │
│   ├─ queue workers (ffmpeg: probe, thumbnail, proxy)                         │
│   ├─ scheduler (SLA timers, close-out, local cleanup, retention)            │
│   └─ storage volume                                                           │
│        masters/<meeting>/<editor-id>/   (renamed clips only)                 │
│        landing/   (incoming .part files)                                     │
│        proxies/  thumbs/                                                     │
│   └─ USB drive (the database dumps)                                          │

└──────────────────────────────────────────────────────────────────────────────┘
        │  HTTPS
 Browsers on admin / leader / QA / backup / Broadcast machines
```

## 3. Component responsibilities

### 3.1 Editor agent (Electron, TypeScript)

| Responsibility | Where |
|---|---|
| Onboarding wizard: server address, sign-in, working folder, device enrolment | `core/config`, `core/device`, `renderer/OnboardingPage` |
| Detect removable cards on three operating systems | `core/drives` |
| Identify cards by volume ID and label; custody events | `core/cards` |
| Copy with hashing, verify, resume, progress | `core/ingest` |
| Clear the card safely | `core/ingest/clearCard` |
| Tag while listening; rename; drafts; revisions | `core/tagging` |
| Upload renamed clips with resume and throttling | `core/sync` |
| The second copy: a backup disk plugged in is known by its marker (or marked once with a lead's code), read back when due, takes what is new of this editor's clips, each file copied and checked against the server's hash, every step reported | `core/backup` |
| Detect manual copies and local deletions | `core/observe` |
| Clean this computer after a meeting closes, by the server's plan only: a copy to the managed trash on the same volume, purged after its days, put back at the server's word; a removal's copy purged at once | `core/cleanup` |
| Local audit log and durable queue for server reports | `core/util` (existing) |

The agent never touches the NAS filesystem and never holds NAS credentials.

### 3.2 Server (Laravel on the NAS)

| Responsibility | Where |
|---|---|
| Auth, sessions, device enrolment, roles | existing auth + `EnsureAccountActive`, `AgentDevice` middleware |
| Clip records: copy state, tag state, sync state | `media` table (extended) |
| Upload protocol with fair scheduling and priority lanes | `Agent\UploadController`, `UploadService` |
| Storage paths, atomic writes, NAS folder creation | `MediaStorageService` |
| Media jobs: probe, thumbnail, proxy | `app/Jobs`, `FfmpegService` |
| Signed, expiring download and stream URLs | `MediaStreamController` |
| Oversight aggregates | `OversightService` |
| The backup disks: one registry, the plan for a desk, runs and copies counted by hash, the read-back, lost, found, retired, the rounds of the day, the team's report and the leaders' summary | `BackupService`, `BackupDisksController`, `gate1:backup` |
| The local cleanup after a meeting closes: the policy, what a computer may clean and when (a clip somebody kept only when it is on the server and on a disk with the server's hash), the record of every copy, the board, hold and start, the clock's two words | `CleanupPolicy`, `CleanupService`, `CleanupController`, `gate1:cleanup` |
| The removal requests: a reason by one administrator, the approval of a second, the job that removes the master, the preview and the picture, the clip removed from every list and count, the copies on disks asked to be erased | `RemovalService`, `RemovalRequestController`, `RemoveStoredClips` |
| The retention report: what each closed meeting keeps and whether it may be archived, the days an administrator sets, archiving as a record, the clock's word; nothing moved | `RetentionService`, `RetentionController`, `gate1:retention` |
| Notifications, alerts, SLA timers | `NotificationService`, scheduler commands |
| Audit (append-only, hash-chained) | `AuditLog::log` |

### 3.3 Web dashboard (React)

Existing pages stay. New: **Oversight** (live board), **Broadcast library**, **Close-out**, **Backup** (the backup team's dashboard, in place of the old Backups page; 07, 6.3). Fixed: the crashes and contract mismatches listed in the delivery plan.

### 3.4 Mobile (Expo)

Frozen. It builds and runs no new work. Revisited after the pilot.

## 4. What crosses the LAN, and when

| Traffic | When | Volume |
|---|---|---|
| Card seen, clip records, copy confirmations, custody events | During copy | Kilobytes |
| Tag saved, revision, discard | During tagging | Kilobytes |
| Clip upload | Only after a clip is renamed | The clip size |
| Heartbeat (device status, disk, counts) | Every 30 s | Bytes |
| Oversight polling | Every 10 s per open board | Kilobytes |
| A backup disk seen or marked, the plan for the desk, a run's copies with their hashes, a read-back | While a backup disk is at a desk | Kilobytes; the files themselves never cross the LAN |
| Proxy / original downloads | When someone previews or downloads | Proxy or original size |

A clip that is copied and never renamed never crosses the LAN. Uploads are therefore a fraction of ingest and are scheduled, not competing with copying.

## 5. Network

- **Wired gigabit to editors**, 10GbE uplink from the switch to the NAS. Wi-Fi is for dashboards only.
- **HTTPS everywhere.** Caddy terminates TLS with an internal certificate authority. On first connection the agent shows the authority's fingerprint, the editor confirms it once, and from then on the agent trusts only certificates issued by that authority. The server certificate can be renewed without breaking agents. Browser users install the root certificate once from the welcome page.
- **Time sync.** With no internet the NAS serves time (NTP) to the LAN. Retention dates, SLA timers and audit ordering depend on it.
- **One entry point.** Only Caddy exposes ports. Laravel trusts proxy headers from the container network, so audit logs record real client IPs and rate limits work per device.

## 6. Storage layout on the NAS

| Path | Purpose | Written by |
|---|---|---|
| `masters/<meeting-code>/<editor-id>/<filename>` | Verified masters of renamed clips | Server, after upload verification |
| `landing/<upload-id>.part` | In-progress uploads | Server, while chunks arrive |
| `proxies/<meeting-code>/<media-id>.mp4` | 480p H.264 previews | Worker |
| `thumbs/<media-id>.jpg` | Thumbnails | Worker |
| `db-backups/` | Nightly `pg_dump` and settings | Scheduler |

Rules:
- A master is never modified or deleted by any editor or leader. Renaming a clip renames the NAS file in place; the bytes are not re-uploaded.
- If the NAS has an NVMe volume, `landing/` lives there and a background mover places verified files into `masters/`.
- NAS snapshots (Btrfs or ZFS) run hourly during a meeting.

## 7. Capacity model

The server absorbs **renamed** clips, so the sizing question is upload volume, not ingest volume.

| Quantity | Formula | Default planning value |
|---|---|---|
| Daily ingest | cameras × hours/day × GB per camera-hour | 20 × 5 × 45 ≈ 4.5 TB |
| Daily upload | ingest × share renamed | 60 % → 2.7 TB |
| Average upload rate | upload ÷ working seconds | 2.7 TB ÷ 43,200 s ≈ 62 MB/s |
| Burst | editors starting uploads at once | Absorbed by scheduler and landing disk |

On 1 GbE (≈110 MB/s) the default load uses more than half the link on average and degrades under bursts. On 10GbE it has about 15× headroom. **10GbE on the NAS is the recommendation.**

Upload scheduling (software):
1. A fixed number of upload slots (default 8). Others wait with a visible position and ETA.
2. A per-editor bandwidth cap (default 60 MB/s) so one editor cannot take the link.
3. Priority lanes: clips flagged for Broadcast first, then renamed clips, oldest first.
4. A reserved share for dashboards and playback; downloads are served by nginx directly and never pass through PHP.

## 8. Degraded modes

| Condition | Behaviour |
|---|---|
| NAS storage unreachable (share unmounted, disk full) | Uploads pause; clips stay `queued`; the editor sees "syncing paused"; admins get an alert. Copy and tag continue. |
| Server process down | Agent keeps copying and tagging locally; every server report is queued durably and replayed idempotently on return. Card clearing still works because it depends on the local copy. |
| Editor machine offline | Work continues locally; the board shows the editor as stale after 90 s. |
| Power loss mid-copy | Only `.part` files exist; they are swept on restart and the copy restarts for that file. |
| Power loss on the NAS | UPS plus database WAL; uploads resume from the stored offset. |
| Lost editor laptop | Admin revokes the device. The board lists which of its clips were not yet synced. |
| Lost backup disk | Marked lost by a backup lead or an administrator: from that moment nothing on it counts as a copy, the editors whose clips were on it are shown without a disk to bring, and the dashboard says to assign another. Found, it is read back before anything more goes onto it, and what matched counts again (02, section 4.8). |

## 9. What this architecture removes

| Removed | Replaced by | Why |
|---|---|---|
| Stream tunnel service, agent poll loop, `AgentStreamController`, `MediaProxyController` | Server-served proxies and originals | Removes the poll storm, rate-limit collision, header passthrough risk and an undeployable service |
| `desktop-agent/` (v1) | `desktop-agent/` (renamed from v2) | v1 has a remote-code-execution weakness and is dead |
| Work allocation module | Nothing | Written against columns that do not exist; no working UI |
| Two drive registries (`backup_disks`, `backup_drives`) | One `backup_drives` table | One source of truth |
| Push notifications via legacy FCM | In-app notifications stored on the server | Legacy API is shut down; push needs internet |
| `keytar` native dependency | Electron `safeStorage` | Unreliable on Linux; one less native module |

## 10. After the pilot (not in this plan)

App-level encryption of local copies with meeting lock; mobile companion; signed auto-update; two-factor for admins; optional tagging suggestions; historical drive import.
