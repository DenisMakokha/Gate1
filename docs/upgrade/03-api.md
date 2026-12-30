# 03 — API specification

## 1. Conventions

| Item | Rule |
|---|---|
| Base path | `/api`, JSON bodies, HTTPS only |
| Auth | `Authorization: Bearer <jwt>`; every request passes `EnsureAccountActive` (active and approved) |
| Device binding | Agent routes additionally require `X-Agent-Id` matching an enrolled, non-revoked device owned by the caller |
| Idempotency | Every agent `POST` carries `Idempotency-Key` (a UUID the agent generates once per logical action). The server stores the response for 24 h and replays it. The upload calls (section 6) are the exception: each is safe to repeat without it |
| Concurrency | Tag saves carry `revision`; the server answers `409` on mismatch |
| Time | ISO 8601 UTC in JSON; the agent converts for display using the meeting timezone |
| Errors | `{ "error": "<code>", "message": "<human text>", "details": { ... } }` |
| Status codes | 401 unauthenticated · 403 forbidden · 404 not found · 409 conflict · 422 validation · 423 meeting closed · 429 rate limited · 503 storage unavailable |
| Documentation | OpenAPI generated from routes with `dedoc/scramble`, served at `/api/docs` on the LAN |

Public ids stay strings: `media_id` (`MED-XXXXXXXX`), `agent_id` (`EDT-001`), `session_id` (`SESS-…`). Route parameters use these public ids for agent routes.

## 2. Authentication and devices

| Method | Path | Who | Change |
|---|---|---|---|
| POST | `/auth/login` | public | Email is lower-cased. Refuses users who are not active and approved. Rate limited per IP and per account. |
| POST | `/auth/refresh` | bearer | Unchanged. Clients call it before expiry. |
| POST | `/auth/forgot-password` | public | **No longer returns the token.** Sends the email. Always answers the same message whether or not the account exists. |
| POST | `/agent/enrol` | admin, team-lead, group-leader, editor | **New.** Registers or re-registers a device. |
| GET | `/agent/device/config` | the same, with a device | **New.** Everything a device needs in one answer. |
| POST | `/agent/device/heartbeat` | the same, with a device | **New.** Every 30 s. |
| GET | `/agent/devices` · POST `/agent/devices/{agent}/approve` · POST `/agent/devices/{agent}/revoke` | admin | **New.** Which devices may in. |

The current agent keeps `/agent/register`, `/agent/config` and `/agent/heartbeat` until it is retired (1.7 and 2.8); the device flow has its own paths so that the two never share a route.

**As implemented (2.8).** The agent calls none of the three any more: its settings come from `/agent/device/config`, the meeting in progress from the same answer, and it says it is there on `/agent/device/heartbeat`. The three routes stay on the server for the earlier agent until the cutover (1.7) retires it.

### `POST /agent/enrol`

Request:
```json
{
  "device_id": "stable machine id",
  "device_name": "DESKTOP-A17",
  "os": "windows", "os_version": "11 23H2",
  "app_version": "3.0.0",
  "working_root": "D:/Gate1",
  "disk_type": "ssd",
  "encryption_enabled": true,
  "device_type": "editor",
  "pinned_ca_fp": "…"
}
```
Only `device_id` is required. `device_type` is `editor` (the default) or `backup_station`.

Response `201` for a device that joins:
```json
{ "agent_id": "EDT-042", "enrollment_state": "approved", "server_time": "…" }
```
and `200` with the same shape when the device is known.

Rules:
- `409 { "error": "device_owned_by_other_user" }` if the device id belongs to someone else.
- With `devices.auto_approve` (default true) the device is `approved` as it joins; otherwise it is `pending` until an administrator approves it with `/agent/devices/{agent}/approve`. A device that enrolled while the setting was off is approved when it enrols again after the setting is turned on.
- `403 { "error": "device_revoked", "agent_id": "EDT-042", "enrollment_state": "revoked" }` for a device an administrator has withdrawn. Enrolling again does not undo a withdrawal; only an administrator's approve does.
- The number follows the row and is never given twice. A device that was removed and enrols again is restored under its number.
- Joining is audited as `agent.enrol`; approvals as `agent.approve`, withdrawals as `agent.revoke` (with the reason).

### `GET /agent/device/config`
Returns the active meeting and the policies in one call:
```json
{
  "server_time": "…", "config_version": 1743011523,
  "device": { "agent_id": "EDT-042", "device_type": "editor", "enrollment_state": "approved" },
  "event": { "id": 7, "code": "2027-01-NAIROBI", "name": "…", "status": "active", "closeout_state": "not_started", "timezone": "Africa/Nairobi" },
  "policies": { "clear_card_enabled": true, "stale_after_seconds": 90,
                "upload": { "slots": 8, "chunk_bytes": 16777216, "per_editor_mb_s": 60, "parallel_per_editor": 2 },
                "ingest": { "extensions": ["mp4","mov","mts","m2ts","mxf","avi"], "sidecars": ["jpg","thm","xmp","wav","nrt"] } }
}
```
`event` is `null` when no meeting is in progress. `config_version` is made from the content of `event` and `policies`, so it changes exactly when what the device is told changes. `tag_form` is added to this answer with the tagging work (Phase 3).

### `POST /agent/device/heartbeat` (every 30 s)
Request: `{ "disk": { "type": "ssd", "free_mb": 412000 }, "counts": { "copying": 1, "uploading": 2, "queued_uploads": 5 }, "encryption_enabled": true, "app_version": "3.0.0", "os_version": "11 23H2", "latency_ms": 12 }`. Everything is optional.
Response: `{ "ok": true, "server_time": "…", "config_version": 1743011523, "cleanup_due": false }`. A changed `config_version` tells the agent to fetch the config again. `cleanup_due` (6.4) says whether the cleanup could touch this computer, since it holds a copy of a closed meeting's clip: the agent asks for its plan (below, *Local cleanup*) only when it is true.

What the device reports about its disk and versions is kept with the device. As implemented (2.8): a report that leaves a field out leaves what was kept for it, as everything in the report is optional; the first version wrote null over each field not sent, so a device reporting only its counts lost what its joining had told. The `counts` are accepted and not stored: the server counts from records, never from what devices say.

### Devices for the administrator
`GET /agent/devices` lists devices newest first, with `owner`, `enrollment_state`, `online`, `last_seen_at`, `enrolled_at`, `approved_at`, `revoked_at` and `revoke_reason`; `?state=pending|approved|revoked` narrows it. `POST /agent/devices/{agent}/approve` lets a device in again; `POST /agent/devices/{agent}/revoke` with `{ "reason": "…" }` withdraws it. The device is named by its public id.

## 3. Cards and custody

| Method | Path | Purpose |
|---|---|---|
| POST | `/agent/cards/seen` | Resolve an inserted card: known, relink suggested, or unknown |
| POST | `/agent/cards` | Register a new card (label unique, case-insensitive) |
| POST | `/agent/cards/{card}/relink` | Bind a new `volume_id` to a known label |
| POST | `/agent/cards/{card}/custody` | Record `received`, `removed`, `lost` … |
| POST | `/agent/cards/{card}/quarantine` | Card unreadable; symptoms recorded; no copy attempted |

### `POST /agent/cards/seen`
Request: `{ "volume_id": "A1B2-C3D4", "label": "SD-014", "capacity_bytes": 68719476736, "free_bytes": 1200, "mount": "E:", "filesystem": "exFAT" }`
Response:
```json
{
  "status": "known",
  "card": { "id": 31, "label": "SD-014", "card_status": "cleared", "camera_number": 14,
            "last_seen_at": "…", "last_editor": { "id": 9, "name": "…" } },
  "open_session": null
}
```
`status` is `unknown` (no volume id and no label match) or `relink_suggested` (label matches, volume id differs: a formatted card) with `relink_candidate`.

Side effects on the server for a known card: `sd_cards.last_seen_at`, `last_agent_id`, `last_editor_id`, `current_event_id` are updated, and a `received` custody event is written when the card had no open session. An unknown card is **not** registered by this call; the agent asks the editor to confirm the label and then calls `POST /agent/cards`.

**As implemented (2.3).** The `volume_id` a computer sends is `<UUID or serial>:<capacity in bytes>` (04, section 4). A card is described everywhere as `{ id, label, card_status, camera_number, volume_id, capacity_bytes, last_seen_at, last_editor: { id, name } | null, current_event_id }`. `POST /agent/cards` takes `volume_id` as optional, since a card that cannot be read has none, and `camera_number` as optional: it is read from the end of the label when not given (`SD-014` is camera 14's), and 0 when there is none. Its refusals are `409 label_taken`, `409 volume_taken`. `relink` answers `{ card, changed }` (`changed: false` when the card already has that volume) and refuses `409 volume_taken` or `409 card_in_use` when a copy is under way on the card. `custody` takes `type` (`received`, `removed`, `lost`; anything else is 422, since the server writes the other moves itself) with an optional `note` and `mount`. `quarantine` takes `symptoms` (required), `error_code` and `mount`.

A `received` event is written when a known card is seen with no open session on it and its latest event is not already `received`; the card's status becomes `received` only from `registered`, `relinked`, `removed`, `cleared`, `lost` or `quarantined`. A card whose copies are made (`copied`, `clear_ready`) keeps that status when it is seen again, since nothing on it has changed. An open session is one `active` or `paused_card_removed`, and is returned as `open_session: { id, session_id, state, started_at }`.

## 4. Ingest

| Method | Path | Purpose |
|---|---|---|
| POST | `/agent/ingest-sessions` | Start a session for a card; create clip records |
| POST | `/agent/ingest-sessions/{session}/progress` | Bytes and file counts (agent throttles to one call per 2 s) |
| POST | `/agent/ingest-sessions/{session}/pause` · `/resume` | Card removed and reinserted |
| POST | `/agent/ingest-sessions/{session}/cancel` | The person stopped the copy |
| POST | `/agent/clips/{media}/copied` | **Dual confirmation**: the server accepts a verified local copy |
| POST | `/agent/manual-copies` | A file a person put in the working folder, taken in as a clip like any other (04 section 9) |
| POST | `/agent/ingest-sessions/{session}/finish` | Close the session; set the card's status |
| GET | `/agent/cards/{card}/release-check` | Which files are safe to clear, and why the rest are not |
| POST | `/agent/cards/{card}/cleared` | Report exactly what was deleted |

### `POST /agent/ingest-sessions`
Request: `{ "sd_card_id": 31, "files": [ { "path": "E:/DCIM/100MEDIA/FILE0001.MP4", "name": "FILE0001.MP4", "size": 1932735283, "mtime": 1769000000 } ] }`
Response `201`:
```json
{ "session": { "id": 88, "session_id": "SESS-SD-014-2027-8K2Q", "state": "active" },
  "clips": [ { "media_id": "MED-7F3A91C2", "clip_tag": "7F3A91C2", "source_path": "E:/DCIM/100MEDIA/FILE0001.MP4",
               "ingest_state": "discovered", "already_copied": false } ] }
```
Files already `local_verified` on this device for this card are returned with `already_copied: true` and are skipped by the agent.
Side effects: the `camera_sessions` row is created (`state: active`, `bytes_total`), `custody_events` gets `copy_started`, and `sd_cards.card_status` becomes `copying`. Free space is checked by the agent before this call (04 section 5.3).

### `POST /agent/ingest-sessions/{session}/progress`
Request: `{ "bytes_copied": 6442450944, "current_media_id": "MED-7F3A91C2", "files_verified": 3, "files_failed": 0 }`
Response: `204`. The clip named in `current_media_id` moves to `ingest_state: copying` and the session's counters are updated. The agent throttles to one call per 2 seconds, so the live board shows progress without flooding the API.

### `POST /agent/manual-copies`
Request: `{ "files": [ { "name": "MY_CLIP.mp4", "path": "D:/Gate1/2027-01-NAIROBI/MY_CLIP.mp4", "size_bytes": 1932735283, "sha256": "…64 hex…", "mtime": 1769000000 } ] }`, at most fifty files. The computer hashed each in full, so each is a verified copy from here: a clip of the meeting in progress with no card and no session behind it (`sd_card_id` and `camera_session_id` null, `ingest_state` `local_verified`), and a copy on the device. It is named, uploaded and seen like any clip; it is never offered for card clearing, since no card was copied.

Response `201 { "event": { id, code, name }, "clips": [ { "media_id", "already_copied": false, "path", "size_bytes", "sha256", "ingest_state": "local_verified" } ] }`. The same bytes this computer brought in before are not a second clip: `already_copied: true` with the id of the clip already held and its path. `409 { error: "no_active_event" }` when no meeting is open: the agent waits with the file and asks again. A file not said whole (a name, a path, a size or a hash missing or too long) refuses the request as `422`, so the agent sends only what it saw whole. Audited as `media.manual_copy`.

As implemented (3.5), for 04 section 9. The plan had these files go through `/media/batch-sync`, the earlier agent's way: that makes records of the earlier kind, which the tag form and the upload refuse; a manual copy is a clip like any other instead.

### `POST /agent/clips/{media}/copied`
Request: `{ "sha256": "…64 hex…", "size_bytes": 1932735283, "local_path": "D:/Gate1/2027-01-NAIROBI/SD-014/FILE0001.MP4" }`
Response: `{ "media_id": "MED-7F3A91C2", "ingest_state": "local_verified", "confirmed": true }`
Rules: the clip must belong to a session of this device; size must equal the discovered size; the same payload twice returns `200`. A mismatch answers `422 { error: "size_mismatch" }`.

### `POST /agent/ingest-sessions/{session}/finish`
Request: `{ "state": "completed", "files_verified": 10, "files_failed": 0, "files_unreadable": 0, "failed": [] }`
Response: `{ "session": { "state": "completed" }, "card": { "id": 31, "card_status": "copied" } }`
Rules: `state` is `completed` only when `files_failed` and `files_unreadable` are both zero; otherwise the server records `partial` and leaves the card `copying`, with the failed clips listed as exceptions. A `completed` session writes a `copy_completed` custody event. **The server does not decide that the card is clearable here**; that is the release check below.

**As implemented (2.4).** A file's `path` is its path on the card from its root, with forward slashes (`DCIM/100MEDIA/FILE0001.MP4`), the same in every session: that is how a file this computer brought in before is recognised. A file the card would not size is sent too, with `size: 0` and `mtime: 0`, so that the server has a record of every clip found; it is said `unreadable` at the end and never read. The `201` answer also carries the meeting: `event: { id, code, name }`; the computer keeps its copies under `<working folder>/<code>/<card label>/<path>`. `start` refuses `404 card_not_found`, `409 session_open` (a session of this card is active or paused: it is resumed, not started again) and `409 no_active_event`.

`progress` moves the clip named in `current_media_id` to `copying` and writes the counters it is given; a call the server never hears is not missed, the next says the same. `copied` refuses `404 clip_not_found`, `403 not_your_clip` (the clip belongs to another computer's session), `409 session_not_active` and `422 size_mismatch`; said twice, it is `200` again and the counters move once. `pause`, `resume`, `finish` and `cancel` refuse `403 not_your_session` and, once the session is over, `409 session_closed`.

`finish` takes `state` (which the server reads but does not trust) and `failed: [ { media_id, reason: copy_failed | unreadable, error } ]`; the counters are not taken from the computer, they are counted from the clips. The session is `completed` only when every clip of it is `local_verified`; otherwise `partial`, and the card stays `copying`. A `completed` session is the only one that leaves the card `copied`.

`cancel` takes nothing. The session becomes `cancelled`, a `copy_cancelled` custody event is written (with the clips verified so far and the note "Stopped by the editor"), the clip that was in hand goes back to `discovered`, and the card is `received` again, so it can be copied another time. What was verified stays verified. A session that was not started by this computer cannot be cancelled by it.

**As implemented (2.5).** `release-check` refuses `409 session_open` while a copy is under way. It looks at every clip of the card not yet cleared from it (a clip has `cleared_from_card_at`), and each is either eligible or blocked: `not_copied` (discovered, or being copied), `copy_failed`, `unreadable`, or `verified_on_other_device` (verified, but not on this computer: the copy is on another machine, or is no longer held here). `all_clear` is true only when something is eligible and nothing is blocked; then the card is `clear_ready` and one `clear_ready` custody event is written, with the count of files. A card said ready and not ready a moment later (a clip was found on it since) goes back to `copying`. The answer is

```json
{ "all_clear": true, "card": { "id": 31, "card_status": "clear_ready", "volume_id": "…" },
  "eligible": [ "MED-7F3A91C2" ], "blocked": [],
  "files": [ { "media_id": "MED-7F3A91C2", "path": "DCIM/100MEDIA/FILE0001.MP4", "size": 1932735283, "mtime": 1769000000,
               "local_path": "D:/Gate1/2027-01-NAIROBI/SD-014/FILE0001.MP4", "sha256": "…" } ] }
```

so that the agent can make its own checks just before deleting without remembering the session. With nothing on record the answer is `all_clear: false` with `reason: nothing_to_clear`.

`cleared` takes `deleted: [ { media_id, path, size?, mtime? } ]` and `kept: [ { media_id?, path, reason } ]`, both about files of the card (a sidecar kept is a `kept` entry with its clip's id). A `deleted` file that is not eligible is refused as a whole: `422 not_eligible`, and nothing is written. Each deleted clip gets `cleared_from_card_at` and one audit row (`card.clip_cleared`); one `cleared` custody event lists the deleted ids and the kept files. With nothing kept the card is `cleared`; with a file kept it stays `clear_ready`, since footage is still on it, and the kept file may be cleared another time.

A clip cleared from its card is no longer taken by `ingest-sessions` for a file the computer brought in before: a camera numbers its files from the beginning again after a format, and the new recording would have been skipped.

### `GET /agent/cards/{card}/release-check`
The agent calls this immediately before showing the clear prompt and again immediately before deleting, so a card whose copies were verified on another device cannot be cleared here.
Response:
```json
{ "all_clear": true,
  "eligible": [ "MED-7F3A91C2", "MED-11AA00BB" ],
  "blocked": [ { "media_id": "MED-5C5C0001", "reason": "copy_failed" } ] }
```
`reason`: `not_copied`, `copy_failed`, `unreadable`, `verified_on_other_device`.
When `all_clear` is true the server sets `sd_cards.card_status = clear_ready` and writes a `clear_ready` custody event. The agent must **not** offer clearing unless this call returned `all_clear: true` and `policies.clear_card_enabled` is true.

### `POST /agent/cards/{card}/cleared`
Request: `{ "deleted": [ { "media_id": "MED-7F3A91C2", "path": "E:/DCIM/100MEDIA/FILE0001.MP4", "size": 1932735283, "mtime": 1769000000 } ], "kept": [] }`
Response: `{ "card": { "id": 31, "card_status": "cleared" } }`
Rules: only clips listed as eligible are accepted; each deletion is one audit row.

## 5. Tagging

| Method | Path | Purpose |
|---|---|---|
| GET | `/agent/clips?event_id=&status=undecided` | This device's clips with their latest saved values and local path. `status`: `undecided`, `tagged`, `discarded`, `failed`. Builds the tagging list and rebuilds the sync queue after a restart |
| GET | `/agent/tag-form` | Form configuration (also inside `/agent/device/config`) |
| POST | `/agent/clips/{media}/tag` | Save values; server computes the filename; clip is queued for sync |
| POST | `/agent/clips/{media}/discard` | Reason required |
| POST | `/agent/clips/{media}/undiscard` | Undo, audited |
| POST | `/agent/clips/{media}/renamed` | Agent confirms the physical rename |
| POST | `/agent/clips/{media}/deleted` | Agent detected that the local file was deleted |

### `POST /agent/clips/{media}/tag`
Request:
```json
{ "revision": 1,
  "values": { "full_name": "Mary Wanjiku", "age": 34, "condition": "asthma",
              "region": "nairobi", "consent_status": "yes", "consent_note": null, "notes": "" } }
```
Response `200`:
```json
{ "media_id": "MED-7F3A91C2", "tag_status": "tagged", "revision": 2,
  "display_filename": "MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4", "storage_state": "queued" }
```
Errors: `422` with per-field messages; `409 { error: "revision_conflict", "current_revision": 3, "current_values": {…} }`; `423 { error: "meeting_closed" }`.
The server creates a `media_metadata_revisions` row, sets `tag_status`, sets `storage_state = queued` and raises `upload_priority` by 1 for each flag.

### `POST /agent/clips/{media}/renamed`
Request: `{ "filename": "MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4", "local_path": "D:/Gate1/2027-01-NAIROBI/SD-014/MARY_…__7F3A91C2.mp4" }`. Updates the device copy path and `media.file_path`. With `"from_file_manager": true` the name is the person's own (they renamed the file in the folder; 04 section 9): it is kept as it is, the copy is `renamed`, audited as `media.renamed_in_folder`, and the answer says `named_so`, false when the name is not the clip's (the tagging screen then lists the clip as needing its name, and the person can give it back). If the clip is already stored, the server renames the NAS file in place (queued job) and updates `storage_path`.

### `POST /agent/clips/{media}/deleted`
Request: `{ "path": "…", "detected_at": "…" }`. Marks the device copy `deleted_by_user`, writes `media.deleted_locally_at`, raises one issue for the group leader and notifies them (as implemented in 3.5: `critical` while the clip is not on the server, since the footage is lost unless another copy exists, and `medium` once it is, the issue saying that nothing is lost; the issue's id is `ISS-DEL-<media id>`, so a second telling answers the same issue and raises nothing again; audited as `media.deleted_locally`). The clip leaves the device's list from then. `404 { error: "clip_not_here" }` when this computer holds no copy of it, `403 { error: "not_your_clip" }` for another editor's clip. This is how "prevents deletion" works in practice on a personal machine: every deletion is seen and escalated.

**As implemented (3.1).** Every route is written (as implemented in 3.5). Each is made by a device in the `agent.device` group of section 2, and each names the clip by its public id.

- A clip is changed only by its own editor: the signed-in account must be the clip's `editor_id`, else `403 { error: "not_your_clip" }`. A meeting takes no more changes from the editors once its close-out is `closed` or the meeting is `archived`: `423 { error: "meeting_closed" }`, on `tag`, `discard` and `undiscard`.
- `GET /agent/clips` lists the copies still on the computer (a copy in `present` or `renamed`), the newest copy first, whatever their clip's state. Each is `{ media_id, clip_tag, event: { id, code, name }, card: { id, label }, status, revision, values, display_filename, discard: { reason, note } | null, ingest_state, storage_state, local_path, size_bytes, sha256, original_filename, copied_at }`: `values` is the latest save's, or null before the first; `status` is `undecided` (`pending`), `tagged`, `discarded`, or `failed` for a copy that failed or could not be read. `status=` and `event_id=` narrow the list; any other `status` is `422`. The list is what the tagging screen is made of and what rebuilds the sync queue after a restart.
- `GET /agent/tag-form` answers `{ tag_form }`: the same object as in `/agent/device/config` (02 section 3).
- `tag`. `revision` is the revision the device last saw. A clip is revision 1 before its first save; a save that goes through writes the next revision (the row of 02 section 1.4, with the whole values, the name, who saved it, from which device, and the optional `reason`), so the first save answers `revision: 2`. A save that carries a revision the clip no longer has is `409 { error: "revision_conflict", current_revision, current_values }` and writes nothing; the device asks for the clip again and shows what it holds now. A save is `409 { error: "clip_not_copied" }` until the copy is `local_verified`. A value that is wrong is `422` in the shape every refused form of the server has: `{ message, errors: { field: [sentence, …] } }`, one sentence per field in the server's words, and a key the form does not have under `errors.values`. The checks are in the order above: another editor's clip, a closed meeting, a copy not there, the revision, then the values.
- The calls carry no `Idempotency-Key`: a save is safe to repeat because a save sent again carries the revision it was made against, which the clip no longer has.
- A save sets `tag_status = tagged`, the clip's columns, `form_version` (a checksum of the form as it was set when the clip was saved), and `storage_state = queued` unless the clip is already `stored`, which stays there (the server's file is renamed by the job of 3.3). `upload_priority` is not raised: a clip has no flag before Phase 5, so there is nothing to raise it by.
- `discard` takes `reason` (one of `tag_form.discard_reasons`) and an optional `note` of 500 characters. A clip that is on the server already is not set aside from the editors' computers: `409 { error: "clip_stored" }`; taking stored footage out is the work of a later release (3.3 and Phase 6). It sets `tag_status = discarded`, keeps the reason in `discard_reason` and the note in `extra_metadata.discard_note`, and sets `storage_state = skipped` (a clip that was `not_queued` stays so). The values are kept, and no revision is written: setting a clip aside is not a change of its form. `undiscard` is `409 { error: "not_discarded" }` when the clip was not set aside, and otherwise brings it back to `pending`, with `storage_state = not_queued` when it was `skipped`, and the note goes with it (the audit log keeps why it was set aside).
- `renamed` takes `filename` and `local_path`. The name must be the clip's `display_filename` exactly, else `409 { error: "filename_mismatch", expected }` and the device asks for the clip again; a computer that holds no copy of the clip is `404 { error: "clip_not_here" }`. It keeps the copy's path, its state (`renamed`) and `rename_count`, and `media.file_path`, and answers `{ media_id, filename, local_path, stored }`: `stored` says whether the server has the file, in which case its name is the job's to change (3.3).
- A search for clips by whom they are about (`GET /media/search`, by name, condition, region or card) now finds them whatever the case: the database behind the server tells upper case from lower case, where the one before did not.

**As implemented (3.3).** A save of a clip that is `stored` and whose file does not carry the new name queues `RenameStoredClip` on the `media` queue: the file takes the clip's name in its own folder, never over anything (the next free number is added before the ending when another file has the name, as for an arriving upload), and `storage_path` follows; the audit log has `media.renamed_on_server`. A file that another clip is stored by as well (the same bytes, arrived twice) keeps its name, since one file serves both records: `media.file_kept` says so with the other clip's id. A file that carries the name already, number or not, is left alone, so a save under the same name moves nothing; a file that is not there is said and tried again. The device's telling of a rename (`renamed`) is retried by the agent until it arrives (04 section 7): `filename_mismatch` is the server's word for the name, and the copy takes it.

## 6. Upload (renamed clips only)

Every call in this section is made by a device: besides the bearer token, the request carries `X-Agent-Id` naming a device that belongs to the signed-in account and is approved. A withdrawn device gets `403 { "error": "device_revoked" }`, one waiting for approval `403 { "error": "device_pending" }`, and a device that is unknown or someone else's `403 { "error": "device_not_recognised" }` (the same answer, so that ids cannot be probed). The clip is named by its public id.

| Step | Method and path | Notes |
|---|---|---|
| 1 | `POST /agent/clips/{media}/upload/init` | Body `{ "size_bytes": n, "sha256": "…" }` (64 hex characters) |
| 2 | `GET /agent/clips/{media}/upload` | Where the upload stands (for resume) |
| 3 | `PUT /agent/clips/{media}/upload` | One chunk per request |
| 4 | `POST /agent/clips/{media}/upload/complete` | Server verifies and stores |
| — | `POST /agent/clips/{media}/upload/cancel` | Agent gives up for now |

These calls need no `Idempotency-Key`: each is safe to repeat on its own (see each step).

**Init** answers `201 { "media_id", "upload_id", "token", "offset", "chunk_bytes", "waiting" }`. The token is 48 random characters; the server keeps only its hash. `waiting` is `null` when the upload holds a slot, otherwise `{ "queue_position": 3, "retry_after": 5 }`.

- Asked again by the same device for the same file, it answers `201` with the same `upload_id`, the offset reached so far and a new token (the old one stops working). A device that restarted and lost its token continues from where it was.
- Asked again after the upload ended (given up, failed, expired), it starts a new upload from zero.
- `200 { "media_id", "duplicate_of", "storage_state": "stored", "storage_path", "sha256", "size_bytes" }` when the clip is stored already, or when a clip with the same SHA-256 is stored (the agent skips the upload; the clip shares that file). Audited as `media.upload_skipped_duplicate`.
- `409 { "error": "clip_not_tagged" }` for a clip that is not renamed, `409 { "error": "clip_discarded" }`, `409 { "error": "file_changed_since_copy" }` when the hash differs from the one recorded for the clip, `409 { "error": "upload_in_progress" }` when another device is uploading it, `403 { "error": "not_your_clip" }` for another editor's clip.
- `503 { "error": "storage_unavailable", "retry_after": 120 }` when the landing folder cannot be written or has no room.

**Status** answers `200 { "media_id", "upload_id", "state", "offset", "total_bytes", "chunk_bytes", "waiting" }`, `404 { "error": "no_upload" }` when the clip has no upload in progress.

**Chunk** request: headers `X-Upload-Token`, `X-Upload-Offset`, `Content-Type: application/octet-stream`; body is at most `chunk_bytes`. The body is sent with its `Content-Length`, never as a stream of unknown length: the server's nginx does not take those.
- `200 { "offset": 50331648 }`.
- `409 { "error": "offset_mismatch", "offset": 33554432 }` tells the agent to resume from the server's offset. The offset is what is really in the file: if the end of the part file was lost with a power cut, the answer carries the smaller number of bytes that are there.
- `422 { "error": "empty_chunk" | "chunk_too_large" | "chunk_exceeds_size" }`.
- `429 { "error": "upload_busy", "reason": "no_slot", "retry_after": 5, "queue_position": 3 }` when every upload slot is taken; `429 { "error": "upload_busy", "reason": "bandwidth", "retry_after": 1 }` when the device is sending faster than its allowance. The agent shows the position and retries.
- `403 { "error": "upload_token_rejected" }`, `409 { "error": "upload_not_active" }`.
- `503 { "error": "storage_unavailable", "retry_after": 120 }`. A chunk refused with `503` leaves the file and the offset as they were.
- A chunk sent again because its answer was lost is refused with `409` and the server's offset; nothing is written twice.

**Complete**: the server hashes the `.part` file, compares it with the clip's `checksum` and size, moves it atomically to `masters/<meeting-code>/<editor-id>/<display_filename>`, sets `storage_state = stored` with `storage_path`, `storage_sha256`, `storage_bytes` and `storage_verified_at`, and answers `200 { "media_id", "duplicate_of": null, "storage_state": "stored", "storage_path", "sha256", "size_bytes" }`. Asked again, it answers the same `200` (audited once). A file that is already at that path is never overwritten; the clip is stored next to it with `--2` in its name.

- `422 { "error": "hash_mismatch" }`: `storage_state = failed`, `storage_error = hash_mismatch`, the part file is removed, audited as `media.upload_failed`. The agent shows *Retry* and uploads again from zero.
- `422 { "error": "upload_incomplete", "offset", "total_bytes" }` when not every byte has arrived; the upload goes on.
- If the server stops during the check, the upload is left `verifying`; the sweeper finishes it within half an hour, or the device asks again.

**Cancel** answers `200 { "media_id", "storage_state": "queued" }`: the part file is removed and the clip goes back to the queue. Asked twice, the second call gets `409 { "error": "upload_not_active" }`.

Slots are counted from the upload records (`media_uploads`) under one database lock, so they are right again by themselves after any restart. Priority: flagged clips, then the oldest. An upload that holds a slot but sends nothing for two minutes gives it up. One device holds at most `upload.parallel_per_editor` slots, and its bytes are taken out of an allowance of `upload.per_editor_mb_s` (`0`: no limit) with room for two chunks, so one editor cannot take the link. Chunks are not counted against the general request limit; the other four calls are.

`gate1:uploads:sweep` runs every minute: an upload that has not moved for 24 hours becomes `expired` and loses its part file (the clip goes back to `queued`, nothing is lost), one left `verifying` for half an hour is finished, and part files that belong to no upload are removed.

## 7. Oversight, notifications, playback, Broadcast

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/oversight/overview?event_id=` | admin, team-lead, group-leader | Meeting totals and pipeline counts |
| GET | `/oversight/groups?event_id=` | same | Per-group totals; group leaders get only their groups |
| GET | `/oversight/editors?event_id=&group_id=` | same | Per-editor live counts |
| GET | `/oversight/editors/{user}/clips?event_id=&status=undecided` | same | The actual undecided, failed or unsynced clips |
| GET | `/oversight/exceptions?event_id=` | same | Action-first list (see 05-oversight) |
| GET | `/oversight/export?event_id=` | same | CSV of the editor board |
| POST | `/oversight/editors/{user}/nudge` | same | Body `{ "message": "Card SD-014 is needed at camera 4" }` (optional). Sends a notification to the editor. Audited |
| GET | `/notifications` · POST `/notifications/{id}/read` · POST `/notifications/read-all` | any staff | In-app notifications |
| GET | `/clips/{media}/stream-url` | admin, team-lead, group-leader, qa, qa-lead, editor (own clips), broadcast | `{ "media_id", "proxy_url", "original_url", "thumb_url", "expires_at", "proxy_state" }`, signed links that last 10 minutes |
| GET | `/clips/{media}/file/{kind}` | whoever holds a signed link | The file itself (`kind` is `proxy`, `original` or `thumb`); nginx sends it |
| GET | `/clips/{media}/download-url` | broadcast, admin, team-lead | `{ "media_id", "url", "expires_at", "filename", "size_bytes", "sha256" }` |
| GET | `/broadcast/search?event_id=&q=&condition=&region=&age_min=&age_max=&date_from=&date_to=&flagged=&page=` | broadcast (+ admin, team-lead read) | Tagged and stored clips only; only `broadcast.visible_fields` |
| GET | `/broadcast/flagged?event_id=` | same | Priority queue |
| POST · DELETE | `/clips/{media}/flag` | all staff roles | Flag or unflag for Broadcast |
| POST | `/broadcast/downloads` | broadcast, admin, team-lead | Body `{ "media_ids": [...] }` → `{ "manifest": [ { "media_id", "filename", "url", "size_bytes", "sha256" } ] }` and one `download_events` row per clip |
| POST | `/clips/{media}/download-complete` | same | Body `{ "bytes": n, "sha_ok": true }` completes the audit row |
**Broadcast answers (as built, 5.1, 5.2 and 5.4).** The library is the named, stored clips of a meeting whose person did not say no to being filmed (`consent_status` is not `no`; a clip whose consent was never written is shown as every other one is) and that has not been removed from the server. `GET /broadcast/search` takes `event_id` (the meeting in progress by default; `404 { "error": "no_active_event" }` without one), `q`, `condition`, `region`, `age_min`, `age_max`, `date_from`, `date_to` (the day the camera wrote the file, from `source_mtime`), `flagged`, `page` and `per_page` (at most 100), and answers `{ "event", "fields", "total", "page", "pages", "clips": [...] }`: flagged first, latest flagged first as the queue has them, then the newest made; nothing is equal in the end (the id settles it), so a page never repeats or loses a clip. A filter is applied only over a field Broadcast may see: with `full_name` not in `broadcast.visible_fields`, a search by `q` matches the clip code alone, and the age cannot be filtered at all. `GET /broadcast/flagged` answers the same shape for what has been flagged, latest first. Each clip is `{ "media_id", "filename", "duration_seconds", "size_bytes", "flagged", "flagged_at", "thumb_url", "proxy_url", "proxy_state", "expires_at" }` followed by the visible fields in the order shown (`full_name`, `age`, `condition`, `region`, `event: { id, code, name }`, `date` as the day in the meeting's time, `clip_tag`); nothing else leaves the server: not the consent, its note, the editor, the computer, the card, the camera or a path. The links are the signed ones of `stream-url`. `POST /clips/{media}/flag` and `DELETE` are for every member of staff and not for Broadcast (`403`); a clip not in the library answers `409 { "error": "not_in_library" }`, and one whose person said no `409 { "error": "consent_no" }`; each is audited as `media.flagged` or `media.unflagged`. `POST /broadcast/downloads` with `{ "media_ids": [...] }` (at most 500, repeats once) answers `{ "manifest": [...], "missing": [ { "media_id", "reason" } ], "expires_at" }`, one signed link as `download-url` gives it, and one `download_events` row per link (`source` `manifest`; `single` for a link asked for by itself). `POST /clips/{media}/download-complete` with `{ "bytes": n, "sha_ok": true }` completes the asking person's open row and answers `404 { "error": "no_download" }` when none is; a `sha_ok` of false is audited as `media.download_sha_mismatch`.

**The editor's own numbers (as built, 4.4).** `GET /agent/oversight/me`, behind the device check, answers `{ "ok": true, "event", "updated_at", "counts", "card", "alerts", "presence" }` for the meeting in progress: this one editor's row of the board, counted by the same query and the same definitions, so what the editor sees and what the leader sees never disagree. Without a meeting in progress it answers `404 { "error": "no_active_event" }`. The agent reads it on every tick (04, section 11), and reads `/notifications` the same way.

**Oversight answers (as built, 4.1).** Every board is counted on the server from the records and kept five seconds per (meeting, scope). An admin or the coordinator sees every active group of the meeting; a group leader only the groups they lead, and a group or an editor outside that answers `403 { "error": "not_in_scope" }`; an editor is refused by the route. An editor is on a board as a member of a group in scope who holds the editor role.

- `overview` answers `{ "event": { "id", "code", "name" }, "updated_at", "headline": { "loaded", "renamed", "undecided", "on_nas", "needs_action" }, "cards_in_hand", "cards_overdue", "cards": [ { "card_id", "label", "status", "editor_id", "minutes", "overdue" } ], "editors_online", "editors_expected", "nas": { "free_bytes", "free_share", "hours_left" }, "hourly": [ { "hour", "loaded", "renamed" } ], "preview_backlog": { "count", "oldest_minutes" }, "open_issues": { "warning": 2 } }`. `hourly` groups by the clock of the meeting and gives each hour as an instant. A figure the server cannot read (no storage mounted) is `null`, never a guess.
- `groups` answers `{ "event", "updated_at", "groups": [ { "group_id", "name", "editors_online", "editors_total", "cards_in_hand", "cards_overdue", "loaded", "renamed", "undecided", "on_nas", "failed", "decided_share", "needs_action" } ] }`, the groups with the most to act on first. A group of the meeting with no editors yet is on the board with zeros.
- `editors` answers `{ "event", "updated_at", "editors": [ { "user_id", "name", "phone", "agent_id", "presence", "last_seen_at", "card", "counts", "decided_share", "disk", "alerts" } ] }`. `card` is `null` or `{ "label", "minutes", "overdue" }`; `counts` is `{ "loaded", "copying", "verified", "copy_failed", "renamed", "corrected", "discarded", "undecided", "sync_queued", "syncing", "on_nas", "sync_failed", "sync_stuck", "deleted_locally", "backlog_bytes" }`; `disk` is `null` or `{ "type", "free_mb", "encryption" }`. `presence` is `online` (seen within `oversight.stale_after_seconds`), `stale` (seen within a day) or `off`. `alerts` names the exceptions of 05 section 3.5 that are true for the row. A clip counts as `deleted_locally` while its copy is `deleted_by_user` or `missing` and the clip is not `stored`. Rows needing action come first, in this order: a clip deleted locally, an overdue card, sync stuck, a copy or sync failure, an editor away with undecided clips, a risk of the computer; the rows with nothing to act on follow.
- `editors/{user}/clips?status=` takes `undecided`, `failed` (copy failed, unreadable or sync failed), `unsynced` (named and not on the server) and `deleted_locally`; anything else is `422 { "error": "bad_status" }`. It answers `{ "event", "editor": { "id", "name" }, "status", "clips": [ { "media_id", "clip_tag", "filename", "ingest_state", "tag_status", "storage_state", "size_bytes", "copied_at", "storage_failed_at" } ] }`, newest first, at most 500.
- `exceptions` answers `{ "event", "updated_at", "total", "exceptions": [ { "type", "severity", "editor", "count", "card", "risk", "phone", "action", "message" } ] }` (the middle five only when they apply; `phone` with *Call*), most severe first, each with the button of 05 section 3.5 (`nudge`, `view`, `call`, `view_device`, `open_storage`, `view_queue`) and a sentence ready to show.
- `export` sends `text/csv; charset=UTF-8` as an attachment: a first line naming the meeting and the time, then the editor board with one column per number.
- `nudge` answers `201 { "notification": { … } }`: a row in `notifications` for the editor (`type` `nudge`, `data` `{ "event_id", "from" }`), audited as `oversight.nudge`. Without words of its own it says "Your leader asks you to look at Gate 1 now."
- `notifications` answers `{ "unread": 2, "notifications": [ { "id", "type", "severity", "title", "body", "data", "read_at", "created_at" } ] }`, unread first, then the most severe (`critical`, `warning`, `info`), then the newest, at most 50; alerts made in one round of the clock share a time, so among equals the one made last comes first. An alert's `type` is its rule (`card_overdue`, `card_very_overdue`, `deleted_locally`, `sync_stuck`, `copy_problem`, `offline_with_undecided`, `no_encryption`, `hard_disk`, `low_disk`, `nas_space`, `preview_backlog`, `undecided_near_close`) and its `data` carries `key`, `event_id`, `alert: true`, `escalated` when it was raised a level and `closed_at` once it stopped being true. `read` answers `404` for a notification that is not the signed-in person's own. Notifications stay until read; nothing deletes them on a timer.
- `POST /issues/{issue}/escalate` (`{reason?}`; QA, QA leads, group leaders and administrators) marks the issue `escalated`, audits it with the reason, and tells the next role up: a notification of the type `issue_escalated` to every coordinator and administrator but the one who escalated, `{issue: true, issue_id, media_id}`, leading to Issues; `critical` for an issue rated high or critical, `warning` otherwise. Told once while the issue stays escalated: said again, nobody is told again. No person filmed is in it (S-14). `IssueEscalationTest`.

**Watching.** `stream-url` answers `{ "media_id", "proxy_url", "original_url", "thumb_url", "expires_at", "proxy_state" }`. `proxy_url` is set once the preview exists; `thumb_url` once the picture exists; `original_url` only for admin, group-leader, qa and qa-lead (a team lead, Broadcast and an editor get the preview alone), and every link to the original is audited as `media.original_url_issued`. A clip that is not on the server (indexed by the earlier agent, or still uploading) answers with no links. An editor asking about another editor's clip gets `403 { "error": "not_your_clip" }`; the other backup roles are refused by the route.

A browser's video tag cannot send a bearer token, so a link is signed (`expires` and `signature`): it lasts ten minutes, is tied to one clip and one kind of file, and is the permission. `GET /clips/{media}/file/{kind}` checks the signature and hands the file to nginx with `X-Accel-Redirect: /gate1-files/<masters|proxies|thumbs>/<path>`; nginx serves it from a location that is `internal`, so no request from outside reaches those folders. Without the prefix in the settings the server sends the bytes itself (for a developer's machine and the tests). Files are not counted against the request limit, because a video tag asks for many ranges.

**Taking out.** `download-url` answers `{ "media_id", "url", "expires_at", "filename", "size_bytes", "sha256" }` for a stored clip, and `409 { "error": "not_stored" }` for one that is not. Each is audited as `media.download_url`.

`GET /media/{mediaId}/playback-source` keeps its path. It answers as `stream-url`, with the `source` object the dashboard's players read today next to it: `{ "type": "server_proxy", "url": <proxy_url>, "available": true }`, or `offline` ("Only on the editor's machine") for a clip that is not on the server, `failed` when the preview could not be made, and `preparing` while it is being made. The players move to `proxy_url` with the playback work of Phase 5.

**Previews.** Storing a clip starts `ProcessStoredClip` on the `media` queue: the clip is read (duration, size, encoding), one picture is taken for the lists (`thumbs/<clip id>.jpg`), and the preview is made (`proxies/<meeting code>/<clip id>.mp4`, H.264, `proxy.height` pixels high, preset `proxy.preset`; `proxy.enabled` switches it off). `media.proxy_state` goes `pending → processing → ready | failed`; a file ffmpeg cannot read is `failed` at once, anything else is tried again. The work is safe to run twice.

### Close-out (Phase 6; behaviour in 05-oversight, section 6)

| Method | Path | Who | Rules |
|---|---|---|---|
| GET | `/closeout?event_id=` | admin, team-lead, group-leader | One row per editor with clips in the meeting (a group leader: their own groups): undecided, sync pending, sign-off state, minutes since close-out started |
| POST | `/closeout/start` | admin, team-lead | Body `{ "event_id": 7 }`. `closeout_state → open`, sign-off rows created for every editor with clips |
| POST | `/closeout/signoffs/{signoff}/sign-off` | admin, team-lead, group-leader (own groups) | `409 { error: "signoff_not_ready" }` unless the state is `ready` |
| POST | `/closeout/signoffs/bulk-sign` | same | Body `{ "event_id": 7, "group_id": 3 }`. Signs every `ready` sign-off in the scope |
| POST | `/closeout/signoffs/{signoff}/exempt` | admin | Body `{ "reason": "…" }` (required) |
| POST | `/closeout/upload-untagged` | admin | Body `{ "media_ids": [ "…" ], "reason": "…" }`. `403 { error: "untagged_upload_disabled" }` unless `events.upload_untagged_allowed` |
| POST | `/closeout/untagged-allowed` | admin | Body `{ "event_id": 7, "allowed": true }`. The meeting's flag, kept with the meeting and audited |
| POST | `/closeout/finish` | admin | Body `{ "event_id": 7 }`. `409 { error: "signoffs_open", "count": 2 }` while any sign-off is `open` |
| GET | `/closeout/export?event_id=` | admin, team-lead, group-leader | The per-editor summary as CSV; since 6.3e with `on_backup_disk`, `backup_clips` and `backup_percent` after `on_server` |

**As built (6.1, the server).** `GET /closeout` answers `{ "event": { "id", "code", "name", "status", "closeout_state", "closeout_started_at", "closed_at", "closed_by", "end_date", "minutes_since_start", "open_signoffs", "block_close", "may_close" }, "totals": { "editors", "without_signoff", "open", "ready", "signed_off", "exempt", "undecided", "sync_pending", "uploaded_untagged", "backup_on_disk", "backup_clips", "backup_percent" }, "editors": [...], "may_start", "updated_at" }`. An editor row is `{ "user_id", "name", "phone", "agent_id", "group_ids", "groups", "presence", "undecided", "sync_pending", "sync_failed", "copy_failed", "deleted_locally", "loaded", "renamed", "discarded", "on_nas", "backup", "signoff", "may_sign", "may_exempt" }`, where `backup` is `{ "clips", "on_disk", "percent" }` of the clips that count for the second copy (renamed or kept without a name), counted by the backup service (6.3e), counted by the same query as the oversight board (`undecided` is a copy on the computer with no name yet; `sync_pending` is `sync_queued + syncing`; a sync failure is shown and does not keep a sign-off from being ready). `signoff` is `null` before the close-out starts and then `{ "id", "state", "undecided_count", "sync_pending_count", "uploaded_untagged_count", "minutes" (in that state), "ready_at", "signed_off_by", "signed_off_at", "exempt_reason" }`. Rows come with what keeps the meeting open first, the most outstanding on top, then what waits to be signed. The meeting in progress is the default; `event_id` names another, also a closed one. `start` may be sent again: it only adds the sign-offs of editors who got clips since, and answers the board; `409 { "error": "meeting_closed" }` once closed. `sign-off` on an editor outside a group leader's groups is `403 { "error": "not_your_group" }`; `exempt` is `409 { "error": "signoff_signed" }` for a signed editor and may be sent again for an exempted one with a new reason; `bulk-sign` answers the board with `signed`, how many it signed. `finish` on a meeting whose close-out never started makes the sign-offs and reads them once before deciding; `409 { "error": "meeting_closed" }` when it is already closed. Every step is audited: `meeting.closeout_started`, `meeting.signoff_signed`, `meeting.signoffs_signed`, `meeting.signoff_exempt`, `meeting.closeout_state`, and `meeting.closed` with the per-editor summary in its values. `gate1:closeout` runs every minute for every active meeting: a sign-off becomes `ready` by itself when nothing is outstanding (and `open` again if something is, until it is signed), the meeting is `open` while no sign-off is resolved, `in_progress` once some are and `ready` when none is open, and a meeting whose last day has reached `oversight.close_warning_time` starts by itself. Three alerts come with it, each with `data.closeout`: `signoff_open` (warning; to the editor's leaders and the editor) for a sign-off open `escalation.sla_minutes` after the start, `signoff_ready` (warning; to the leaders) for one ready and unsigned as long, and `closeout_ready` (info; to the coordinators and the administrators) while the meeting is ready to close. `closeout.block_close` (boolean, true) is a setting: while true, an open sign-off keeps the meeting from closing. `GET /agent/oversight/me` carries `closeout: { "state", "started_at", "signoff", "undecided", "sync_pending" }` for the agent's banner. Decisions taken while building: closing a meeting leaves its `status` as it is, so its Broadcast library, its boards and its exports stay reachable; an administrator archives it on Data protection (the retention report, below) when the work on it is done.

**As built (6.2, upload as untagged).** A clip kept without a name has `tag_status = untagged`: a third decided state, next to `tagged` and `discarded`, set only by `POST /closeout/upload-untagged` (an administrator; `403 { "error": "untagged_upload_disabled" }` while the meeting's flag is off, `422 { "error": "reason_required" }` without a reason, `409 { "error": "meeting_closed" }` once closed). Each clip asked for must be of the meeting, undecided (`pending`), with a verified copy on a computer, and not already going to the server; one that is not is named in `refused` with why (`not_in_meeting`, `already_untagged`, `decided`, `no_copy`, `already_going`) and nothing is written for it. A clip kept is queued as it is (`storage_state = queued`, `upload_queued_at`), with `untagged_reason`, `untagged_by` and `untagged_at` on the clip and one `media.upload_untagged` audit row per clip. The answer is the board with `queued` (the media ids, once each) and `refused`. The agent's sync takes it as any queued clip (`GET /agent/clips` says `status: "untagged"`); a save on it from an editor is `409 { "error": "clip_untagged" }`, while setting it aside stays the editor's. Stored, it goes under `masters/<meeting>/untagged/` by the name the camera gave the file, with the masters folder's own rule against overwriting (`FILE0001.mp4`, then `FILE0001--2.mp4`, since every card has a FILE0001). It is never in the Broadcast library (named clips only) and cannot be flagged for it. The page reaches it from the Close-out board: the clips to offer are `GET /oversight/editors/{user}/clips?status=undecided` (the oversight board's list), the choice and the reason are the administrator's, and the answer's `refused` is shown clip by clip. On the board each editor row has `untagged: { "count", "stored", "pending" }` and `may_untag` (an administrator, the flag on, the meeting not closed, clips still to name); `event.untagged_allowed`; `totals.uploaded_untagged`, counted from the clips. A kept clip on its way counts as sync pending, so the editor's sign-off stays open until it has reached the server (the "block close" of the plan); `meeting_signoffs.uploaded_untagged_count` is kept current by `gate1:closeout`. Decisions taken while building: the flag is set by its own audited endpoint rather than through the meeting's edit form, so the one dangerous switch has one place; a kept clip may still be set aside by its editor, since the footage is theirs.

**Backup drives (6.3a, as built).** One registry: `backup_drives` (02, section 2.9). The earlier agent endpoints `/agent/backup-drive/bind`, `/agent/backup-drive` and `/agent/backup-drives` are gone: nothing called them, and they let any editor add a drive. The storage team's endpoints of the earlier registry (`/backup/*`: `disk/register`, `create`, `verify`, `coverage`, `pending`, `analytics`, …) stay as they were, on drives: a drive's id may be sent as `backup_drive_id` or under its earlier name `backup_disk_id`, and their answers keep `disk_id` as the same id next to `backup_drive_id`.

**Backup disks (6.3b, as built).** The second copy of every renamed clip, and of every clip kept without a name, is made at each editor's desk on registered disks, for what is new only (07, 6.3). The server is the one record; the agent reports and the server counts.

Called by the editor's agent (the `agent` group, `X-Agent-Id`):

| Route | What |
|---|---|
| `POST /agent/backup/disk/seen` | A disk was plugged in: `{token}` (read from the marker file) or the computer's facts `{hardware_id, fs_uuid, label, capacity_bytes, free_bytes, filesystem}`. Answers `{ok, registered, marked, usable, state, disk, message?, current_for_me?, verify_due?, plan?}`; `state` is `unknown`, `unmarked`, `in_service`, `lost`, `needs_check` or `retired`. Only `in_service` is usable and carries the plan. A run the app left open on the disk is ended by it |
| `POST /agent/backup/disk/bind` | `{code, …facts}`: the first desk marks a registered disk with the lead's code. Answers as `seen` for a disk in service, and `disk.token` is what the marker file holds. `current_for_me` says whether this is the disk to bring to this editor's desk and `has_current` whether the editor has one at all: with both false the disk is the editor's first, and the agent starts at once (04, section 16); with `has_current` true and `current_for_me` false it waits for the person's word. `404 code_unknown`; `409 disk_already_marked`, `disk_known` (the hardware is another disk's), `disk_retired`. Audited `backup_disk.marked` |
| `GET /agent/backup/disk/{drive}/plan` | `{ok, disk, current_for_me, verify_due, root, meeting_folder, editor_folder, unnamed_folder, clips, to_copy, bytes}`: the editor's clips not yet verified on this disk, oldest first, each `{media_id, clip_tag, filename, unnamed, sha256, bytes, renamed_at}`. `filename` is the master's name on the server; `sha256` is what the copy must hash to (null until the server has one). `409 disk_not_in_service` |
| `GET /agent/backup/disk/{drive}/checklist` | Every copy the server believes is on the disk, to be read back file by file: `{ok, root, copies: [{media_id, path, sha256, bytes, editor_id}]}` |
| `POST /agent/backup/disk/{drive}/checked` | `{results: [{media_id, state}]}` with `ok`, `missing`, `mismatch` or `unreadable`. Answers `{ok, disk, problems}`; keeps `last_verified_at`, sets the next one and clears `needs_check`. Audited `backup_disk.checked` |
| `POST /agent/backup/disk/{drive}/detached` | The disk was unplugged: a run open on it at this computer ends `disk_removed` |
| `POST /agent/backup/runs` | `{drive_id, planned, triggered}`: a run starts, and the disk becomes the editor's current one. `201 {ok, run: {id, started_at}}`; `409 disk_not_in_service`, `no_meeting` |
| `POST /agent/backup/runs/{run}/progress` | `{copied, failed, skipped, bytes}` as the computer counts them |
| `POST /agent/backup/runs/{run}/end` | `{reason, copied, failed, skipped, bytes, failure}` |
| `POST /agent/backup/replicas` | `{drive_id, run_id?, items: [{media_id, sha256, bytes?, path?}]}`: what the computer wrote, each with the hash of the file it wrote. Answers `{ok, copied: [media_id], refused: [{media_id, reason}]}` with the reasons `not_yours`, `bad_hash` and `hash_mismatch`. A copy counts (`is_verified`) only when its hash is the server's; one refused is kept on record with its problem and never counted. Audited `backup.copy` once per copy and `backup.copy_refused` once per refusal. Said again, a copy changes nothing |

A run may be spoken of only by the computer that started it (`403`).

The backup team's dashboard and what the team does (what is on the disks is counted on plain rows, kept five seconds and forgotten at once by every write that changes it, 6.3g; `GET /backup/summary`: administrators, team leads, group leaders, backup leads and the backup team; `GET /backup`: administrators, the team lead, backup leads and the backup team; `event_id` is optional, the meeting in progress by default):

| Route | Who | What |
|---|---|---|
| `GET /backup` | readers | The report of the meeting, with the day's rounds settled as it is read: `{event, team, editors, disks, rounds, runs, problems, settings, updated_at}` |
| `GET /backup/summary` | readers | `{event, team, editors}`: what leaders need, one line per editor (each with `group_ids`), the team's numbers counted over the editors listed. Administrators, the coordinator and the backup team get the whole meeting; a group leader gets their own editors only, and the numbers over those (05, O-3; 6.3e) |
| `GET /backup/editors/{user}/clips?status=not_yet` (or `on_disk`) | readers | `{editor, status, clips}`: one editor's clips, each with the disks it is on |
| `GET /backup/export` | readers | The report as a CSV: editors, disks, runs |
| `POST /backup/disks` | a backup lead, an administrator | `{label, purpose?, capacity_bytes?, location?, custodian?, note?}` registers a disk: `201 {ok, disk, code}`. `409 label_taken`. Audited |
| `PATCH /backup/disks/{drive}` | a backup lead, an administrator | The disk's facts; its label is still used once (`409 label_taken`). Audited |
| `POST /backup/disks/{drive}/assign` | a backup lead, an administrator | `{user_id}`: the disk to bring to this editor next. `409 disk_not_assignable` while it is lost or retired |
| `POST /backup/disks/{drive}/lost` (`{note?}`), `/found`, `/retire` | a backup lead, an administrator | A disk's state (02, section 4.8); `409 disk_not_now` for a disk found that was not lost, or lost that is retired. Audited |
| `POST /backup/rounds/skip` | the backup team | `{at, user_id, reason}`: an editor is skipped this round. Audited |
| `POST /backup/rounds` | a backup lead, an administrator | Settles the day's rounds now, as `gate1:backup` does every minute |
| `GET /settings/clear-card` · `PUT /settings/clear-card` (`{enabled: boolean}`) | an administrator (the coordinator reads) | `{enabled}`; the switch of 06 S-11. `PUT` audited `settings.clear_card` with before and after; said again, nothing is recorded |
| `PUT /backup/settings` | a backup lead, an administrator | `{round_times?, every_hours?, verify_every_days?}`; `422 bad_setting`. Audited |

Shapes. `team`: `editors, complete, clips, bytes, on_disk, percent, not_yet, not_yet_bytes, disks_in_use, copied_today, runs_today, failed_today, last_backup_at, hours_left, overdue`. An editor line: `user_id, name, groups, clips, bytes, on_disk, percent, disks: [{id, label, clips, bytes, current}], current_disk, new_clips, new_bytes, last_backup_at, last_run, overdue, running`. A disk: `id, label, state, purpose, capacity_bytes, used_bytes, free_bytes, filesystem, location, custodian, note, registered_at, registered_by, marked_at, last_used_at, last_seen_at, full_at, lost_at, last_verified_at, next_verification_at, verification_due`, and in the report `editors: [{user_id, name, current, clips, last_at}], clips, bytes`. A run: `id, disk, backup_drive_id, triggered, planned, copied, failed, skipped, bytes, started_at, ended_at, end_reason, failure, open, percent`, and in the report `editor, user_id`. `rounds`: `rounds: [{at, hour, state: upcoming | open | closed, lines: [{user_id, name, disk, new_clips, new_bytes, state, reason, by, run}]}], current, next, times`. `problems`: `{kind, severity, text}` with `kind` one of `no_disk, overdue, copy_missing` (a file found gone, changed or unreadable when a disk was read back, while the clip is on no disk in service; since 6.3g), `unmarked, disk_full, disk_nearly_full, verification_due, not_seen, run_failed`, and `user_id`, `disk_id` or `run_id` as the kind needs.

A round's outcome is a notification of the type `backup_round` (`info` when every line is done, `warning` otherwise), told once per round to backup leads, the team lead and administrators, with `{backup: true, event_id}`.

Phase 6 also adds `/removal-requests/*`, specified in 07-delivery-plan. The replica service and `GET /replicas` planned earlier are not built: the second copy is the one made at the desks, above.

### Local cleanup (Phase 6, 6.4; behaviour in 05-oversight, section 7; the computer's part in 04, section 17)

The server decides what a computer may clean and when, from its records; the computer does it and says what became of each copy. A clip somebody kept is cleaned only when it is `stored` and has a copy on a backup disk in service whose hash is the server's, at both moments: when the copy goes to the computer's trash, and again before it is purged. A copy in the trash whose clip is no longer safe is put back.

| Endpoint | Who | What |
|---|---|---|
| `GET /agent/cleanup/plan` | a device | `{enabled, trash_folder, meetings: [{id, code, name, closed_at, trash_from, purge_after_days, held}], trash: [item], purge: [item], put_back: [item]}`. An item: `media_id, copy_id, event_id, clip_tag, filename, path, trash_path, bytes, why` with `why` one of `closed` (the meeting closed and the clip is safe elsewhere), `unkept` (nobody kept it, when the policy says so) and `removed` (6.5), and `purge_at_once` for a removal's copy. Covers every closed meeting the computer holds copies of; a held meeting is left alone altogether, except for removed clips, which go whatever the policy, the hold or the meeting's state (below) |
| `POST /agent/cleanup/report` | a device | `{items: [{media_id, action, trash_path?, path?, error?}]}` with `action` one of `trashed, purged, put_back, missing, failed`, at most 500 at a time. Answer: `{answered: [{media_id, action, ok, state, error, trash_path, path}], trashed, purged, put_back, missing, failed}`. A copy the server finds it may no longer clean is answered `ok: false, error: keep_it, action: put_back` with where it was, and the computer puts it back; a purge before its day is `too_soon`; a report said again changes nothing |
| `GET /cleanup/board` | an administrator, the coordinator | `{ok, policy, trash_folder, meetings: [card], updated_at}`; `?event_id=` for one meeting. A card: `id, code, name, in_progress, closed_at, state, trash_from, purge_from, purge_after_days, held: {at, by, reason} \| null, started_at, announced_at, finished_at, with_copies, to_clean, to_clean_bytes, kept_back, on_computer, on_computer_bytes, in_trash, in_trash_bytes, purged, purged_bytes, gone, may_hold, may_release, may_start, computers: [{agent_id, editor_id, editor, computer, online, last_seen_at, and the same numbers}]`. `state` is one of `open, disabled, held, waiting, cleaning, done, nothing` |
| `GET /cleanup/policy`, `PUT /cleanup/policy` | an administrator | `{enabled, trash_after_days (0 to 365), purge_after_days (1 to 90), unkept}`; every value is checked before anything is kept (`422 bad_setting` with the key and a sentence). Audited |
| `POST /cleanup/meetings/{event}/hold` (`{reason}`), `/release`, `/start` | an administrator | A closed meeting's cleanup held with the reason, released, or started today instead of on its day. `409 meeting_open`, `held`, `already_started`, `not_held`; `422 reason_required`. Audited |

The policy lives in `system_settings` as `cleanup.*` and is read through `App\Support\CleanupPolicy`; until an administrator switches it on nothing is cleaned. A copy's state (02, section 1.2) gains `trashed` and `purged`, with `trashed_at, trash_path, purged_at, cleanup_reason` on the row. The clock's `gate1:cleanup` (every fifteen minutes) says once, as an audit row and a notification of the type `cleanup` (`{cleanup: true, event_id}`, leading to Data protection), when a meeting's cleanup begins and once when its computers are clean.

### Removal requests (Phase 6, 6.5; behaviour in 05-oversight, section 7; 06, S-18)

A clip leaves the server only when an administrator asks for it with a reason and a second administrator approves. The job removes the master, the preview and the picture; the clip is `removed` from then on.

| Endpoint | Who | What |
|---|---|---|
| `GET /removal-requests` | an administrator, the coordinator | `{ok, requests: [card], open, waiting, carried_out, failed}`; `waiting` is what this administrator may approve. A card: `id, code, state, reason, event \| null, requested_by, requested_at, reviewed_by, reviewed_at, review_note, done_at, error, clips, bytes, removed, failed, pending, left: {computers, disks}, disks: [{id, label, state: in_service \| lost \| retired \| unmarked, copies, erased}], items: [{media_id, clip_tag, filename, editor, state, bytes, error, on_computer}], may_approve, may_refuse, may_cancel, may_retry` |
| `POST /removal-requests/lookup` | an administrator, the coordinator | `{clips: [id or tag]}` → each with the clip it names and `may_request`, or `why` (`not_found`, `legacy`, `removed`, `requested`, `not_stored`); the clip's tag is unique, so it names one clip as its id does |
| `POST /removal-requests` | an administrator | `{reason (3 to 1000 letters), clips: [id or tag] (1 to 200)}`. Every key is read first and the ones that cannot go are said in `refused`; `422 reason_required`, `nothing_to_remove`. The other administrators and whoever asked are told (`type removal`, `{removal: true, id}`, leading to Data protection). Audited `removal.requested` |
| `POST /removal-requests/{id}/approve` (`{note?}`) | an administrator other than whoever asked | `409 own_request`, `not_open`. Dispatches `RemoveStoredClips`. Audited `removal.approved` |
| `POST /removal-requests/{id}/refuse` (`{note}`) | an administrator other than whoever asked | `409 own_request`; `422 note_required`. The clips are no longer asked for. Audited `removal.refused` |
| `POST /removal-requests/{id}/cancel` | whoever asked, before it is approved | `409 not_yours`. Audited `removal.cancelled` |
| `POST /removal-requests/{id}/retry` | an administrator | The clips that stayed are asked for again |
| `POST /agent/backup/disk/{drive}/erased` | a device | `{items: [{media_id, state: erased \| missing \| failed}]}` → `{erased, missing, failed, refused}`. Only the copy of a removed clip that was asked for is ever erased (`refused: not_asked` otherwise). Audited `backup.copies_erased` |

What follows from a removal, with no call of its own: the disk's plan (`GET /agent/backup/disk/{drive}/plan`) gains `erase: [{media_id, path, bytes}]`, the copies on that disk to erase while it is at the desk, whoever's desk; the cleanup plan (above) names the clip's copies on computers with `why: removed, purge_at_once: true`, and the heartbeat's `cleanup_due` is true for them even with the policy off; the upload of a removed clip is refused `409 clip_removed`, as are its tagging, setting aside and taking back; it is in no library, no count and no plan to copy. The copies on a disk are not read back as copies, and a copy of a removed clip said to be made again is refused.

### The retention report (Phase 6, 6.6; behaviour in 05-oversight, section 7; 06, section 5)

What each closed meeting holds on the server, where its second copies are, and whether it may be archived. Nothing here moves or removes a file.

| Endpoint | Who | What |
|---|---|---|
| `GET /retention/board` | an administrator, the coordinator, the backup lead and the backup team | `{ok, policy: {archive_after_days}, meetings: [card], totals, updated_at}`; `?event_id=` for one meeting. A card: `id, code, name, status, closed_at, days_since_closed, days_left, archive_from, archived, archived_at, archived_by, archive_note, clips, bytes, on_disks, not_on_disks, disks: [{id, label, state: in_service \| lost \| retired \| unmarked, clips}], on_computers, on_computers_bytes, removed, may_archive, reasons: [{code, n?, day?}], state: may_archive \| waiting \| not_ready \| archived`. A reason's code is `not_closed`, `no_disk`, `not_on_disks`, `on_computers` or `too_recent`. `totals`: `meetings, archived, may_archive, may_archive_bytes, bytes, on_computers, not_on_disks`. Closed and archived meetings only, the newest closing first |
| `PUT /retention/policy` | an administrator | `{archive_after_days: 7 to 3650}`; `422 bad_setting`. Audited `retention.settings` |
| `POST /retention/meetings/{event}/archive` (`{note?}`) | an administrator | Marks the meeting archived as a record (`status = archived`, with who, when and the word). `409 already_archived`; `409 not_ready` with every `reasons`. Audited `retention.archived` |

The clock's `gate1:retention` (daily) says once, as an audit row and a notification of the type `retention` (`{retention: true, event_id}`, leading to Data protection), when a meeting may be archived: to the administrators, the coordinator and the backup team, since the masters leave the server by their hands.

### The record (the Audit page; behaviour in 06, section 5)

**As built (7.4).** `GET /audit-logs?search=&action=&entity_type=&date_from=&date_to=&page=&per_page=` (administrators) answers a page of entries, the newest first and, within the same second, by their number, each `{ "id", "user_id", "user_role", "action", "target_type", "target_id", "entity_type", "entity_id" (the same two, by the name the screens give them), "old_values", "new_values", "reason", "ip_address", "user_agent", "device_id", "created_at", "prev_hash", "entry_hash", "user": { "id", "name", "email", … } }`; `search` looks in the action, the target's type and the person's name and address. `GET /audit-logs/{id}` answers one entry; `GET /audit-logs/stats` the counts (`total`, `today`, `this_week`, `this_month`); `GET /audit-logs/actions` and `GET /audit-logs/entity-types` the actions and the target types there are (until 29 December 2026 the latter selected a column that does not exist and failed, so the page's filter by it had never worked). `POST /audit-logs/verify` walks the whole chain and answers `{ "verified", "checked", "problem", "problem_entry", "last_hash", "at" }`, with the words of `gate1:audit-verify` (`AuditLog::verify()` serves both); the check is itself recorded as `audit.verified`. The database refuses any change to a row of the record (06, section 5).

### Settings (the Settings page; behaviour in 08, section 11)

**As built (7.4).** Every route here is an administrator's. `GET /settings/general` answers `{ "app_name", "app_url", "app_url_in_use", "require_approval", "allow_self_registration" }` and `PUT /settings/general` takes `{ "app_name", "app_url" (nullable, a URL), "require_approval", "allow_self_registration" }`: `allow_self_registration` off refuses `POST /auth/register` (`403`), so that only an administrator's account or an invitation makes one; `require_approval` on leaves a self-made account `pending` until an administrator approves it. `GET /settings/smtp` answers the mail account with a kept password as `••••••••`; `PUT /settings/smtp` takes `{ "smtp_host", "smtp_port" (1 to 65535), "smtp_username", "smtp_password", "smtp_encryption" (tls, ssl, none), "smtp_from_address", "smtp_from_name" }` and reads the mask as "keep it"; `POST /settings/smtp/test { "email" }` connects with what was saved and writes to the address, `400 { "success": false, "message" }` when it cannot. The server sends through this account when someone forgets a password, asks for an account, is approved or refused, or is invited by mail; until the server is named nothing is sent and the log says so.

**The dashboard's address, in one rule (`App\Support\Frontend`).** The administrator's setting `app_url` when it is a real address; else what the installer gave the server (`FRONTEND_URL`, which the NAS compose file sets from `GATE1_SITE`); else the server's own address (`APP_URL`) under `/dashboard`. Never a developer's machine (`localhost`, `127.0.0.1`, `::1`, with or without a port): until 29 December 2026 the setting's seeded default was `http://localhost:3000`, and the password reset, the invitation and the approval mailed from a real server all led there. `GET /settings/general` therefore answers `app_url` empty when none is kept and `app_url_in_use` with the address in use; `PUT` keeps an empty or a developer's address as none. The same rule builds the invitation link (above), the invitation and the approval mails and the password reset.

### Groups (the Groups page; behaviour in 08, section 11)

**As built (7.4).** `GET /groups?event_id=&per_page=` answers a page of groups, each `{ "id", "group_code", "name", "description", "event_id", "leader_id", "leader_phone", "is_active", "leader": { "id", "name", … }, "event": { … }, "members_count", "open_issues" }`: every group for administrators and the coordinator, their own only (`leader_id` is them) for a group leader. `GET /groups/{id}` and `GET /groups/{id}/members` answer one group (with `members` and the counts) and its members, each `{ "id", "name", "email", "media_today", "open_issues", "is_online" }`; since 29 December 2026 another group's id is refused to a group leader with `403 { "error": "not_your_group" }`, as the manual promised and as the close-out route already did (until then any leader read any group's members and their contact details). `POST /groups`, `PUT /groups/{id}`, `POST /groups/{id}/members` and `DELETE /groups/{id}/members` are administrators' alone (`409 { "error": "User already in group" }` for a member added twice). `store` takes `{ "name", "description", "leader_id", "leader_phone", "event_id" }`; the meeting in progress when none is named, and `409 { "code": "NO_ACTIVE_EVENT" }` without one; a meeting not yet started may be named, so that its groups are made ahead of the day. The `group_code` is the next `G-nn` over every group, removed ones included, since the code is looked up over all groups and is unique over all of them: until 29 December 2026 it was counted within a meeting, and the first group of every meeting after the first was refused with a server error. A group's leader is given the leading role when the group is made and when the leader is changed (until 29 December 2026 only when made, so a new leader could not see the group); the one before keeps the role. Audited: `group.create`, `group.update`, `group.add_member`, `group.remove_member`.

### The meetings (the Events page; behaviour in 08, section 11 and 05, section 6)

**As built (7.4).** `GET /events?status=draft|active|completed|archived&per_page=` (every signed-in account) answers a page of meetings, newest first, each `{ "id", "name", "code", "description", "location", "start_date", "end_date", "status", "closeout_state", "closed_at", "archived_at", "media_count", "groups_count", "healing_cases_count", "creator": { "id", "name" } }`. `GET /events/active` answers the one with `status` `active`, or `null`. `POST /events`, `PUT /events/{id}`, `POST /events/{id}/activate` and `POST /events/{id}/complete` are for administrators and the coordinator (`admin,team-lead`, "runs the meeting"): until 29 December 2026 the route named the coordinator and the controller's own check, from Phase 1, refused them, so the page the manuals sent the coordinator to answered 403. `store` takes `{ "name", "description", "location", "start_date", "end_date" }` (days, not hours; `end_date` on or after `start_date`) and makes the `code` (`EVT-<year>-<six>`); `update` takes the same and refuses `status` (`422`, the field prohibited): a meeting's standing changes by its own ways only, started and completed here and archived on Data protection, where the reasons not to are read. `activate` on an archived meeting is `409 { "error": "An archived meeting is a record and cannot be started again", "code": "MEETING_ARCHIVED" }`. While another meeting has `status` `active`, `activate` without `force` is `409 { "error": "Another event is already active", "code": "ACTIVE_EVENT_EXISTS", "active_event": { "id", "name", "code", "start_date", "end_date", "status", "closeout_state", "closed_at" } }`, so that the switch is made knowing what is still open there; with `force` that meeting is marked `completed` (audited `event.auto_complete`) and its close-out is left as it stands, since a sign-off can still be finished on it. `complete` marks a meeting `completed` whatever its close-out; nothing is closed by it. The page asks for both first. Audited: `event.create`, `event.update`, `event.activate`, `event.auto_complete`, `event.complete`.

### Accounts, invitations and many at once (the Users page; behaviour in 08, section 11)

**As built (7.4).** `GET /users?search=&role=&status=&page=` (administrators) answers `{ "data": [ { "id", "name", "email", "phone", "is_active", "created_at", "roles": [ { "id", "name", "slug" } ] } ], "current_page", "last_page", "total", "per_page" }`. `POST /users` (administrators) takes `{ "name", "email", "phone", "password", "roles": [slug], "is_active" }`: the password eight characters at least, at least one role. `PUT /users/{id}` is for an administrator or the account's own person; the roles and `is_active` only by an administrator, a password only with `current_password` by the person themselves. `POST /users/{id}/toggle-status` and `DELETE /users/{id}` are administrators' (`422 { "error": "Cannot deactivate your own account" }` for one's own; an account is soft-deleted, so its name stays on its rows). `GET /users/roles`, `POST /users/bulk-import`, `GET /users/import-template` and `GET|POST|DELETE /users/invitations` are for every manager (`admin,team-lead,group-leader,qa-lead,backup-lead`), each for the roles `User::getManageableRoles()` lets them give: an administrator every role but `broadcast`, a coordinator every leading role with QA, the backup team and editors, a group leader `editor`, a QA lead `qa`, a backup lead `backup`. `bulk-import` takes `{ "users": [ { "name", "email", "phone" } ] (1 to 500), "role", "group_id", "send_invitations" }` and answers `{ "results": { "created": [ { "id", "name", "email", "temp_password", "invitation_token" } ], "skipped": [ { "row", "email", "reason" } ], "errors": [] }, "summary": { "total", "created", "skipped", "errors" } }`: an address that is already there is skipped; with `send_invitations` false, which is what the page sends, each account's password to start with is in `temp_password`, shown once. `POST /users/invitations` takes `{ "role", "group_id", "max_uses" (1 to 500; 100), "expires_days" (1 to 30; 7) }` and answers the invitation with its `link`: `{the dashboard's address}/register?token=…` (the rule under *Settings*, below), so that on a server a link never leads to a developer's machine. The server does not send a link: the page shows it to be copied. `GET /users/invitations` answers the links that still work (`uses_count < max_uses` and not expired; a manager who is not an administrator sees their own only) with `uses_count`, `remaining`, `group_name`, `created_by` (the name) and `expires_at`; `DELETE /users/invitations/{id}` stops one at once. Every step is audited: `user.create`, `user.update`, `user.toggle_status`, `user.delete`, `user.bulk_import`, `invitation.create`, `invitation.revoke`.

### The cameras (the Cameras page; behaviour in 08, section 11)

**As built (7.4).** `GET /cameras?event_id=&search=&status=&group_id=&per_page=` (administrators and the coordinator) answers a page of the meeting's cameras by their number, each `{ "id", "camera_id", "camera_number", "group_id", "event_id", "model", "serial_number", "status" (active, inactive, maintenance), "notes", "group": { "id", "group_code", "name", … }, "cards_of_the_meeting": [ { "id", "sd_label", "card_status", "camera_number", "current_event_id", "last_seen_at" } ], "cards_of_the_meeting_count" }`. The cards are those whose number names this camera and whose meeting is this one, in the order they were first seen: what the computers have reported, not a binding. `search` looks in the code, the model and the serial number; a filter sent empty is no filter (until 30 December 2026 an empty one matched nothing, and the page sent it empty). `GET /cameras/stats` answers `{ "total", "active", "inactive", "maintenance", "with_cards", "without_cards" }` for the meeting. The meeting in progress is read when none is named, and `409 { "code": "NO_ACTIVE_EVENT" }` without one; the page always names one. `POST /cameras` (administrators) takes `{ "camera_id", "group_id", "model", "serial_number", "status", "notes" }` and reads the camera's number from the code, its first run of digits (`422 { "code": "INVALID_CAMERA_ID" }` without one): the camera belongs to the meeting of its group. `PUT /cameras/{id}` takes the same; a change of group moves the camera to that group's meeting. **Since 30 December 2026 the code and the number are unique within a meeting, not over every meeting** (a unique index on `event_id, camera_id` and one on `event_id, camera_number` replace the two that were global), as the owner confirmed: the next meeting may have its camera 1 and its `CAM-001` again, and within one meeting a second camera with the same code or the same number is refused at the field (`422 { "errors": { "camera_id": [ "Another camera of this meeting has this code." ] } }`); until then no meeting after the first could have a camera 1. `DELETE /cameras/{id}` soft-deletes the camera and records `camera_deleted`; its clips keep the number of their camera. `POST /cameras/{id}/bind-sd` and `POST /cameras/{id}/unbind-sd` remain and set `current_sd_card_id`, which nothing reads; the page no longer offers them (D-26).

### The accounts waiting for approval (the Approvals page; behaviour in 08, section 11)

**As built (7.4).** `GET /registrations/pending?page=` (administrators, the coordinator and group leaders) answers a page of twenty of the people who asked for their own account while *a new account waits for approval* was on (03, settings), the newest first, each `{ "id", "name", "email", "phone", "registration_notes", "created_at", "groups": [ { "id", "group_code", "name" } ] }` and nothing else of the account (until 30 December 2026 every column was answered); a group leader gets the people of the groups they lead and those of no group. `POST /registrations/{id}/approve` takes `{ "group_id" (required), "notes" (at most 500) }`: the account becomes active and approved, is given the editor's role and joins the group; the note is kept on the account and not sent; the person is mailed, and `user.approve_registration` is recorded. `POST /registrations/{id}/reject` takes `{ "reason" (at most 500) }`: the account is refused, the person is mailed with the reason when one was given, and `user.reject_registration` is recorded. Both answer `404` for an account that is not waiting (already decided), `403 { "error": "You can only approve users for their own groups" }` when a leader names a group they do not lead, and since 30 December 2026 `403 { "error": "You can only decide for people in your own groups" }` when a leader decides by the id for a person of another group, whom the list hid from them and whom they could until then refuse. A person refused keeps their address taken, so they cannot ask again with it (D-27). `POST /registrations/invite` cannot succeed: it would make an account with no password, which the table refuses, and since 30 December 2026 no page offers it (an invitation is a link made in Users). `POST /registrations/{id}/suspend` and `POST /registrations/{id}/reactivate` are an administrator's and are offered by no page.

### Who is on when (the Shifts page; behaviour in 08, section 11)

**As built (7.4).** `GET /shifts?event_id=&date=` (administrators, the coordinator and group leaders) answers the shifts of a day by the time each begins: `{ "date", "shifts": [ { "id", "event_id", "event_name", "user_id", "user_name", "group_id", "group_code", "group_name", "shift_date", "start_time", "end_time", "status" (scheduled, active, completed, missed, cancelled), "checked_in_at", "checked_out_at", "notes", "is_currently_active", "is_starting_soon", "is_online" } ], "by_time_slot", "summary": { "total", "scheduled", "active", "completed", "missed" } }`; `is_online` is in the day's list since 30 December 2026, as `GET /shifts/today-overview` says it of the day in progress. A group leader gets the shifts of the groups they lead only. `POST /shifts` takes `{ "event_id", "user_id", "group_id" (nullable), "shift_date", "start_time", "end_time" (H:i, after the start: a shift is within one day), "notes" }`. **Since 30 December 2026 a person is never in two places at once**: a shift overlapping another of the same person on the same day is refused with `422 { "errors": { "end_time": [ "Peter Ouma is already on that day from 08:00 to 16:00." ] } }`, touching not being overlapping, and `POST /shifts/bulk` checks every shift, against those there are and against each other, before making any. A group leader gives shifts only to the editors of the groups they lead, and only into those groups: `422` at `group_id` when none of theirs was named, `403` otherwise (until 30 December 2026 a leader could give a shift to anyone by the id, though the list showed them their groups' shifts only). `PUT /shifts/{id}` takes the same fields and changes a shift that has not begun; `DELETE /shifts/{id}` removes one: both `422 { "error": "A shift that has begun cannot be changed" }` and `"A shift that has been worked stays on record"` otherwise, and `403` for the shift of a group the leader does not lead (until 30 December 2026 a shift could be made but never changed or removed). `POST /shifts/{id}/check-in` and `check-out` are the person's own, or an administrator's or the coordinator's for anyone. Every one of these is recorded: `shift.made`, `shift.changed`, `shift.removed`, `shift.checked_in`, `shift.checked_out`. `GET /shifts/my-shifts` answers the signed-in person's shifts from today on, ten at most, with `next_shift`: since 30 December 2026 the first still to come or under way (until then the first of the list, which was a shift of today already left). An editor checks in and out of their own shift from the dashboard's Home page since 30 December 2026 (*An editor's own day*); until then no page offered it. The handoff routes (`POST /shifts/handoff`, `GET /shifts/handoff/{id}`, `POST /shifts/handoff/{id}/acknowledge`) are leaders' and are offered by no page.

### The operations center (the Operations center page; behaviour in 08, section 11)

**As built (7.4).** The page reads four routes for the meeting it names, the one in progress by default; each part is read when it is shown and again only when asked, except the queue, which is read every half minute while it is on screen. **Since 30 December 2026 the coordinator and a group leader read the first three**, which routes kept to administrators and group leaders although the manuals send the coordinator to this page; an editor is refused everywhere here, and a group leader reads their own editors' rows everywhere here (the queue's serious issues and the cards, which until then would have shown every group's, are theirs since 30 December 2026). `GET /dashboard/alerts?event_id=` answers `{ "summary": { "total", "critical", "warning", "info" }, "alerts": [ { "type" (deletion, early_removal, stalled_session, offline_editor, critical_issue), "severity" (critical, warning, info), "title", "message", "user", "created_at", "time_ago" } ], "generated_at" }`: the fifty most serious of the last day, the serious first and within them the newest, while `summary.total` counts them all; since 30 December 2026 the deletions are the meeting's (until then a clip deleted in any meeting stood in every meeting's queue). `GET /dashboard/sd-card-lifecycle?event_id=` answers `{ "summary": { "total_cards", "in_use", "available", "problematic", "total_sessions_all_time", "avg_reliability" }, "cards": [ { "id", "sd_label", "camera_number", "card_status", "last_seen_at", "last_editor", "total_sessions", "completed_sessions", "active_sessions", "early_removals", "reliability_score", "total_files_processed", "avg_session_minutes", "last_used", "status" } ], "problematic_cards", "in_use", "generated_at" }`, the meeting's cards by their name: a card is *to look at* when it has been copied from three times or more and taken out early in more than a fifth of them. Until 30 December 2026 the route answered a server error on every call (it asked the card for a relation the model does not have), and had it answered it would have listed every card of every meeting, with every card's last editor to every leader, and scored every card 100 (the score divided by a count that was not there). `GET /dashboard/time-analytics?event_id=` answers `{ "summary": { "avg_session_minutes", "avg_files_per_session", "files_per_hour_24h", "total_files_24h" }, "editor_efficiency": [ { "id", "name", "files_last_8h", "sessions_last_8h", "files_per_hour", "is_online" } ], "hourly_breakdown": [ { "hour", "files" } ] (the last twelve hours), "peak_hours": [ { "hour", "avg_files" } ] (the five hours of the day with the most clips this week), "bottlenecks": [ { "session_id", "editor", "camera", "files_detected", "files_copied", "progress", "duration_minutes", "status" } ], "generated_at" }`; until 30 December 2026 it answered a server error for everyone on this database, its peak hours being asked of it in MySQL's words. `GET /backup/coverage?event_id=` is the storage team's (*Backup drives*, section 7) and since 30 December 2026 stands in a group of its own: whoever looks after the meeting reads its numbers and `disks: null`; the disks, each with a `name` (its label, else *Drive* and its hardware id) and a `usage_percentage` (both dead since the two registries were merged), are the backup team's and an administrator's.

### What happened (the Activity page; behaviour in 08, section 11)

**As built (7.4).** `GET /activity-feed?event_id=&day=&kind=&before=&limit=` (administrators, the coordinator and group leaders) answers the day of one meeting, the meeting in progress when none is named (`409 { "code": "NO_ACTIVE_EVENT" }` without one, `422` for a meeting that is not there) and today when no day is: `{ "day", "event_id", "counts": { "cards", "issues", "shifts", "meeting", "all" }, "activities": [ { "id", "at", "cursor", "kind", "action", "who": { "id", "name" } | null, "about", "sentence" } ], "more", "generated_at" }`, the newest first, fifty at a time (`limit` up to a hundred) and the next page behind `before`, the `cursor` of the last entry shown; the counts are the day's whatever kind is asked for. **Nothing is written for it:** the answer is read from the server's own records when it is asked (`App\Services\ActivityService`), as 05, section 4 said the feed would be fed. The cards' movements are the custody events (`custody_events`, the meeting's) and the rest is the record's rows for the meeting's shifts, issues and own steps: `shift.*`, `issue.report`, `issue.acknowledge`, `issue.escalate`, `issue.resolve`, `event.activate`, `event.auto_complete`, `event.complete`, `meeting.closeout_started`, `meeting.signoff_signed`, `meeting.signoff_exempt`, `meeting.closed`, `meeting.cleanup_*`, `oversight.nudge`, `settings.clear_card`, `media.deleted_locally`, `media.upload_failed`; a clip's own naming, upload and watching are not in it. Each row is said in words after the name of who did it (*Jane Doe cleared SD-014, camera 14: 40 clips*, *arrived*, *The server switched the clearing of cards off*); the record has no meeting on its rows, so a row is the meeting's when what it is about is, and a removed shift is known by the fields the record kept of it. Whoever looks after the meeting reads everyone's rows; **a group leader reads their own, their editors' and the meeting's own steps** (a shift made for their editor by the coordinator, an issue reported on their editor's clip by QA), never another group's. Until 30 December 2026 the page read the `activity_feed` table, which nothing has ever written to (its model's fourteen logging methods are called by no one, so the page had always said that nothing happened), and `GET /activity-feed/stats` answered a server error on this database, its hours being asked of it in MySQL's words, which took the whole page down since it asked both at once; `stats` and `timeline` are gone since 30 December 2026 and nothing else read them. The table and the model stay, unwritten.

### The reports (the Reports page; behaviour in 08, section 11)

**As built (7.4).** `GET /reports` (administrators, the coordinator and group leaders) says what the signed-in person may read and take, by the rules of the routes below: `{ "reports": ["day", "meeting", "editors"], "downloads": [ … ], "generated_at" }`; the page shows those and no others. `GET /reports/daily-summary?event_id=&date=` is the day in numbers (today when no day is named): `{ "date", "copy_stats": { "sessions", "completed_sessions", "files_detected", "files_copied" }, "media_stats": { "total", "total_size", "valid", "warnings", "errors", "error_rate" }, "backup_stats": { "total", "verified", "total_size" }, "issue_stats": { "reported", "critical", "resolved" }, "editor_performance": [ { "name", "sessions_completed", "files_copied", "media_synced", "errors" } ], "generated_at" }`. `GET /reports/event/{id}` is the meeting in numbers: `{ "event": { "id", "name", "code", … }, "summary": { "total_media", "total_size", "backed_up_media", "backup_coverage", "verified_backups", "total_sessions", "completed_sessions", "total_issues", "resolved_issues" }, "quality": { … }, "by_group": [ { "group_code", "media_count" } ], "by_editor": [ { "name", "media_count" } ], "generated_at" }`; since 30 December 2026 a group leader reads it, their own groups and editors only. Until that day both answered a server error on this database: the day's comparisons were written in MySQL's words, its second copy asked a column that is not there and compared a boolean to 1, and the meeting asked the Group model for a `media` relation it does not have (a clip has no group; a group's clips are its members'); the meeting's `code` read a column that is not there. The downloads, each a CSV made when asked for and recorded (`media_exported`, `issues_exported`, `healing_cases_exported`, `editor_performance_exported`): `GET /export/media?event_id=&from_date=&to_date=` (every clip of the meeting: id, file, original file, type, duration, size, naming, editor, meeting, when brought in), `GET /export/issues?event_id=&status=&severity=&from_date=&to_date=` (the meeting's issues since 30 December 2026, the meeting having been ignored), `GET /export/healing-cases?event_id=&status=`, `GET /export/audit-logs?action=&from_date=&to_date=` (an administrator's; at most 10 000 entries), `GET /export/editor-performance?event_id=&from_date=&to_date=` (the last seven days by default) and `GET /export/backup-report?event_id=`. **Who takes which is who reads which page, since 30 December 2026:** the clips and the cases are whoever looks after the meeting's and a leader's own groups' cases (the cases were an administrator's alone and the clips were refused the coordinator, who reads the Media library); the issues are QA's and whoever looks after the meeting's (a leader their own groups'; the coordinator was refused); the editors' performance is the leaders' (the route said so and the controller refused the coordinator); the record is an administrator's; the second copy is the backup team's and an administrator's. Until that day the clips and the second copy asked the models for relations they do not have (`group` on a clip, `disk` on a backup), so neither had ever been made. `GET /reports/quick-stats` is gone: its storage count asked a clip for a group it does not have.

### The analytics (the Analytics page; behaviour in 08, section 11)

**As built (7.4).** Three routes, each for the meeting named or the one in progress, read by administrators and group leaders until 30 December 2026 and **since then by the coordinator too**, to whom the manuals send the page (the page asked them and was refused). `GET /dashboard/comparative?event_id=` answers `{ "editors": [ { "id", "name", "files_today", "files_yesterday", "files_this_week" } ], "groups": [ { "id", "group_code", "name", "member_count", "files_today", "files_yesterday", "files_this_week", "on_disks", "backup_percentage" } ], "by_day": [ { "date", "files", "backups" } ] (seven days), "generated_at" }`: the editors by name and the groups by code, the meeting's groups when one is named, a leader's own editors and groups; until 30 December 2026 the editors were ranked by the day's clips under the name `editor_leaderboard`, and a day's second copies were counted on the day of their clip rather than the day they were made. `GET /dashboard/incidents?event_id=&days=` (1 to 90; 7) answers `{ "summary": { "deletions", "early_removals", "filename_issues", "total" }, "deletions": [ { "id", "user", "file", "created_at" } ], "early_removals": [ { "id", "user", "card", "camera", "files_pending", "created_at" } ], "filename_issues": [ { "id", "issue_id", "user", "file", "description", "status", "created_at" } ], "period_days", "generated_at" }`, each list the newest first and at most a hundred long while the counts are whole: the clips deleted on a computer are the meeting's since 30 December 2026 and named by their file, a naming issue is one on the editors' clips whoever reported it, and the `repeat_offenders` the answer used to carry, people counted by incidents, is gone. `GET /dashboard/predictive?event_id=` answers `{ "pending_work": { "copies", "backups", "verification", "total" }, "processing_rate": { "files_per_hour", "files_last_4h" }, "eta": { "copies_minutes", "copies_formatted", "backups_minutes", "backups_formatted" }, "resources": { "online_editors", "recommended_editors", "workload_per_editor", "status" }, "editor_workload": [ { "id", "name", "is_online", "pending_files", "status" } ], "generated_at" }`; `status` is `quiet` or `stalled` when nothing has come in for four hours (until 30 December 2026 such a day was called `overstaffed` whenever anyone was at their computer), else `understaffed`, `optimal` or `overstaffed`. The page's other parts, the productivity of the day and the cards, are the Operations center's since 30 December 2026. Found while the page was built: a removal request's disks were listed in whatever order the database returned them; they are ordered by the disk and the copy since 30 December 2026.

### An editor's own day (the Home page; behaviour in 08, section 11)

**As built (7.4).** `GET /dashboard/my-day` is everyone's and answers only of the signed-in person, for the meeting in progress: `{ "meeting": { "id", "code", "name", "start_date" } | null, "updated_at", "counts": { "loaded", "copying", "verified", "copy_failed", "renamed", "corrected", "discarded", "undecided", "sync_queued", "syncing", "on_nas", "sync_failed", "sync_stuck", "deleted_locally", "backlog_bytes" }, "card": { "label", "minutes", "overdue" } | null, "alerts": [ … ], "presence", "last_seen_at", "disk": { "type", "free_mb", "encryption" } | null, "closeout": { "state", "started_at", "signoff", "undecided", "sync_pending" }, "issues": [ { "id", "issue_id", "type", "severity", "status", "file", "created_at" } ], "generated_at" }`. The counts, the card, the alerts, the presence and the disk are the board's own row for the person (`OversightService::mine`, the same the agent reads at `/agent/oversight/me`), counted once; so what a leader says from the board and what the editor sees agree, and nobody else's clips are in them. The issues are those still open (`open`, `acknowledged`, `in_progress`) on the person's own clips of the meeting, the newest first, twenty at most. Without a meeting in progress `meeting`, `counts`, `card` and `closeout` are null and the lists are empty: the page says so. It is read again every half minute while on screen. The shift, with arriving and leaving, is `GET /shifts/my-shifts` and the two step routes above (*Who is on when*).

## 8. Authorization for new endpoints

| Area | admin | team-lead (coordinator) | group-leader (group head) | qa / qa-lead | backup / backup-lead | editor | broadcast |
|---|---|---|---|---|---|---|---|
| Agent routes (cards, ingest, tag, upload) | ✓ with a device | ✓ with a device | ✓ with a device | – | – | ✓ with a device | – |
| Oversight | all groups | all groups | own groups | – | – | own counts | – |
| The editor's own day (`/dashboard/my-day`) and their shifts (`/shifts/my-shifts`, check-in, check-out) | own | own | own | own | own | own | own |
| Flag for Broadcast | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | – |
| stream-url | ✓ | proxy only | own group | ✓ | – | own clips | proxy |
| download-url, bulk download | ✓ | ✓ | – | – | – | – | ✓ |
| Broadcast search | ✓ | ✓ | – | – | – | – | ✓ |
| Close-out sign-off, exempt, upload-untagged | ✓ | sign-off | sign-off (own group) | – | – | – | – |
| Local cleanup: the policy, hold, release, start | ✓ | reads the board | – | – | – | the agent's plan and report with a device | – |
| Removal requests: ask, approve, refuse, take back, retry | ✓ | reads | – | – | – | – | – |
| The retention report: the days, archive a meeting | ✓ | reads the report | – | – | reads | – | – |
| The switch that stops the clearing of cards: `GET /settings/clear-card`, `PUT /settings/clear-card` (`{enabled}`) | ✓ | reads | – | – | – | – | – |

Row scope is applied in the query, not filtered after: a group leader's requests never read another group's rows.

## 9. Rate limits

| Limiter | Limit | Key |
|---|---|---|
| `auth` | 10 / min, and 5 failures / 15 min | IP and account |
| `api` (general) | 240 / min | user |
| `agent-reports` | 600 / min | device |
| `uploads` | by slots and by the device's bandwidth share, not by count (section 6) | device |
| `/health` | none | – |

## 10. Removed endpoints

| Removed | Reason |
|---|---|
| `/agent/stream/poll`, `/agent/stream/respond`, `/agent/stream/ws-token` | Tunnel retired (the server side is removed in 1.5; the agent's tunnel client follows at 1.7) |
| `/media/{id}/proxy-stream`, `/media/{id}/proxy-download` | Replaced by `stream-url`, `download-url` and the signed file route (removed in 1.5) |
| `POST /media/thumbnail` | Recorded a path but never wrote the image; the current agent never called it; thumbnails are now generated on the server (removed in 1.5) |
| `/work-allocation/*` | Written against columns that do not exist; no working UI |
| `/storage/*` | Rebuilt in Phase 6 on real data |
| `/media-deletion/*` (status, settings, trigger, tasks, complete), with `MediaDeletionController`, `media:process-deletion` and `MEDIA_DELETION_ENABLED` | Unsafe and broken, switched off since 0.5; removed in 6.4 and rebuilt as `/cleanup/*` and the agent's plan, where the server decides from its records and a copy goes to the trash before it is purged |
| `/agent/register`, `/agent/config`, `/agent/heartbeat` | Replaced by `/agent/enrol`, `/agent/device/config`, `/agent/device/heartbeat` (kept until the current agent is retired) |
| `GET /dashboard/admin`, `/dashboard/group-leader`, `/dashboard/qa`, `/dashboard/backup`, `/dashboard/editor` | The role dashboards of the dashboard's old Home page, which went on 30 December 2026: each role's Home reads its own page's routes now (Oversight, Backup, the Quality control page, `/dashboard/my-day`). `group-leader` asked a clip for a `group_id` it does not have, and `editor` counted the day's clips as *indexed* and asked a card of every copy. The frozen mobile app (`mobile-app/src/services/api.js`) still names them |
| `GET /dashboard/workflow-progress`, `GET /dashboard/live-operations` | Read by the old Home page's parts alone; `live-operations` had been read by nothing since the Oversight page came. The page's four methods without routes (`analyticsOverview`'s neighbours `mediaTrends`, `issuesTrends`, `userActivity`) go with the Quality control page's rebuild, which reads `overview` |
