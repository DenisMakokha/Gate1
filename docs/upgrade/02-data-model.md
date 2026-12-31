# 02 — Data model and state machines

Principles:
- **Additive first.** Existing columns stay; new behaviour uses new columns. PostgreSQL enums are not altered.
- **States are plain strings** validated in application code, so a new state never needs a migration.
- **The server counts from records**, never from counters sent by agents.
- **Nothing is hard-deleted** except upload parts and expired sessions.

## 1. New tables

### 1.1 `custody_events`
Every physical movement of a card.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| sd_card_id | FK sd_cards, cascade | |
| event_id | FK events, null on delete | meeting context |
| user_id | FK users, null on delete | editor |
| agent_id | FK agents, null on delete | device |
| type | string | see values below |
| files_count | integer, null | |
| bytes | bigint, null | |
| note | text, null | |
| metadata | json, null | |
| created_at | timestamp | |

`type`: `registered`, `relinked`, `received`, `copy_started`, `copy_paused`, `copy_resumed`, `copy_completed`, `verified`, `partial`, `clear_ready`, `cleared`, `removed`, `quarantined`, `lost`.
Indexes: `(sd_card_id, created_at)`, `(event_id, type)`, `(user_id, created_at)`.

### 1.2 `device_media_copies`
One row per clip per device. This is what makes "undecided", "deleted locally" and later cleanup exact.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| media_id | FK media, cascade | |
| agent_id | FK agents, cascade | |
| event_id | FK events, cascade | |
| editor_id | FK users, cascade | |
| path | text | absolute path on the device |
| sha256 | char(64) | full SHA-256 of the local copy |
| size_bytes | bigint | |
| state | string | `present`, `renamed`, `trashed`, `purged`, `missing`, `deleted_by_user` |
| rename_count | integer, default 0 | |
| verified_at | timestamp | when agent and server agreed |
| last_seen_at | timestamp, null | last heartbeat that confirmed the file |
| trashed_at | timestamp, null | moved to the computer's trash by the cleanup after its meeting closed (6.4); can be put back |
| trash_path | text, null | where it went |
| purged_at | timestamp, null | gone for good from the trash |
| cleanup_reason | string, null | `closed`, `unkept`, `removed` (6.5): why the copy was cleaned |
| created_at, updated_at | timestamps | |

Unique `(media_id, agent_id)`. Indexes: `(agent_id, state)`, `(editor_id, state)`, `(event_id, state)`.

**As implemented (6.4).** Migration `add_local_cleanup_fields`. A copy is `trashed` from the day the administrator's policy sets after the meeting closed, when its clip is on the server and on a backup disk in service with the server's hash (or nobody kept it, when the policy says so), and `purged` after its days in the trash, checked again at that moment; a copy in the trash whose clip is no longer safe elsewhere is put back and is `present` or `renamed` again. `events` gains `cleanup_held_at, cleanup_held_by, cleanup_hold_reason, cleanup_started_at, cleanup_announced_at, cleanup_finished_at`: an administrator's hold on one meeting, with its reason, a start before the day set, and the two moments the clock says once.

### 1.3 `media_uploads`
Resumable upload state.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| media_id | FK media, cascade, unique | one upload per clip |
| agent_id | FK agents, cascade | |
| editor_id | FK users, cascade | |
| token | char(64), unique | presented by the agent on every chunk |
| part_path | text | path of the `.part` file |
| offset | bigint, default 0 | bytes accepted so far |
| total_bytes | bigint | |
| chunk_size | integer | bytes |
| state | string | `initialized`, `uploading`, `verifying`, `completed`, `failed`, `cancelled`, `expired` |
| priority | integer, default 0 | higher first |
| slot_acquired_at | timestamp, null | |
| last_chunk_at | timestamp, null | |
| error | text, null | |
| expires_at | timestamp | stale uploads are swept |
| timestamps | | |

Indexes: `(state, priority)`, `(agent_id)`.

### 1.4 `media_metadata_revisions`
Every save of the tag form.

| Column | Type |
|---|---|
| id | bigIncrements |
| media_id | FK media, cascade |
| revision | integer |
| values_json | json (full tag values at this revision) |
| filename | string (resulting filename) |
| edited_by | FK users |
| edited_by_agent_id | FK agents, null |
| source | string: `agent`, `web` |
| reason | text, null (used for undo or correction notes) |
| created_at | timestamp |

Unique `(media_id, revision)`.

**As implemented (3.1).** Migration `create_media_metadata_revisions` (number 12 of section 6). A revision is never edited: it has no `updated_at`. The clip itself is revision 1 (what the ingest left: no values), so the first save of its form is revision 2 and each later save is the next one. `values_json` keeps only the form's own fields that have something in them (`full_name`, `age`, `condition`, `region`, `consent_status`, `consent_note`, `notes`), never an empty string. A revision outlives the person and the device who made it (`edited_by` and `edited_by_agent_id` become null when either goes) and goes with its clip. `media` has the relations `revisions` (every one, earliest first) and `latestRevision` (the highest number), which is what the tagging list and a conflict answer read.

### 1.5 `notifications`

| Column | Type |
|---|---|
| id | bigIncrements |
| user_id | FK users, cascade |
| type | string (`copy_failed`, `sync_failed`, `undecided_near_close`, `device_offline`, `storage_low`, `issue_raised`, `issue_auto_escalated`, `card_unreadable`, `local_deletion`, `signoff_*`) |
| severity | string: `info`, `warning`, `critical` |
| title | string |
| body | text |
| data | json, null (ids only, never person names) |
| read_at | timestamp, null |
| created_at | timestamp |

Indexes: `(user_id, read_at)`, `(user_id, created_at)`.

### 1.6 `meeting_signoffs`
Close-out state per editor per meeting.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| event_id | FK events, cascade | |
| editor_id | FK users, cascade | |
| state | string | `open`, `ready`, `signed_off`, `exempt` |
| undecided_count | integer | snapshot at sign-off time |
| sync_pending_count | integer | |
| uploaded_untagged_count | integer, default 0 | clips uploaded by admin action |
| exempt_reason | text, null | |
| signed_off_by | FK users, null | |
| signed_off_at | timestamp, null | |
| timestamps | | |

Unique `(event_id, editor_id)`.

### 1.7 `download_events`

| Column | Type |
|---|---|
| id | bigIncrements |
| media_id | FK media, null on delete |
| user_id | FK users |
| kind | string: `original`, `proxy`, `bulk` |
| bytes | bigint, null |
| sha_ok | boolean, null |
| started_at, completed_at | timestamps |
| ip_address, user_agent | strings, null |

### 1.8 `backup_runs`
One run of the backup at an editor's desk: a disk plugged in and the computer copying what is new (6.3).

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| event_id | FK events, cascade | the meeting |
| backup_drive_id | FK backup_drives, cascade | the disk |
| user_id | FK users, cascade | the editor at whose desk |
| agent_id | FK agents, null on delete | the computer that ran it |
| triggered | string | `plug`, `manual`, `round` |
| planned, copied, failed, skipped | unsigned integers, default 0 | |
| bytes | unsigned bigint, default 0 | |
| started_at | timestamp | |
| ended_at | timestamp, null | null while the run is open |
| end_reason | string, null | `finished`, `disk_removed`, `stopped`, `disk_full` |
| failure | text, null | the computer's words, when it stopped |
| timestamps | | |

Indexes: `(event_id, started_at)`, `backup_drive_id`, `(user_id, started_at)`.

### 1.9 `backup_drive_editors`
Which disks hold an editor's clips, and which of them is the one to bring next: the last one used at their desk.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| backup_drive_id | FK backup_drives, cascade | |
| user_id | FK users, cascade | the editor |
| current | boolean, default false | at most one true per editor |
| first_at, last_at | timestamps, null | the first and the last run at the desk on this disk |
| assigned_by | FK users, null | a lead who named the disk instead of the last one used |
| assigned_at | timestamp, null | |
| timestamps | | |

Unique `(backup_drive_id, user_id)`; index `(user_id, current)`.

### 1.10 `backup_rounds`
One line per editor per round of the day: the worksheet of the backup team.

| Column | Type | Notes |
|---|---|---|
| id | bigIncrements | |
| event_id | FK events, cascade | |
| at | timestamp | the round's hour |
| user_id | FK users, cascade | the editor |
| backup_drive_id | FK backup_drives, null on delete | the disk to bring (the editor's current one); null when there is none |
| new_clips | unsigned integer | what was not on the disk when the round opened |
| new_bytes | unsigned bigint | |
| state | string | `pending`, `done`, `partial`, `skipped`, `missed` |
| run_id | FK backup_runs, null on delete | the run that settled it |
| reason | text, null | why it was skipped |
| by | FK users, null | who skipped it |
| notified_at | timestamp, null | when the round's outcome was told |
| timestamps | | |

Unique `(event_id, at, user_id)`; index `(event_id, state)`.

### 1.11 `removal_requests`, `removal_request_items`

**As built (6.5; migration `create_removal_requests`).** A clip leaves the server only when an administrator asks for it with a reason and a second administrator approves (06, S-18; 05, section 7).

| Column | Type | Meaning |
|---|---|---|
| id, code | int, string unique | `RR-0007` |
| event_id | FK events, null | the meeting, when every clip is of one; null for several |
| reason | text | why, kept with the record |
| state | string | `requested`, `approved`, `done`, `failed`, `refused`, `cancelled` |
| requested_by, requested_at | FK users, timestamp | who asked |
| reviewed_by, reviewed_at, review_note | FK users, timestamp, text | the second administrator who approved or refused it, or whoever took it back, with their word |
| done_at, error | timestamp, text | when the job ran, and what stayed |
| clips, bytes | int, bigint | what it covers |

An item is one clip: `media_id`, `state` (`pending`, `removed`, `already_gone`, `failed`), `storage_path` and `proxy_path` as they were, `bytes`, `error`, `removed_at`; unique per request and clip.

The clip's row gains its two lifecycle moments: `removal_requested_at` while a request for it is open, `removed_from_storage_at` when its files are gone, with `storage_state = removed`: in no count and in no list, never uploaded again. `backups` gains `erase_asked_at` and `erased_at`: a copy on a disk of a removed clip is asked to be erased, and is when its disk is next at a desk; until then it is no longer a copy (`is_verified` false, `problem = removed`).

## 2. Changed tables

### 2.1 `media` (the clip)

| Group | Column | Type | Notes |
|---|---|---|---|
| Identity | clip_tag | char(8), unique, index | uppercase, from `media_id` suffix; embedded in filenames |
| Copy | ingest_state | string, default `discovered` | `discovered`, `copying`, `local_verified`, `copy_failed`, `unreadable` |
| Copy | ingest_error | text, null | |
| Copy | source_path | text, null | path on the card |
| Copy | source_mtime | bigint, null | identity check before clearing |
| Copy | local_verified_at | timestamp, null | |
| Tag | tag_status | string, default `pending` | `pending`, `tagged`, `discarded` |
| Tag | tagged_at, discarded_at, renamed_at | timestamps, null | |
| Tag | discard_reason | text, null | |
| Tag | consent_status | string, null | `yes`, `no`, `unknown` |
| Tag | consent_note | text, null | |
| Tag | extra_metadata | json, null | admin-added fields |
| Tag | form_version | integer, null | |
| Tag | revision | integer, default 1 | optimistic concurrency |
| Tag | display_filename | text, null | filename after rename |
| Sync | storage_state | string, default `not_queued` | `not_queued`, `queued`, `uploading`, `stored`, `failed`, `skipped`, and `removed` (6.5): gone from the server by a request |
| Sync | storage_path | text, null | relative to masters root |
| Sync | storage_sha256 | char(64), null | |
| Sync | storage_bytes | bigint, null | |
| Sync | storage_verified_at | timestamp, null | |
| Sync | upload_priority | integer, default 0 | |
| Sync | upload_queued_at, storage_error | timestamp, text | |
| Derived | proxy_state | string, default `pending` | `pending`, `processing`, `ready`, `failed`, `not_needed` |
| Derived | proxy_path | text, null | existing `thumbnail_path` reused |
| Derived | duration_seconds, width, height, codec, container | | from ffprobe |
| Broadcast | broadcast_flagged | boolean, default false | |
| Broadcast | flagged_at, flagged_by | timestamp, FK users | |
| Lifecycle | deleted_locally_at | timestamp, null | |
| Lifecycle | removal_requested_at, removed_from_storage_at | timestamps, null | 6.5: set by a removal request and its job (section 1.11) |

Existing `checksum` becomes the full SHA-256 of the source for all new clips. Existing `file_path` is the local path on the editor's machine.
New indexes: `(event_id, editor_id, ingest_state)`, `(event_id, editor_id, tag_status)`, `(storage_state, upload_priority)`, `(event_id, broadcast_flagged)`, `(camera_session_id)`, `(sd_card_id)`.

### 2.2 `sd_cards`

| Column | Type | Notes |
|---|---|---|
| volume_id | string, unique, null | volume UUID or serial as read by the OS |
| card_status | string, default `registered` | see state machine |
| last_seen_at | timestamp, null | |
| last_agent_id | FK agents, null | |
| last_editor_id | FK users, null | |
| current_event_id | FK events, null | |
| notes | text, null | |

The existing `hardware_id` stays for old rows; new detection uses `volume_id`.

### 2.3 `camera_sessions` (one per card insertion that copies)

| Column | Type | Notes |
|---|---|---|
| agent_id | FK agents, null | |
| state | string, default `active` | `active`, `paused_card_removed`, `completed`, `partial`, `failed`, `cancelled` |
| bytes_total, bytes_copied | bigint | |
| files_verified, files_failed, files_unreadable | integer | |
| completed_at, card_cleared_at | timestamp, null | |

### 2.4 `agents` (devices)

| Column | Type | Notes |
|---|---|---|
| device_type | string, default `editor` | `editor`, `backup_station` |
| enrollment_state | string, default `pending` | `pending`, `approved`, `revoked` |
| enrolled_by, approved_by | FK users, null | |
| approved_at, revoked_at | timestamp, null | |
| revoke_reason | text, null | |
| last_ip, os_version, app_version | strings, null | |
| working_root | text, null | |
| disk_type | string, null | `ssd`, `hdd`, `unknown` |
| free_disk_mb | bigint, null | latest heartbeat |
| encryption_enabled | boolean, null | OS disk encryption, reported by the agent |
| pinned_ca_fp | string, null | fingerprint of the certificate authority the device trusts |

### 2.5 `events` (meetings)

| Column | Type | Notes |
|---|---|---|
| timezone | string, default `Africa/Nairobi` | |
| closeout_state | string, default `not_started` | `not_started`, `open`, `in_progress`, `ready`, `closed` |
| closeout_started_at, closed_at | timestamp, null | |
| closed_by | FK users, null | |
| upload_untagged_allowed | boolean, default false | enables the admin "upload as untagged" action |

### 2.6 `audit_logs`

- `prev_hash` char(64), `entry_hash` char(64), index on `entry_hash`.
- `created_at` gets a database default of `now()`.
- A trigger rejects any `UPDATE` or `DELETE` on the table.

### 2.7 `users`

- No new column. The interface is English only (decision D-13), so there is no preferred-language field.

### 2.8 `roles`

- New row `broadcast`, seeded in `RoleSeeder`.

### 2.9 Phase 6 only: one drive registry

`backup_drives` gains `purpose`, `used_bytes`, `location`, `custodian`, `next_verification_at`, `last_verified_at`, `attached_to_agent_id`, `lost_at`. `backups.backup_disk_id` becomes `backup_drive_id`, and `backup_disks` is dropped after its rows are copied.

As implemented (6.3a, migration 23). A disk becomes a drive by its `hardware_id`: the name backup staff gave it is the drive's label (a label a station already gave it stands), its purpose, size and used bytes move with it, a disk that was retired or deleted is a drive that is retired, and every record of a copy follows it. `backup_drive_id` is then `NOT NULL` with the same cascade and the same uniqueness per clip and drive. `BackupDrive::inService()` is `active` and not lost; `verificationDue()` is the day past. `DriveRegistryTest` runs the merge itself on seeded rows.

As implemented (6.3b, migration 24). A disk is registered before any computer has seen it, so `hardware_id` is no longer required: it is filled the first time the disk is plugged in (its unique index stands, and what another disk is known by already is never taken). The drive also keeps `marker_token` (unique; written in the marker file `Gate 1/disk.json` when the disk is marked, so any computer knows it), `registration_code` (unique; the six characters a lead gives the first desk, used once), `registered_by`, `filesystem`, `free_bytes`, `marked_at`, `full_at`, `last_seen_at`, `attached_at`, `needs_check` (found again: read back before anything more goes on it) and `note`. `inService()` is: marked, `active`, not lost, not waiting for a read-back. The drive's state, as the dashboard says it: `unmarked`, `in_service`, `needs_check`, `lost`, `retired`.

`backups` keeps `agent_id` (the computer that made the copy), `run_id`, `bytes`, `checked_at` (the last read-back) and `problem` (`hash_mismatch`, `missing`, `unreadable`), with an index on `is_verified`. A copy is `is_verified` only while its `checksum` is the server's hash for the clip (the master's `storage_sha256`, else `checksum`, else the verified card copy's) and the last read-back found it.

**As implemented (6.6).** Migration `add_retention_fields`. `events` gains `archived_at, archived_by, archive_note`: a closed meeting archived as a record by an administrator, with a word; and `retention_announced_at`, when the clock first said it may be archived. Archiving moves nothing: it says that every kept clip is on a backup disk in service, no copy is left on a computer, and the days set have passed, so the masters may leave the server by hand and the disks are the only copy from then on.

### 2.10 `issues` (the review queue; 30 December 2026)

| Column | Type | Notes |
|---|---|---|
| escalated_by | FK users, null | who escalated it last; `Issue::escalate()` sets the three |
| escalated_at | timestamp, null | when |
| escalation_reason | text, null | their reason; every escalation is in `audit_logs` |

## 3. Configuration (in `system_settings`, no new table)

| Key | Default |
|---|---|
| `tag_form.required` | `{full_name:true, age:false, condition:true, region:true, consent:true}` |
| `tag_form.conditions`, `tag_form.regions`, `tag_form.discard_reasons` | admin-managed lists of `{value, label}`; seeded with the conditions asthma, diabetes, hypertension, malaria, pneumonia and other; the regions nairobi, mombasa, kisumu, nakuru, eldoret and other; the reasons unusable, duplicate, mistake and other |
| `tag_form.filename_template` | `{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}` |
| `tag_form.fields` | since 31 December 2026: what each of the five fields is called on the form (`label`), and for `condition` and `region` whether the editor types into the field (`kind` `typed`, the list offered as suggestions; the default) or chooses from the list alone (`chosen`); `{ "full_name": { "label": "Full name" }, "age": { "label": "Age" }, "condition": { "kind": "typed", "label": "Condition" }, "region": { "kind": "typed", "label": "Region" }, "consent": { "label": "Consent" } }`; told to the devices in the tag form's config |
| `upload.slots` | 8 |
| `upload.chunk_mb` | 16 |
| `upload.per_editor_mb_s` | 60 |
| `upload.parallel_per_editor` | 2 |
| `ingest.extensions` | `["mp4","mov","mts","m2ts","mxf","avi"]` (files treated as clips) |
| `ingest.sidecars` | `["jpg","thm","xmp","wav","nrt"]` (copied and cleared with a clip of the same base name) |
| `devices.auto_approve` | true (devices of active editors assigned to the meeting are approved at enrolment; admins can revoke any time) |
| `proxy.enabled`, `proxy.height`, `proxy.preset` | true, 480, veryfast |
| `clear_card.enabled` | true. The switch that stops the clearing of cards everywhere (06, S-11): an administrator turns it on Data protection (`PUT /settings/clear-card`, audited `settings.clear_card`); the server refuses every computer from then on, and every device hears of it in its next config |
| `oversight.stale_after_seconds` | 90 |
| `cards.return_target_minutes` | 20 (a copied card still in an editor's computer after this long is overdue) |
| `device.min_free_gb` | 20 (below this the editor's device is flagged) |
| `escalation.sla_minutes` | 15 |
| `closeout.block_close` | true |
| `broadcast.visible_fields` | full_name, age, condition, region, event, date, clip_tag |
| `backup.round_times` | `13:00,18:00` (the hours of the backup team's rounds, `HH:MM`) |
| `backup.every_hours` | 12 (an editor with clips not on their disk and no run for this long is overdue) |
| `backup.verify_every_days` | 7 (a disk is read back when it is plugged in after this many days) |
| `cleanup.enabled`, `cleanup.trash_after_days`, `cleanup.purge_after_days`, `cleanup.unkept` | false (off until an administrator turns it on), 3, 7, true (6.4; read through `App\Support\CleanupPolicy`, every value kept within its range) |
| `retention.archive_after_days` | 30 (6.6; a closed meeting may be archived this many days after it closed, between 7 and 3650) |

**As implemented (5.1).** `broadcast.visible_fields` is the group `broadcast`, seeded by the migration that makes `download_events`; its default is `BroadcastService::FIELDS`, `clip_tag` is always among the fields (it is how a clip is asked for), and the search never looks at a field that is not in the list. `download_events` keeps one row for every signed link to an original: who asked, which clip, for which meeting, whether it came alone or in a manifest, when it was asked, and what came back when the download said it was done (`bytes`, `sha_ok`), with the hash it was checked against.

Template tokens: `{FULLNAME}` `{AGE}` `{CONDITION}` `{REGION}` `{CLIPTAG}`. `{AGE}` is omitted when empty. **Since 31 December 2026 a name is read back too** (`TagForm::readName`, the one rule `ClipName` now asks first): by the template, each field where the template puts it, the lists' values first and then any words (a value typed into a field and on no list), an empty field absent with its underline as the template writes it; a name's words are capitalised as a person writes them and a list's value spelled as the list spells it; the tag the name carries is said. `MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4` is Mary Wanjiku, 34, asthma, nairobi, 7F3A91C2; `MARY_WANJIKU_34_TYPE_2_DIABETES_KWALE_1__ABC12345.MP4` is Mary Wanjiku, 34, Type 2 Diabetes, Kwale 1. A name that fits nothing is read by the older rule (the last three parts), as `ClipName` read every name until then, so that a name the form wrote with its tag read as a person called Mary Wanjiku 34 with no age. Held by `ClipNameTest` (6). Values are upper-cased and stripped of characters outside letters, digits and `_`.

**As implemented (3.1).** The five keys are the group `tag_form`, seeded by a migration, and each has a default in `app/Support/TagForm.php`, so a missing row stops nothing. They are part of what a device is told (`tag_form` in `/agent/device/config`, counted in `config_version`, so a change is heard of within half a minute). The rules the server keeps: a template must name `{CLIPTAG}` (it is what keeps two clips from sharing a name), each token at most once, and nothing outside letters, digits, `_`, `.` and `-` and the tokens; a list's values are trimmed and kept in lower case, each must be there and no two the same, and a label is made from the value where none was given; an empty list will do, and then the editor types the value. An administrator's save of the form is checked before anything is kept, so a mistake in one key leaves every key as it was. A value with nothing in it takes its separator with it out of the name (the age, usually), and a name is made from what letters and digits the values have, with accented letters replaced by their nearest ones first. An administrator sets the form on the dashboard's Tag form page (08 section 11).

## 4. State machines

### 4.1 Card (`sd_cards.card_status`)

```
registered ──received──► received ──copy starts──► copying ──all verified──► copied
                              │                        │
                              │                 card pulled out
                              │                        ▼
                              │                  paused (session state)
                              │                        │ reinserted, same volume_id
                              │                        ▼
                              │                     copying
                              │
                              ├──some files failed/unreadable──► partial flag on session
                              │
               copied ──► clear_ready ──cleared──► cleared ──removed──► removed
               copied ───────────────────────────────────removed──► removed
Side states: quarantined (cannot be read), lost, relinked (new volume_id for a known label)
```

Rules: `cleared` is set only by the agent's clear report. `removed` only when the OS reports the volume gone.

### 4.2 Clip copy (`media.ingest_state`)

`discovered → copying → local_verified | copy_failed | unreadable`
Only `local_verified` has `device_media_copies.sha256` set. `copy_failed` can be retried.

### 4.3 Clip tag (`media.tag_status`)

`pending → tagged` (first save) · `tagged → tagged` (new revision) · `pending | tagged → discarded` (reason required) · `discarded → pending` (undo, audited).

**As implemented (3.1).** A clip set aside keeps its values and its revision, and cannot be set aside once it is `stored` (that is the removal work of a later release); taking it back leaves it `pending` with `storage_state = not_queued`, ready for the next save. Only the editor of the clip moves it along, and not once the meeting is closed (03 section 5).

### 4.4 Clip sync (`media.storage_state`)

```
not_queued ──renamed──► queued ──slot──► uploading ──hash ok──► stored
   │                       │                │
   │                       │                └──hash mismatch / error──► failed ──retry──► queued
   └──discarded──► skipped
```

Only `tagged` clips enter `queued`. A later revision of a stored clip changes metadata and the NAS filename only.

### 4.5 Upload (`media_uploads.state`)

`initialized → uploading → verifying → completed | failed`; `cancelled` by the agent; `expired` by the sweeper after `expires_at`.

### 4.6 Meeting close-out (`events.closeout_state`)

`not_started → open` (end date reached or admin starts) `→ in_progress` (editors resolving) `→ ready` (no `open` sign-offs) `→ closed` (admin).

### 4.7 Sign-off (`meeting_signoffs.state`)

`open → ready` (undecided = 0 and sync_pending = 0) `→ signed_off`. `open | ready → exempt` with a reason (admin only, audited).

**As implemented (6.2).** `media` also keeps `untagged_reason`, `untagged_by` and `untagged_at` (migration 22), and `tag_status` has the third decided value `untagged`. A kept clip is queued as it is and stored under `masters/<meeting>/untagged/` by the camera's own file name; `storage_path` is the record of where, as for any clip.

**As implemented (6.1).** `meeting_signoffs` also keeps `ready_at`, when nothing was left outstanding by itself, so a sign-off waiting to be signed can be told apart and pressed for. Until it is signed, a `ready` sign-off goes back to `open` if clips become outstanding again (a card loaded after the close-out started); `signed_off` and `exempt` are decisions and never move. While a sign-off is `open` or `ready`, `undecided_count` and `sync_pending_count` are kept current by `gate1:closeout` every minute; from the moment it is signed or exempted they are the snapshot the columns describe. The meeting is `open` while none of its sign-offs is resolved, `in_progress` once some are and others are not, and `ready` when none is `open`; closing it does not change `events.status` (an administrator archives the meeting from Events when the work on it is done), and the per-editor summary of 05 section 6 is kept in the `meeting.closed` audit row and served as CSV by `GET /closeout/export`.

### 4.8 Backup disk (`backup_drives`)

`unmarked ──marked with its code, at the first desk──► in_service ──a lead: lost──► lost ──found──► needs_check ──read back──► in_service`

`in_service | needs_check ──a lead: retired──► retired`, which is final: nothing on it counts again. The state is `status`, `lost_at`, `needs_check` and whether it is marked, read together.

### 4.9 Backup round line (`backup_rounds.state`)

`pending ──a run ends at the desk, nothing left──► done`; `pending ──a run ends, clips left──► partial ──a later run ends, within the round──► done | partial`; `pending ──the team, with why──► skipped`; `pending ──the round's window closes──► missed`. A line is final when the window closes (the next round's hour, or two hours). The dashboard shows a `pending` line whose editor has an open run as `backing_up`.

### 4.10 Backup run (`backup_runs.end_reason`)

Open (`ended_at` null) `→ finished | disk_removed (unplugged, or seen at another desk) | stopped (the app stopped, or the disk seen again at the same desk) | disk_full`.

## 5. Invariants the server enforces

1. A clip is `local_verified` only if a `device_media_copies` row exists with a 64-character hash and matching size.
2. `storage_state = stored` only if the server computed the hash of the stored file and it equals `checksum`.
3. A clip cannot be `queued` unless `tag_status = tagged`, or `untagged` (as Phase 6 extends it: a clip an administrator kept without a name, 05 section 6).
4. A clip cannot be `discarded` without `discard_reason`.
5. A tag save must carry the current `revision`; otherwise the server answers 409.
6. `meeting_signoffs` rows exist for every editor with clips in the meeting once close-out starts.
7. `events.closeout_state` cannot become `closed` while any sign-off is `open` (unless `closeout.block_close` is false).
8. Masters and proxies have no delete endpoint. Only the removal-request flow (6.5) may delete them, after two administrators, and every deletion is audited (`media.removed_from_storage` per clip, `removal.*` per request). A file another clip is stored by stays.
9. `audit_logs` rows can never be updated or deleted.
10. A clear report is accepted only from the device that verified the copies, and only for clips that are `local_verified`.
11. A disk is written to, and a run starts on it, only when it is in service (02, section 4.8), and only by the agent of an enrolled device named in `X-Agent-Id`.
12. A copy (`backups.is_verified`) counts only while its `checksum` equals the server's hash for the clip. The server stops counting it when a master is stored that hashes otherwise, or when a read-back finds it gone or changed; it counts again when it is copied again and matches. A copy is reported by the editor's own agent, for the editor's own clips, and a run is spoken of only by the computer that started it.
13. Only a backup lead or an administrator registers a disk, changes its facts, names the disk to bring, marks one lost, found or retired, or sets the team's numbers; any member of the backup team may skip a round line, with a reason. A disk's label is used once.
14. A round line is settled by the runs that end at the desk within the round's window; after the window it is final, and the round's outcome is told once.

## 6. Migrations, in order

Prefixes are set at implementation time.

| # | Name | Phase |
|---|---|---|
| 1 | `add_default_to_audit_logs_created_at` | 0 |
| 2 | `add_hash_chain_to_audit_logs` (includes the immutability trigger) | 0 |
| 3 | Not used: `add_preferred_language_to_users` was planned here. The interface is English only (D-13) | — |
| 4 | `add_closeout_fields_to_events` | 1 |
| 5 | `add_lifecycle_fields_to_sd_cards` | 1 |
| 6 | `create_custody_events` | 1 |
| 7 | `add_ingest_fields_to_camera_sessions` | 1 |
| 8 | `add_clip_workflow_fields_to_media` | 1 |
| 9 | `create_device_media_copies` | 1 |
| 10 | `create_media_uploads` | 1 |
| 11 | `add_enrolment_fields_to_agents` | 1 |
| 12 | `create_media_metadata_revisions` | 3 |
| 12a | `add_tag_form_settings`: the five rows of section 3 (it runs just before 12) | 3 |
| 13 | `create_notifications` | 4 |
| 14 | `create_download_events` | 5 |
| 15 | `create_meeting_signoffs` | 6 |
| 16 | `unify_backup_drive_registries` | 6 |
| 17 | `build_backup_disks`: sections 1.8 to 1.10, the columns of 2.9 and the three settings | 6 |

Each migration has an `down` method and is tested against a fresh PostgreSQL database and against a database seeded at the previous version.
