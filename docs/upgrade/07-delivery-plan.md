# 07 — Delivery plan

## 1. How the work is run

| Item | Rule |
|---|---|
| Repository | This one. Short-lived branches, pull request, green CI, one review, merge to `main` |
| Order | Fix the foundation first, then the NAS, then the editor's path, then oversight, Broadcast and close-out |
| Gates | Each phase ends at a gate. A gate passes only with the evidence listed. A drill that was not run is reported as not run |
| Estimates | Working days for one implementer who knows the code. They exclude waiting for owner decisions and hardware |
| Environments | Development (laptop), lab NAS (the chosen model or any machine running the same stack), production NAS. CI needs internet; releases reach the venue as the offline bundle on a USB stick |
| Scope control | New ideas go to a backlog and are decided at gates. Nothing is inserted into a running phase because a gate failed for a different reason |

**Phases 0.1 to 0.4 ship to the existing server.** The removals in 0.5 and the new agent are released only at the cutover to the NAS (Phase 1.7), because today's playback depends on the tunnel that 0.5 removes.

## 2. Defect backlog from the study

Everything here was re-checked against the code while writing this plan.

| # | Finding | Evidence | Fixed in |
|---|---|---|---|
| 1 | Password reset returns the reset token in its own response: anyone can take over any account by email | `PasswordResetController.php:31-38` | 0.1 |
| 2 | No route checks a role. All 180 routes sit behind sign-in only; the role middleware exists but is never used | `routes/api.php:60`; `Http/Kernel.php:40` | 0.1 |
| 3 | Sign-in checks "active" but not approval; public self-registration gives the editor role when approval is switched off | `AuthController.php:30`; `RegistrationController.php:52-60` | 0.1 |
| 4 | The setup guide documents the admin account with the password `password123`, in a public repository | `PRODUCTION_SETUP.md:514-515`, `602-603` | Owner now; 0.1 |
| 5 | 14 audit calls pass a class name where a user is required, so creating, updating or deleting a camera, every healing-case action and every export fail with a server error | `CameraController.php:107,157,175,188,203`; `ExportController.php:112,158,232,561`; `HealingCaseController.php:70,104,122,140,164` | 0.2 |
| 6 | Work allocation filters on a column that exists only on issues, not on clips | `WorkAllocationController.php:65-339` (`assigned_to`); `create_issues_table.php:32` is its only definition | 0.2 |
| 7 | The agent never refreshes its token. After expiry it returns early from every task and reports nothing, silently | `main.ts:153,401,749,793,1013,1919,2071`; `main.ts:2807-2815` | 0.4 |
| 8 | The single-file sync reads `checksum` without checking that it was sent | `MediaController.php:42` | 0.3 |
| 9 | Batch sync runs one full sync per file inside one request, with no limit and no transaction | `MediaController.php:136-163` | 0.3 |
| 10 | Two drive registries: backups are recorded against `backup_disks`, agents bind drives in `backup_drives`, so coverage can never agree | `BackupController.php:59-124`; `AgentController.php:229`; two migrations | Stop-gap 0.2; unified in 6.3 |
| 11 | The deletion pipeline deletes clips from editors' machines by date, pushed by the server and executed by the agent, with no proof that a verified copy exists elsewhere | `MediaDeletionController.php:162-203`; `ProcessMediaDeletion.php:24-90`; `main.ts:150-270` | Disabled 0.5; rebuilt 6.4, 6.5 |
| 12 | Push notifications use the retired legacy FCM API | `PushNotificationService.php:13,69` | Retired 0.2; replaced 4.3 |
| 13 | One rate limit of 60 requests per minute per user is shared by the editor's agent, the tunnel poll loop and the dashboard | `RouteServiceProvider.php:18` | 0.5, 0.1 |
| 14 | CI has never run (0 runs in the repository's history); the dashboard lockfile is not tracked, so builds are not reproducible | `.github/workflows/`; `git ls-files web-dashboard` | 0.6 |
| 15 | No automated tests of any kind | Repository | 0.7 and every phase |
| 16 | The v1 agent runs with Node integration on and context isolation off, and is still in the repository | `desktop-agent/src/main.js:72-73` | 0.5 |
| 17 | Server address is hard-coded to the cloud and reset to it on start | `main.ts:2287`, `2291-2292`; `core/constants.ts:6` | 0.5 |
| 18 | Windows detection uses `wmic`, which current Windows 11 builds no longer have | `sdDetectorWin.ts:63` | 2.2 |
| 19 | The server image has no ffmpeg, so the server cannot make previews; previews are streamed from agents through a tunnel | `backend/Dockerfile` | 1.1, 1.5 |
| 20 | Redis may evict queued jobs | `docker-compose.yml:57` (`allkeys-lru`) | 1.1 (`noeviction`, 1 GB, in both stacks) |
| 21 | The thumbnail upload records a path but never writes the image, so no thumbnail exists | `MediaController.php:300-307`; `routes/api.php:105` | 1.5 |
| 22 | The agent reads the first four parts of a clip's name, so for every name of two words the stored condition and region are shifted by one; the server stored whatever the agent claimed and never read the name itself | `main.ts:691-707` (before 0.3); `MediaController.php:54` | 0.3 |
| 23 | Recording that a clip was watched, or taken out, fails with a server error: the record is written with columns the audit table does not have | `MediaController.php:384-447` (before 0.5) | 0.5 |
| 24 | The nightly deletion job cannot run on PostgreSQL (a MySQL function), writes its audit record the same wrong way as 23, and ends by calling a notification method that does not exist | `ProcessMediaDeletion.php:33`, `102-109`, `207` | Switched off 0.5; rebuilt 6.4, 6.5 |
| 25 | A deployment kept no copy of the database and removed the server's logs on every run | `.github/workflows/deploy.yml:138-148`; `deploy/before.sh` | 0.5 |
| 26 | Withdrawn. Written down in 1.4 as "nothing scheduled ever ran", on the evidence of the image's supervisor, which starts no scheduler. The stack has a `scheduler` service of its own (`docker-compose.yml`), so the nightly command was started after all. The scheduler program added to the image in 1.4 was removed again in 1.1 | `docker-compose.yml` (`scheduler`) | — |
| 27 | The dashboard's build links its assets from the site root, while the deployment copies it under `/dashboard/`: the page asks for `/assets/…`, where nothing is. The dashboard's routes are at the root as well (`BrowserRouter` without a base) | `web-dashboard/vite.config.js` (no `base`); `.github/workflows/deploy.yml:198-200`; `web-dashboard/src/App.jsx:77` | 1.1 |

### What is sound and kept

- The role model and helpers such as `hasOperationalAccess()`; invitation registration counts its uses.
- Public clip identifiers (`MED-…`) and a PostgreSQL schema that grows by adding columns.
- Queue workers, scheduler, supervisor-based image and a signed release workflow.
- The agent's durable report queue, policy cache, connectivity monitor, audit logger and copy-and-verify pattern in `backupEngine.ts`, which becomes the copy engine.

## 3. Phases and work packages

### Phase 0 — Stabilize and secure (20 days)

| WP | Work | Days |
|---|---|---|
| 0.6 | **CI foundation.** Commit `web-dashboard/package-lock.json`. Add `.github/workflows/ci.yml` (06 section 8.4). Branch protection on `main` | 2 |
| 0.7 | **Test foundation.** PHPUnit on PostgreSQL 15 and Redis in CI; factories and helpers; the route × role harness with the current routes; Vitest for agent and web | 3 |
| 0.1 | **Security hotfixes.** Reset token removed from responses; generic message; sign-in normalises email and refuses unapproved accounts (`EnsureAccountActive`); log-out deny-list; role rules on every route; self-registration requires approval by default; `gate1:admin:create` command with a generated password; the guide no longer prints a password | 3 |
| 0.2 | **Correctness repairs.** The 14 audit calls; remove the work-allocation routes and controller; retire push calls; stop-gap that marks backup coverage as unavailable until 6.3; fix the pages that showed these errors | 4 |
| 0.3 | **Media sync repair.** Safe checksum access; batches of at most 200 files in a transaction with a result per file; duplicates scoped to the meeting | 2 |
| 0.4 | **Agent token refresh.** Refresh at half the token's life; on `401` refresh once and retry; a visible "signed out" state instead of silent stops; tests | 2 |
| 0.8 | **Audit chain.** Migrations 1 and 2 of 02; chain verification command | 1 |
| 0.5 | **Remove unsafe and dead code.** Deletion of clips switched off on server and agent; the unrouted registration method removed; limits per purpose. The tunnel client, poll loop and `ws`, `desktop-agent/` (v1), the folder rename and the hard-coded address are done at 1.7, when playback no longer depends on them (section 8) | 3 |

**Gate 0.** CI green on `main`. The route × role test covers every route. Findings 1 to 15 above are closed or disabled, with tests. The fixes are deployed to the existing server from a database backup, with the rollback recorded.

### Phase 1 — Venue NAS and storage core (17 days)

| WP | Work | Days |
|---|---|---|
| 1.1 | **Image and stack.** Multi-stage `Dockerfile` with the dashboard built in and ffmpeg; `deploy/nas/docker-compose.yml`; nginx changes (06 section 3.4); Redis `noeviction`; `.env.example` | 3 |
| 1.2 | **Install and trust.** Certificate authority, `install.sh`, `upgrade.sh`, `rollback.sh`, release bundle, welcome page | 2 |
| 1.3 | **Schema.** Migrations 3 to 11 of 02; models and their constants; existing clip rows marked `legacy` so they stay out of every count | 2 |
| 1.4 | **Upload protocol.** `Agent\UploadController`, `UploadService` (token, offsets, slots, sweeper), `MediaStorageService` (editor folders, atomic move, `landing/`) | 4 |
| 1.5 | **Media jobs and playback.** `FfmpegService`; probe, thumbnail, proxy jobs; X-Accel downloads; `stream-url`; remove `AgentStreamController`, `MediaProxyController` and the thumbnail stub | 3 |
| 1.6 | **Devices.** `/agent/enrol`, heartbeat, `/agent/config`, `AgentDevice` middleware | 2 |
| 1.7 | **Cutover rehearsal.** Install from the bundle on the lab NAS; restore a dump; point one agent at it; then the production cutover with the 0.5 release | 1 |
| 1.8 | **Design foundations** (08). `design/tokens.json` as the one source; the variables built from it for the dashboard and the agent; Tailwind reading the tokens; the base components with a rendering test each and a contrast test; the developer-only Gallery | 3 |
| 1.9 | **The dashboard's frame** (08 section 11). Layout and navigation per role, sign-in and the error pages in the new look | 4 |

**Gate 1.** AT-01, AT-02, AT-16. Upload protocol tests pass (chunks, offsets, wrong hash, duplicate). One editor uploads 100 clips end to end. Restore drill AT-17 performed once.

### Phase 2 — Onboarding, copy, clear (27 days)

| WP | Work | Days |
|---|---|---|
| 2.1 | **Onboarding.** Wizard, `core/config`, `core/device`, `safeStorage` migration, certificate pinning, single instance, auto-start | 4 |
| 2.2 | **Drives.** `core/drives` for Windows, macOS and Linux; recorded-output fixtures; `wmic` removed | 4 |
| 2.3 | **Cards.** Identity, registry, relink, custody events, camera-folder check | 3 |
| 2.4 | **Copy engine.** `core/ingest`: session, one-pass copy with hashing, verification in parallel, free space, pause and resume, `.part` sweep | 5 |
| 2.5 | **Clear card.** Five checks, file-by-file deletion, report, "safe to remove" | 3 |
| 2.6 | **Packaging.** Installers for three systems, start at login, installers on the welcome page, unsigned-install guide | 3 |
| 2.7 | **Hardware matrix.** Three systems × three card types × two readers; speed measurements; the camera accepts cleared cards | 4 |
| 2.8 | **Agent release** including the code from 0.5 | 1 |
| 2.9 | **The agent's screens in the new look** (08 section 11). Today, Sync, Settings and signed out; the first run is 2.1 | 3 |

**Gate 2.** AT-03 to AT-08 and A-1 to A-10 (04 section 15). Measured copy speed reported. No editor needs a support call to install (tried with three people who were not involved in building it).

If all editors use one operating system, 2.2 and 2.6 lose about 3 days and the other systems move to after the pilot.

**The look** (08 section 11) was not in this plan when it was first counted. 1.8, 1.9 and 2.9 are added above and counted. From Phase 3 on, a page is built in the new look by the package that builds the page; whether the days of Phases 3 to 7 are enough with that included is checked when each phase is studied.

### Phase 3 — Tagging and sync (18 days)

| WP | Work | Days |
|---|---|---|
| 3.1 | **Tag form and revisions.** `tag_form.*` settings, admin editor for option lists, template, migration 12, `/tag`, `/discard`, `/undiscard`, `/renamed` | 3 |
| 3.2 | **Tagging workspace.** `TaggingPage`, player choice, shortcuts, drafts, floating form window, revision-conflict dialog | 5 |
| 3.3 | **Rename.** Local rename, report, NAS rename job for clips already stored | 2 |
| 3.4 | **Sync.** Queue, chunker, token bucket, resume, `429` and `409` handling, badges, `SyncPage` | 4 |
| 3.5 | **Observation.** Manual copies detected and verified; local deletions raise an issue within one minute | 2 |
| 3.6 | **Polish.** Discard flow, Back to an earlier clip, a pass on every label with the people who use it (English only, D-13) | 2 |

**Gate 3.** AT-09, AT-10. Ten clips tagged while listening by three editors who did not build it; their corrections are recorded.

### Phase 4 — Live oversight (12 days)

| WP | Work | Days |
|---|---|---|
| 4.1 | **Service and endpoints.** `OversightService` with the definitions of 05, scoping in the query, 5-second cache, `/oversight/*`, CSV export, the `notifications` table and `NotificationService` a nudge needs | 3 |
| 4.2 | **Board.** Headline, group board, editor board, clip list, nudge, export | 4 |
| 4.3 | **Alerts.** Alert rules, escalation timers (`AlertCommands`) | 2 |
| 4.4 | **Exceptions and badge.** Exceptions panel; the editor's own counts in the agent; `LiveOperations` and `EditorStatus` retired | 2 |

**Gate 4.** AT-11, AT-12. Leaders find an overdue card and a failed sync from the board alone, in a timed exercise.

### Phase 5 — Broadcast library (10 days)

| WP | Work | Days |
|---|---|---|
| 5.1 | **Role and rules.** `broadcast` role, `broadcast.visible_fields`, consent filter | 1 |
| 5.2 | **Search.** `/broadcast/search`, `/broadcast/flagged`, flag and unflag | 2 |
| 5.3 | **Broadcast screen.** Search, results, preview, flagged queue | 3 |
| 5.4 | **Downloads.** Signed URLs, manifest, `download_events` (migration 14), download-complete | 2 |
| 5.5 | **Playback for staff.** Leaders and QA preview through `stream-url` in the existing players | 2 |

**Gate 5.** AT-14. A clip with consent *no* is not found in Broadcast search.

### Phase 6 — Close-out, backup, lifecycle (16 days)

| WP | Work | Days |
|---|---|---|
| 6.1 | **Close-out.** State machine, `meeting_signoffs` (migration 15), `/closeout/*`, close-out page, scheduler commands | 3 |
| 6.2 | **Upload as untagged.** Admin action, `untagged/` storage, block close | 1 |
| 6.3 | **Drives and replicas.** Migrate to one registry (migration 16); agent `backup_station` mode: copies masters for a meeting from the NAS to a USB drive over the LAN, verifies each hash, reports replicas; drive attach, verify and mark-lost; `GET /replicas?event_id=` | 5 |
| 6.4 | **Local cleanup.** After the meeting is closed and a clip is `stored` with one replica, the agent may move the local copy to the trash and purge after 7 days; `cleanup.enabled` setting; `POST /agent/clips/{media}/local-cleanup` report | 4 |
| 6.5 | **Removal requests.** `POST /removal-requests` (reason, clip ids), `POST /removal-requests/{id}/approve` by a second admin, job deletes master and proxy, `removed_from_storage_at` set, audited | 2 |
| 6.6 | **Retention report.** Per-meeting summary and what may be archived | 1 |

**Gate 6.** AT-13. Replicas verified on two drives for a full test meeting. Cleanup never removes a clip without a replica (tested with a missing replica).

### Phase 7 — Hardening and pilot (11 days, then the pilot)

| WP | Work | Days |
|---|---|---|
| 7.1 | **Load and failure drills.** 06 section 8.5; results written into a drill log | 3 |
| 7.2 | **Security review.** Walk S-1 to S-20 of 06; close or accept each finding | 2 |
| 7.3 | **Documentation.** Admin guide, editor guide, coordinator guide, runbook (install, upgrade, rollback, restore) | 3 |
| 7.4 | **Training and UAT.** Scenarios of 06 section 10 with test recordings; AT-20 signed | 3 |

**Gate 7 and the pilot.** AT-01 to AT-20 all have evidence. Pilot: one group for one meeting day, review, then all groups.

### Totals

| Phase | Days | Cumulative |
|---|---|---|
| 0 Stabilize and secure | 20 | 20 |
| 1 Venue NAS and storage core | 24 | 44 |
| 2 Onboarding, copy, clear | 30 | 74 |
| 3 Tagging and sync | 18 | 92 |
| 4 Live oversight | 12 | 104 |
| 5 Broadcast library | 10 | 114 |
| 6 Close-out, backup, lifecycle | 16 | 130 |
| 7 Hardening and pilot | 11 | 141 |

About **141 working days: seven months for one implementer.** With two (one on server and infrastructure, one on the agent) the agent work of 0.4, 0.5 and 2.1 to 2.3 runs in parallel with Phase 1, and the total is about **four and a half to five months**.

The editor's complete path (card in to synced) exists at the end of Phase 3: about week 18 alone, or week 12 with two.

## 4. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The chosen NAS cannot run the stack well (no Docker, weak CPU, 1 GbE only) | Medium | High | Requirement checklist in 06 section 2, confirmed before Phase 1. Fallback: a small server next to the NAS |
| Copying is slower than hoped (USB 2.0 readers, UHS-I cards) | High | Medium | Measured early in 2.7; UHS-II readers bought; measured rates shown to admins |
| Unsigned installers confuse editors | High if no certificates | Medium | Certificates (owner input 6); otherwise a one-page guide and an install session |
| Camera codecs do not play in the built-in player | Depends on cameras | Medium | Camera input before Phase 3; system-player path exists |
| Editors' machines are old, on hard disks, or without admin rights | Medium | Medium | Per-user installer; upload rules adapt to disk type; devices flagged to admins |
| Scope grows from the reference documents | High | High | Non-goals in the index; decisions only at gates |
| One implementer | Medium | High | Second implementer; small pull requests; the plan as the shared map |
| Legal review is late | Medium | High (blocks real footage) | Start now (owner input 11) |
| The existing cloud system is in use during the upgrade | Medium | Medium | 0.1 to 0.4 deployed with a backup and rollback; cutover date agreed |
| Power or network is unstable at the venue | Medium | High | UPS, wired editors, degraded modes in 01 section 8 |

## 5. Definition of done, for every work package

1. Merged through a pull request with green CI.
2. Tests for the new behaviour, and the route × role matrix updated for any new endpoint.
3. `02` and `03` updated if a column or an endpoint changed.
4. No person names or conditions in logs.
5. One line in the release note.

## 6. Owner inputs and what they block

| Input (index section 6) | Blocks |
|---|---|
| 1 NAS and switches | 1.1 sizing, 1.7, AT-19 |
| 2 Cameras and card types | 2.7, 3.2 (player), 7.4 |
| 3 Editors' machines and disks | 2.1, 3.4 |
| 4 TLS approach | 1.2, 2.1 |
| 5 Filename convention | 3.1 |
| 6 Signing certificates | 2.6 |
| 7 Card labelling | 2.3 |
| 8 Policy values | 4.3, 6.1, 6.4 |
| 9 Pilot date and venue | Phase 7 |
| 10 Repository private; admin password changed | Now; 0.1 |
| 11 Legal review | AT-20 with real footage |
| 12 Fate of the cloud instance | Where 0.1 to 0.4 are deployed; 1.7 |

## 7. The first ten working days after approval

| Days | Work |
|---|---|
| 1–2 | 0.6: lockfile committed, `ci.yml` running on the repository, branch protection on |
| 3–5 | 0.7: tests run in CI with PostgreSQL and Redis; first route × role report for the current 180 routes |
| 6–8 | 0.1: reset-token fix, approval check, role rules on every route, admin command, guide corrected; deployed from a backup |
| 9–10 | 0.8 and the start of 0.2: audit chain; the first audit call sites repaired with tests |

At the end of those ten days the account-takeover path is closed, every route has a role rule that is tested, and CI is real.

## 8. What Phase 0 changed as it was implemented

Recorded so the next phase starts from what is true, not from what was planned.

| Where | What was decided, and why |
|---|---|
| 0.3 | The server reads a clip's details from its file name (`App\Support\ClipName`) with the rule the agent's own rename guidance already used: the last three parts are age, condition and region, the name is the rest. The agent's `parsed_metadata` is still accepted and no longer decides anything. A batch is one transaction with a savepoint per file, so one bad record cannot hold back the others; each result says whether the server has the file on record. `gate1:media:reparse` corrects clips indexed before this (dry run by default). |
| 0.4 | `/auth/refresh` is public with a limit of its own, because a token that has run out must be able to reach it. The library allows a token to be replaced for two weeks from the moment of signing in; after that the person signs in again. An account that was switched off cannot renew. Agent and dashboard replace the token at half its life and once more after a `401`. Only the server refusing the token or the account signs the person out; being offline does not. The agent keeps the reason and shows it on its sign-in page. |
| 0.5 | Split in two. What is safe next to Phase 0 on the existing server is done: deletion switched off behind `MEDIA_DELETION_ENABLED` (default off), on the server and in the agent; the nightly job made correct for when it is rebuilt. The tunnel, the v1 agent folder, the rename and the agent's fixed address are **not** done now: watching a clip in today's dashboard depends on the tunnel, so removing it before the NAS can serve clips would break playback in production. They belong to 1.7 and 2.x, where 04 already places them. |
| 0.5 | Every deployment now saves a copy of the database first and stops if it cannot; logs, the saved copies and the settings file are no longer removed by the file sync. |
| 0.6 | The first CI run needs a push, and branch protection and making the repository private are things only the owner can do. PostgreSQL 15 could not be pulled on the implementing machine (registry unreachable); the local runs were on PostgreSQL 16, and the first CI run on 15 is the proof. |
| For the owner | `gate1:seeded-accounts` finds the eight accounts the first setup created with a known password and can switch them off, refusing to switch off the last administrator. `docs/DEVELOPMENT.md` holds the release and rollback steps. |
| Carried to Phase 1 | The token deny-list lives in the Redis cache, which is configured to evict any key under memory pressure and is cleared by the deployment's last step; it needs a store of its own. |

## 9. Progress

A slice is listed here when its commit is on the branch.

| Slice | Branch | What was decided while implementing |
|---|---|---|
| Phase 0, all | `phase-0-stabilize` | Section 8 |
| 1.3 Schema | `phase-1-storage-core` | Rows that predate the schema are set aside: clips and sessions are `legacy`, devices already in use are approved, meetings that predate close-out are closed. Clips registered through the older agent's sync routes are `legacy` as well, because their files never reach the server. Hash and token columns are plain strings: PostgreSQL's `char(64)` pads a shorter value, which let a quick hash pass as a full one. |
| 1.4 Upload protocol | `phase-1-storage-core` | Slots are counted from the upload records under one database lock instead of a Redis semaphore: nothing has to be rebuilt after a restart and the tests need no Redis. The upload calls carry no `Idempotency-Key`: each is safe to repeat by construction (asking again continues an upload with a new token, completing twice answers the same, a repeated chunk is refused with the server's offset). The device check planned for 1.6 (`X-Agent-Id`) arrived early because the upload routes need it. The server also holds each device to its bandwidth share, not only the agent. The scheduler now runs in the image (finding 26). 03-api, section 6, describes the calls as they are. |
| 1.6 Devices | `phase-1-storage-core` | The device flow has paths of its own: `/agent/device/config` and `/agent/device/heartbeat` instead of the planned `/agent/config` and `/agent/heartbeat`, because the current agent keeps calling those until it is retired and the two must never share a route. The device check (`X-Agent-Id`) had arrived with 1.4. `config_version` is made from the content it describes, so there is no counter to keep in step. An administrator approves and withdraws devices through `/agent/devices`; the screen for it comes with the oversight work. The settings the device flow reads (`devices.auto_approve`, `clear_card.enabled`, `oversight.stale_after_seconds`, `ingest.extensions`, `ingest.sidecars`) are seeded by a migration. `tag_form` joins the config with Phase 3. |
| 1.5 Media jobs and playback | `phase-1-storage-core` | `playback-source` keeps its path and answers as `stream-url`, with the `source` object the dashboard's players read today next to it. Without that, nothing could be watched between the cutover and the playback work of Phase 5. The file route is public by signature (`signed`), since a video tag cannot send a token; nginx serves the bytes through one `internal` location, `/gate1-files/`, that maps onto the media root. The media job runs on its own queue with two workers, as 06 planned. `stream-url` also carries `thumb_url`. A team lead and Broadcast get the preview alone; an editor watches their own clips. The server side of the tunnel and the proxy routes are removed here; the agent's tunnel client follows at 1.7. |
| 1.1 Image and stack | `phase-1-storage-core` | One image is every service. It is built from the repository root, because the dashboard is next to `backend/`, and the dashboard is built into it for `/dashboard/` (finding 27). The image's supervisor runs only what `app` is (nginx, PHP, one queue worker); the workers, the media workers and the scheduler are services of the stack, in the NAS stack and in the current one. That corrects finding 26: the scheduler was never missing, only not in the image. nginx's internal location is `/gate1-files/` (not `/protected/`, as 06 first said) and maps onto the whole media root. The API timeout is 120 s, not 60 s, so that an export is not cut off. Nothing has been installed on a NAS from here: the image is built and started by CI; the certificate authority, the scripts and the bundle are 1.2, and the first real installation is 1.7. |
| 1.2 Install and trust | `phase-1-storage-core` | The scripts are tried in two places: on a developer's machine without root, and by a new CI job that does the whole of it on every push, since no NAS is at hand. That rehearsal found three faults that no test had reached, because the image job's smoke test had never run past its own broken pattern: behind the image's nginx the dashboard page was answered 403 (the folder matched as a directory, and `index.php` was looked for); a request without a token that did not ask for JSON was a server error (the handler looked for a `login` route that this server does not have), and the view cache was asked for although the server has no views. All three are fixed, the first two with the checks that failed. The bundle is made by `bundle.sh` and holds the four images, the stack, the scripts and a short guide. Two fingerprints come out of the installation: the authority's certificate and the SHA-256 of its public key, the form the agent will show. The page of the dashboard is asked for again on every visit, so a new release is seen at once. The previous image stays on the server after an upgrade, which is what `rollback.sh` needs. Not done here: a scheduled renewal of the server certificate (it lives two years), and anything on the real NAS. |
| The chain end to end | `phase-1-storage-core` | Gate 1 asks that one editor uploads a hundred clips end to end. With no NAS at hand, `deploy/nas/rehearse-uploads.sh` plays that editor against any running Gate 1 and CI runs it after every installation: clips are made with ffmpeg, registered, brought in two at a time over HTTPS in pieces of known length, made into previews by the stack's own workers, and watched back, with what comes back of the footage checked against what was sent. Twenty on every push, the hundred with one Run workflow: done on 27 December 2026 on CI's Linux machine (run 52095205206), where a hundred clips of 20 MB came in two at a time in 66 seconds (30.6 MB/s, held to the device's share and retried through), their previews were ready 183 seconds later with none failed, and all hundred were watched back, the footage hashing as sent. Doing it found three faults no test had reached. Nothing read `TRUSTED_PROXIES`, so behind the reverse proxy every request looked like plain HTTP from the proxy, and a signed link to a clip came out as `http://` on an `https` page; the framework's own middleware is registered now and reads the setting. And the workers and the scheduler showed as unhealthy, having inherited the image's check for a web server they do not have. The third was the rehearsal's own: a refused piece must be sent again after `retry_after`, as an agent must, which the first draft did not do. A star in that setting means "the address a request came from is the proxy's own", which is right where nothing else reaches the server. |
| 1.8 Design foundations | `phase-1-storage-core` | One file, `design/tokens.json`, is the source; `design/build.mjs` writes the variables of each surface from it (`web-dashboard/src/ui/tokens.css` and the agent's), and a test fails when a file is not what the tokens say. Tailwind reads the tokens through its own theme, so a class is the token (`text-ink`, `bg-primary`), and its defaults stay until a page is rebuilt on them. Two colours were added to what 08 lists, both because a measure said so: a stronger line (`borderStrong`) for the outline of a field, since the planned line is 1.29:1 on white and an outline has to be seen; and nothing else was added, but `inkMuted` is kept where 08 allows it only, text that is not an action, because it measures 4.05 to 4.39:1. A test holds every named pair to 4.5:1 and that one to 3:1. Large numbers are grouped with a no-break space: the thin space 08 first named measured 1.4 px wide in the 32 px font, as did a narrow no-break space, so neither showed (08 section 4.2 now says so). A day older than a day is written one way on every machine (`20 Dec 2026, 12:30`, in the viewer's own time). Sixteen components, a rendering test for each state that matters, and a Gallery outside production builds whose test fails when a component or a state is missing. Three decisions inside them: a busy button keeps its width and tells assistive technology it is busy; a toast of the same message is not stacked, and the toast itself, not a test's clock, decides when it leaves; a dialog takes the focus on its own panel, so nothing in it is skipped, and gives the focus back to what opened it. |
| 1.9 The dashboard's frame | `phase-1-storage-core` | Every page is in one table (`navigation.js`): its group of the six, who may use it, and the screen itself. The menu, the routes and the role guards are made from that table, so they cannot disagree, and a role sees only its own groups in the order of 08: an administrator all six, an editor Home alone. Four things the old frame did against the rules of 08 are gone. Pills said "Online" and "System Live" with nothing behind them: the dashboard now learns from its own calls whether the server answers, and a banner says when it does not, as of the last answer, asking again on its own. Opening the dashboard while the server could not be reached signed the person out: only a 401 or a 403 does that now, as 0.4 meant. A page a role may not use, or an address that is no page, turned silently to Home: each says so now, with the menu still there and a way back. A whole-page spinner stood while it was found out who was signed in: the frame shows at once with the shape of a page in it. The dark-mode switch is gone (D-17). Sign-in is built on the kit under the product's header and says what to do in every case; a wrong email or password gets the page's own words rather than the server's sentence, and the focus comes back to the field. The pages built before the kit were not rewritten: the default colour names they use are filled from scales made of the tokens, so all of them took on the new look at once, each mixed step at least as readable as Tailwind's own and every step from 600 up at 4.5:1; purple, pink, sky and cyan stay as they were until the pages that use them are rebuilt. Pages that exist today but have no place in the six groups of 08 were given the nearest one (Cameras under Meeting, Healing cases under Review, Data protection under Storage), and Notifications and Profile left the menu for the person's own corner of it. |
| 2.1 Onboarding | `phase-1-storage-core` | The server's address is a setting (`https://gate1.local` for a fresh install); an install that was at work at the cloud before, known by its sign-in or by the agent it registered, keeps that server and never sees the first run, and until a server is chosen nothing is sent anywhere. The certificate pin is the SHA-256 of the authority's public key, as 03 said; what was not planned is that it depends on the server: one certified by Gate 1's own authority (which it hands out at `/gate1-ca.crt`, and must have issued the server's certificate) shows its fingerprint in groups and is trusted only once the person says it matches, while one certified by an authority the computer already trusts, the cloud today, asks nothing of the kind. The server is read again as it is trusted, so an authority that changed in between is refused. The session moved from the key ring to `safeStorage`, with the key ring read once to move what was there. The first run is five screens on the kit, each one screen's work in the main process and tried there (`core/device/onboarding.ts`): sign-in words are the agent's own for a wrong email or password and the server's own for an account that waits; the folder is looked at as the screen opens, can be made from it, and stops the way for no room, a share or a card; this computer joins through `/agent/enrol` and, while it waits, is asked about every ten seconds. The disk readers for Windows and Linux were written from the shapes the commands are documented to answer and have not run on hardware (2.7). Four things the window needed came first: the kit's seventeenth component, a checkbox, whose tick was first placed with a step that is not on the scale (a test now holds the kit to steps that exist); controls take their height from each surface's token (40 px in the agent); the kit's two utilities and its focus ring reach the agent's stylesheet; and there is one React for the kit and the window, without which its hooks break. The window is type-checked in CI from here on, which it never was. |
| 2.2 Drives | `phase-1-storage-core` | `core/drives`: a reader a system, each a pure reading of recorded output and the command that produces it, and a watcher that looks every two seconds and says when a drive comes and goes (`drives:list`, `drive:added`, `drive:removed`). A drive is its volume id, `<UUID or serial>:<capacity>`, with its label as the human key. On a Mac the property list of diskutil is turned into JSON by the Mac's own plutil; two recordings corrected the first reading (the protocol is `BusProtocol` there, and `VolumesFromDisks` holds names), and a throwaway FAT32 disk image gave a real FAT volume to record, no card being at hand. Windows is one call to PowerShell; Linux is lsblk's JSON, a share left out. The room on a volume is asked of the volume itself on every system. wmic is out of the old detector too, whose fallback on a Windows 11 without it had been to take every letter from E to P as a card. Not recorded yet, and marked so in the fixtures: a card in a reader, and everything of Windows and Linux (2.7). |
| 2.3 Cards | `phase-1-storage-core` | The server's routes for cards and custody (03 section 3) were written here, the plan having given them no row: a card is known by its volume id, named once with its label unique whatever its case and its camera read from the label, joined to a new volume when it was formatted again, and every move a custody event. What was decided on the way: a card that arrives is written down once, not again while it sits there or while a copy is under way on it; a card whose copies are made keeps that status when it is seen again; a card a copy is under way on is not relinked; a computer may say `received`, `removed` and `lost`, and nothing the server writes itself. On the agent, `core/cards` listens to the drives watcher: a camera card is a volume that can leave the computer, FAT32 or exFAT, with a folder a camera makes at its root; it is asked about as it comes, named or relinked on the person's word, and said to be taken out as it goes; a server that did not answer is said as such, never as "unknown". The same gap will meet 2.4: the server's ingest-session routes are not written yet and belong to that slice. |
| 2.4 Copy engine | `phase-1-storage-core` | The server's ingest-session routes (03 section 4) were written here, as 2.3 foresaw: a session is opened for a card with a record for every file, each clip is verified only when the computer says it copied, hashed and read it back, a session is complete only when every clip is, and the card is `copied` only then. A route the plan did not list was added: `cancel`, for a person who stops a copy, with what was verified kept. On the way, `finish` was found to accept a session that was already cancelled and rewrite its state; every closed state is refused now. On the agent, `core/ingest`: the copy reads each file once in 8 MB blocks, hashing as it goes, writes at the final size, reads back from the local disk while the next file copies, and gives the file its name only when the two hashes agree, all in a thread of its own. A card taken out pauses the session and its return resumes it, by the engine's own finding as well as the drives module's; the server gone means the reports wait in a line of the session's own, in order; the open session is kept across a restart. Not yet: the window's popup and progress screen (2.9), and nothing has been copied from a real card (2.7). |
| 2.5 Clear card | `phase-1-storage-core` | `GET /agent/cards/{card}/release-check` and `POST /agent/cards/{card}/cleared` (03 section 4), with a clip marked when it is cleared from its card. Decided: a clip may be cleared only by the computer that holds its verified copy, since a copy on another machine leaves the editor here without the footage; a file kept leaves the card clear_ready, since footage is still on it; and a clip cleared from its card is never taken for a file brought in before, because a camera numbers its files from the beginning again after a format. On the agent, the clip registry of 04 section 12 was begun here (`clips.json`), because a computer can vouch for a clip only if it remembers holding it; `core/ingest/clear.ts` asks the server and then itself, asks everything again before any file goes, deletes a clip with the sidecars it copied and nothing else, and says exactly what went and what was kept. Found on the way: two first writes to the registry raced its first read; the read is shared now. Not yet: no real card has been cleared (2.7), and nothing in the window asks for it (2.9). |
| 2.6 Packaging | `phase-1-storage-core` | The installers are built by CI on every push, one job a system, and kept as artefacts: the NSIS installer for Windows, a DMG and a ZIP for macOS on Apple Silicon and Intel, an AppImage for Linux. Start at login was already on the three systems (2.1). On the server, the welcome page's installers link now leads to a page of the bundle that reads `installers/manifest.json` beside the installers and explains, for each system, how to open an app that is not signed; `install.sh` publishes it and makes the folder. Decided: a `.deb` waits for a maintainer's address, and signing waits for certificates, both the owner's. Not yet: no installer has been put on a server (2.8 puts them there), and none has been installed on a machine by hand (2.7). |
| 2.9 The agent's screens | `phase-1-storage-core` | The window in the new look (08, section 8.2), built on the kit: the first run's five screens were 2.1; here the frame, Today, Sync, Settings, signed out and Issues. Today is the work of a module of its own (`renderer/src/today`): what each card and the session are is the main process's, the module keeps what it hears and asks what comes next, and the screen only shows it; each state was seen at the window's size through a stand-in for the main process. Found on the way: changing the folder for copies from Settings never saved it, since the channel only looked at the folder; the kit's progress bar could speak only counts, so it takes the number in the caller's words now; the first plural message written without a count said "clips" where it should have said "12 clips"; and a card stayed offered for clearing after it was cleared, since the agent's own list of cards was never told. Decided: Issues is rebuilt on the kit rather than kept in the old look inside the new frame, where the kit's base styles had left its inputs without borders; the screens of the earlier agent with no place in the plan (Sessions, Backup, Advanced, Tools, the sign-in page) are gone from the window, their code in the main process untouched. The agent's tests are two projects now, the main process's and the window's, the second with a longer first-test allowance. Not yet: the server's address is not changed from Settings; the server hears of a changed folder only through the join request, until the device heartbeat is wired; the mascot (D-14); nothing has been seen on a real card (2.7).. The window has one stylesheet in the end (the old one out; the kit's dialog had the browser's own defaults in it, and every screen was compared before and after), and the agent's name has no "v2" where a person reads it |
| 2.8 Agent release | `phase-1-storage-core` | The removals of 0.5 are made in the agent (04 section 14): the stream tunnel, the poll loop and `ws`, the old loops and engines, the hard-coded address, `keytar`, the earlier agent's folder; the agent is `desktop-agent/`. After the first run the agent now lives on the device's own routes: its settings (which the copy and the clearing read) and the meeting in progress from `/agent/device/config`, its heartbeat on `/agent/device/heartbeat` every thirty seconds; the old config route carried no settings, so the copy ran on its built-in list and the clearing was never switched on (04 section 13). A release is a run of CI that passed: the **Agent release** workflow bundles that run's installers with the list the welcome page reads (written by a tested script from the files), and `publish-installers.sh` puts a bundle on the server after checking every hash; CI proves the publishing on every push with stand-ins. The workflow publishes nothing and writes to no server. Not yet: no real installer has been through it (the first passing run after it is the first); putting one on a server is by hand. |
| 3.1 Tag form and revisions | `phase-1-storage-core` | The form an editor fills in is five settings of the group `tag_form`, seeded by a migration and told to every device as part of what it is told (so a change is heard of within half a minute); each has a default in the code, so a missing row stops nothing, and an administrator's save is checked before anything is kept, so a mistake in one key leaves every key as it was. Every save of the form is a revision of the clip (the table of 02 section 1.4): the clip itself is revision 1, the first save is 2, and a save that carries a revision the clip no longer has is refused with what the clip holds now; the calls carry no `Idempotency-Key` for that reason, as 1.4's did not. Decided: setting a clip aside is not a revision (its values are kept for the next save) and is refused once the clip is on the server, since taking stored footage out is a later release's work; a closed meeting (its close-out `closed`, or the meeting `archived`) takes no more changes from the editors; a device's list holds only the copies still on the computer; an empty list of conditions or regions means the editor types the value; `upload_priority` is not raised on a save, a clip having no flag before Phase 5. The dashboard's Tag form page (08 section 11) is the first page of the dashboard built on the kit. Found on the way: the dashboard's calls hand a page the server's answer itself, and the page showed empty lists until its test said so; the kit's toast had no provider mounted in the app, only pages built before the kit having confirmed anything until then; and a search for clips by name, condition or region told upper case from lower case on this server's database, where the one before did not. Not yet: the editor's tagging screen (3.2) and the renaming of the server's file for a clip already stored (3.3); and nothing of it has run against a server built from this branch, the rehearsal stack's image being older than the settings, so the page was looked at through a stand-in for the server's three calls and the routes are proven by the suite on a real database. |
| 3.2 Tagging workspace | `phase-1-storage-core` | The tagging screen is the one window grown for it (980×660, 800×560 at the least) rather than a window of its own; the small form beside the system's player is the same screen without its player, in a window of its own. One thing to do, *Save and next*, with Enter in a field saving as the button does. Decided: a draft is written 400 ms after the typing stops and on every way off a clip, so that a crash loses a keystroke at most; while the server is away the screen shows this computer's list and keeps typing but sends nothing, there being no queue of saves made offline (a candidate for 3.4); a save over another computer's values asks for a why, kept with the clip as the reason of a revision; the player is chosen from the file's own headers, since no probe ships with the agent; the name the clip will be given stays pinned under the form as the person types; a list with nothing on it is typed. Found on the way, by the tests: the first clip was never opened after the list came; the words said of a save were wiped as the next clip opened; the last clip saved stayed on screen instead of the ending. Not yet: a local transcoded preview (a post-pilot item), the `[sync]` badge (3.4), and nothing of it has run in the built app on real footage: the screens were seen in a browser against a stand-in for the main process's work, and the work behind them is proven by the suite (539 tests of the agent). |
| 3.3 Rename | `phase-1-storage-core` | The local rename and its report were built with the save (3.2); what the slice adds is the server's file and the telling that does not arrive. A save of a clip that is stored already queues `RenameStoredClip` on the `media` queue: the file takes the clip's name in its own folder, never over anything (the next free number when another file has the name), and `storage_path` follows. Decided: a file that another clip is stored by as well (the same bytes, arrived twice) keeps its name, since one file serves both records and a name is not worth a second copy, and that is written to the audit log with the other clip's id; a file that carries the name already, number or not, is left alone, so a save under the same name moves nothing. On the agent, the registry keeps `reported` per copy, and the rename work on every tick makes a name so that the computer refused just then (a player having the file open), tells the server again when it was away, takes the server's name when it says otherwise, and keeps one issue per clip and trouble for what a person has to look at; a server that will not hear of the copy is answered as told. Not done: the file manager's renames and deletions of copies are 3.5's. |
| 3.4 Sync | `phase-1-storage-core` | The queue of named copies going to the server (`core/sync/uploadQueue.ts`): made from what this computer holds once the sign-in is back, and from the server's list on every tick, whose word stands; the oldest renamed first, two at a time, 16 MB pieces at 60 MB/s as the device is told; one at a time at 20 MB/s while a copy is under way, and nothing on a hard disk until it ends. Where each upload stands is kept in `sync-uploads.json`, so that after a restart a pass continues from the server's offset. Decided: a clip is never asked for over and over: a pass that moved nothing ends with the clip waiting, and a waiting clip is asked for when the queue is next woken, never twice in one wake; the server's list is of the meeting in progress, so a clip of another meeting is not in it and still goes up; a sign-in that ran out waits with no failure shown; a copy no longer on the computer is failed without *Retry*; what is kept of a clip on the server is dropped after thirty days. The Sync screen is the queue (a bar of how many are on the server, what goes up, waits and needs a look, each clip's place, percent or tick, a *Retry* per failed clip), with *Pause* and *Go on*; the Sync tab says how many need a look. Found on the way, by the tests: a pass that ended in waiting was picked up again by its own ending; the throttle kept an asker waiting once the limit was taken off; a wait for the server's word could not be cut; the kept file was written in full on every piece. Not yet: a flag for Broadcast (Phase 5), and nothing of it has run in the built app against a server built from this branch: the screen was seen in a browser against a stand-in, and the queue's work is proven by the suite (610 tests of the agent) against a server that answers as 03 section 6 says at every step. |
| 3.5 Observation | `phase-1-storage-core` | The working folder is read on every tick (`core/observe`): a video file registered nowhere and the same size on two looks was put there by a person, and is hashed in a thread of its own and taken in as a clip with no card behind it; a registered copy gone with a file of its size and time found was renamed in the folder, and the new name is kept and told; a copy missing twice was deleted, and is raised among the issues at once and told until the server hears. Decided: the plan's `/media/batch-sync` makes records the tag form and the upload refuse, so the server takes manual copies in with a call of its own (`POST /agent/manual-copies`); a manual copy is registered once, hashed in full; a deletion is one issue on the server too, critical until the clip is stored; a file renamed off the template is heard as it is and the clip is listed as needing its name, with *Give it its name* on the tagging screen, rather than renamed back in silence. Found on the way: the server's list is of the meeting in progress, so nothing may be concluded from a clip's absence unless its meeting is the one listed (3.4); an instant from the computer had to be kept in the server's own time zone. Not yet: nothing of it has run in the built app on real footage; the work is proven by the suite (629 tests of the agent, 309 of the server). |
| 3.6 Polish | `phase-1-storage-core` | The discard flow and the way back to an earlier clip were built with the tagging screen (3.2) and checked against 04 section 7.2: a clip is set aside for a reason from the list and an optional note, its file stays and is never uploaded, it is shown with its reason and *Take back*; *Previous* opens the clip before with its latest values, a new save is a new revision, and a stored clip's re-save renames the server's file without sending the bytes again (3.3). A pass over every word of the window (507 lines): three names for who to ask (*coordinator*, *administrator*, *leader*) became two, an administrator for the set-up and the server and the group leader for footage; the first run's screens said *NAS* where every other screen says *server*; the kit's progress bar said *38 %* beside the Sync badge's *38%*, and now says *38%* on both surfaces; and seven sentences were said better. Decided: the pass with the people who use it, which this slice asks for too, is Gate 3's: it needs the three editors. |
| 4.1 Oversight service | `phase-1-storage-core` | Every board number of 05 sections 2 and 3 is counted on the server from the records (`OversightService`), one grouped query for the editor board with the clip counts, the deleted-locally count and the backlog bytes, and held five seconds per (meeting, scope). The scope is in the query: an admin or the coordinator sees every active group of the meeting, a group leader only the groups they lead, and a group or an editor outside it answers `403 not_in_scope`; an editor is refused by the route. Seven endpoints under `/oversight` (overview, groups, editors, an editor's clips by status, exceptions, a CSV export, a nudge) and three under `/notifications` for what the server tells a person: the `notifications` table keeps a telling until it is read, and a nudge is one of them, audited as `oversight.nudge`. The rows of the editor board keep the order of 05 section 3.3 on the server, so the exceptions list made from the same rows agrees with the board. `media.storage_failed_at` was added so a sync failure has an age. Decisions taken while building: the export is sent as a plain attachment rather than streamed, since a board is a few hundred rows; a group with no editors yet stands on the group board with zeros; the hour buckets are read in the app's timezone, as the rows are written. `OversightTest` (13) holds O-1, O-3, O-4, O-5 and O-6 and the nudge flow; 103 editors and 30,015 clips answer in 200 to 900 ms on the shared test runner. Not yet run against the built app or a server built from this branch. |
| 4.2 Oversight page | `phase-1-storage-core` | `/oversight` in the dashboard, on the kit, with every word in one file: the meeting headline and the day's shape, the group board (choosing a group narrows the editor board), the editor board (who needs help first; a header sorts while it is asked for; every number with a list behind it is a button; the nudge in the editor's cell), the clips behind a number in a dialog, "What to do now" with the buttons of 05 section 3.5, the nudge as a notification, the export as a file, and a presentation mode a third larger with no names. Read every ten seconds while on screen, never in a background tab; the time it was true stays on screen; a refresh that did not arrive keeps the board and says so. The kit gained a sorting header and column widths for `DataTable` (with a Gallery state and tests), `formatBytes`, `percent`, and `parseDate`, which reads the server's microsecond timestamps in Safari too. Seen in a browser at 1440 and 1280 px against a stand-in for the server; the editor's phone now travels with the board's rows and the *Call* exception. Not yet seen against a server built from this branch. |
