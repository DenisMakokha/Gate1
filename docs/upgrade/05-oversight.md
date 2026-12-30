# 05 — Live oversight

The requirement: **at any moment, admins and leaders know how many clips have been renamed, how many have not, and everything else that needs action.**

Three rules make the numbers trustworthy:

1. Every number is **counted from records** on the server. Agents never send totals.
2. Every number has **one written definition** (section 2), used by the board, the export and the alerts.
3. A leader sees **only their own groups**, enforced in the query.

## 1. What each screen answers

| Screen | Question it answers | Who |
|---|---|---|
| Meeting headline | Where are we overall? | Admin, coordinator (team-lead), group leaders |
| Group board | Which group is behind? | Admin and coordinator: all groups. Group leader: their groups |
| Editor board | Who has work waiting, and what kind? | Same scoping |
| Clip list | Exactly which clips are undecided or failed? | Same scoping |
| Exceptions | What should I do right now? | Same scoping, plus admins for system exceptions |
| Close-out | Who has not finished, and can the meeting close? | Admin, coordinator, group leaders |
| Agent badge | What is my own status? | Editor |

## 2. Metric definitions

Scope of every count: one meeting (`event_id`). For group leaders the editor set is restricted to the groups they lead; for the coordinator and admins it is all editors in the meeting's groups. Groups already belong to meetings (`groups.event_id`), members are in `group_members`, and each group has `leader_id`, so this needs no new tables.

### 2.1 Cards

| Metric | Definition |
|---|---|
| **Cards received** | Cards with a `received` custody event in the meeting |
| **Cards in hand** | Cards whose latest custody event is anything other than `removed`, `quarantined` or `lost` |
| **Minutes in hand** | Now minus the time of the latest `received` event |
| **Card overdue** | In hand and copied (`copied` or `clear_ready`) for longer than `cards.return_target_minutes` (default 20). The clip is safe; the camera is waiting |
| **Cards cleared today** | Cards with a `cleared` event today |
| **Cards with problems** | `quarantined` (cannot be read), `lost`, or a session that ended `partial` |

### 2.2 Clips, per editor and per group

| Metric | Definition (rows in `media`) | Plain meaning |
|---|---|---|
| **Loaded** | all rows of the editor in the meeting | Clips the editor took in |
| **Copying** | `ingest_state = discovered` or `copying` | Not yet safe |
| **Verified** | `ingest_state = local_verified` | Safe on the editor's computer |
| **Copy failed** | `ingest_state` in (`copy_failed`, `unreadable`) | Needs a retry or a new card |
| **Renamed** | `tag_status = tagged` | Tagged and renamed |
| **Discarded** | `tag_status = discarded` | Marked not for broadcast |
| **Undecided** | `tag_status = pending` and `ingest_state = local_verified` | **Verified but neither renamed nor discarded.** This is "how many have not" |
| **Corrected** | `tag_status = tagged` and `revision > 1` | Renamed, then changed |
| **Deleted locally** | a device copy in (`deleted_by_user`, `missing`) and `storage_state` is not `stored` | The only copy is gone |
| **Decided share** | renamed ÷ (renamed + discarded + undecided) | Progress of tagging |

### 2.3 Sync to the NAS

| Metric | Definition | Plain meaning |
|---|---|---|
| **Queued** | `storage_state = queued` | Renamed, waiting for a slot |
| **Uploading** | `storage_state = uploading` | On its way |
| **On NAS** | `storage_state = stored` | Verified by the server |
| **Sync failed** | `storage_state = failed` | Needs attention after 15 minutes |
| **Renamed, not on NAS** | `tag_status = tagged` and `storage_state` in (`queued`, `uploading`, `failed`) | Should fall to zero shortly after tagging |
| **Backlog** | Sum of sizes of queued, uploading and failed clips | How much the NAS has not received |
| **Upload rate** | Bytes accepted in the last 60 s ÷ 60 | Whether the NAS is keeping up |

### 2.4 Devices and people

| Metric | Definition |
|---|---|
| **Editors expected** | Active users with the editor role who are members of the meeting's groups |
| **Online** | Heartbeat within `oversight.stale_after_seconds` (90 s) |
| **Stale** | Heartbeat older than 90 s, but some activity in the last 24 hours |
| **Not seen today** | Expected, no heartbeat and no clip today |
| **Disk** | Free space, type (SSD or hard disk) and encryption from the last heartbeat |

### 2.5 System

| Metric | Definition |
|---|---|
| **NAS free** | Free bytes on the storage volume, and the share remaining |
| **Hours of space left** | Free bytes ÷ average upload rate of the last hour |
| **Preview backlog** | Clips with `proxy_state` in (`pending`, `processing`), and the age of the oldest |
| **Open issues** | By severity, in the meeting |

### 2.6 The query behind the editor board

One grouped query returns every clip count for every editor at once:

```sql
SELECT m.editor_id,
  count(*)                                                              AS loaded,
  count(*) FILTER (WHERE m.ingest_state IN ('discovered','copying'))    AS copying,
  count(*) FILTER (WHERE m.ingest_state = 'local_verified')             AS verified,
  count(*) FILTER (WHERE m.ingest_state IN ('copy_failed','unreadable')) AS copy_failed,
  count(*) FILTER (WHERE m.tag_status = 'tagged')                       AS renamed,
  count(*) FILTER (WHERE m.tag_status = 'tagged' AND m.revision > 1)    AS corrected,
  count(*) FILTER (WHERE m.tag_status = 'discarded')                    AS discarded,
  count(*) FILTER (WHERE m.tag_status = 'pending'
                     AND m.ingest_state = 'local_verified')             AS undecided,
  count(*) FILTER (WHERE m.storage_state = 'queued')                    AS sync_queued,
  count(*) FILTER (WHERE m.storage_state = 'uploading')                 AS syncing,
  count(*) FILTER (WHERE m.storage_state = 'stored')                    AS on_nas,
  count(*) FILTER (WHERE m.storage_state = 'failed')                    AS sync_failed
FROM media m
WHERE m.event_id = :event AND m.editor_id IN (:editors)
GROUP BY m.editor_id;
```

Cards in hand, device status and disk figures come from three equally small queries. A meeting of 100 editors and 30,000 clips stays well under 100 ms.

## 3. Screens

### 3.1 Meeting headline

```
Day 2 · 14:32                                   updated 3 s ago
 Loaded 12,480   Renamed 7,905   Undecided 1,742   On NAS 7,410   Needs action 23
 Cards in hand 41 (6 overdue)   Editors online 94 of 101   NAS 61 % free · 19 h left
```

Under it, one line per hour of the day showing loaded and renamed, so the shape of the day is visible at a glance.

### 3.2 Group board

One row per group, sorted by the number of things needing action:

```
Group            Editors      Cards in hand   Loaded  Renamed  Undecided  On NAS  Failed   Decided
Nairobi East     24 online/25  9 (2 overdue)   3,120   2,140    610        2,022   4        ▓▓▓▓▓▓▓░░░ 78 %
Coast            22 online/24  11 (3 overdue)  2,980   1,510    1,095      1,402   11       ▓▓▓▓░░░░░░░ 58 %
```

Click a group to open its editor board.

### 3.3 Editor board

The main working screen for leaders. Rows needing action sort to the top; each column can be sorted; a search box finds a name.

```
 ● Jane W. (EDT-042)   SD-014 · 14 min   Loaded 120  Renamed 96  Undecided 21  Queued 9  On NAS 87  Failed 0   SSD · 380 GB · lock on
 ● Peter K. (EDT-017)  SD-007 · 38 min ! Loaded 88   Renamed 61  Undecided 14  Queued 0  On NAS 60  Failed 1 ! SSD · 210 GB · lock on
 ○ Mary N. (EDT-023)   — · off 12 min    Loaded 64   Renamed 64  Undecided 0   Queued 0  On NAS 64  Failed 0   HDD · 55 GB ! · lock off
```

`●` online, `○` stale or off. `!` marks something to act on. Click a number to open the list of those clips.

### 3.4 Clip list

The clips behind a number, newest first: thumbnail, clip code, duration, time copied, sync state, and for leaders the actions **Nudge** (sends a notification to the editor) and **Flag for Broadcast**.

### 3.5 Exceptions

One list, most severe first, each row with a button:

| Exception | Shown to | Action |
|---|---|---|
| Card overdue (camera waiting) | Group leader | *Nudge* |
| Clip deleted locally and not on NAS | Group leader, coordinator | *View*, *Mark resolved* |
| Sync failed for more than 15 minutes | Group leader | *Nudge* (the editor sees *Retry*) |
| Copy failed or card unreadable | Group leader | *View* |
| Editor offline with undecided clips | Group leader | *Call* (shows the phone on file) |
| Low disk (under 20 GB), hard disk, no disk encryption | Admin, group leader | *View device* |
| NAS under 10 % free | Admin, coordinator | *Open storage* |
| Preview backlog over 200 clips or over 30 minutes | Admin | *View queue* |
| Close-out blocked | Admin, coordinator | *Open close-out* |

### 3.6 Agent badge

The editor sees the same counts for themselves in the agent's home screen: **Loaded 30 · Renamed 21 · Undecided 9 · On NAS 18**. People fix what they can see.

**3.6 as implemented.** The agent reads `GET /agent/oversight/me` (4.4). Since 30 December 2026 the dashboard's Home page shows an editor the same row (*My day*, 08, section 11): the four numbers, what asks for them in words, their card, their computer, the issues open on their clips and the close-out, from `GET /dashboard/my-day`, which is the same `OversightService::mine` (03, *An editor's own day*).

### 3.7 Export

**Export CSV** on each board produces exactly the rows and columns on screen, plus the meeting code and the export time. Used for the daily meeting review.

## 4. Freshness

| Item | Rule |
|---|---|
| Board refresh | Every 10 seconds while the board is visible; immediately on click |
| Server cache | 5 seconds per (meeting, scope); the second copy's count (the leaders' summary, the close-out board) is kept 5 seconds too, and forgotten at once by a write that changes it (6.3g) |
| Time shown | "updated N s ago" and the server time, so nobody argues about a stale screen |
| Activity feed | The existing feed, now fed by custody events and audit rows: "SD-014 cleared by Jane", "Peter renamed 5 clips" |

The Activity page, as implemented (30 December 2026): read from the server's own records when it is asked, the custody events and the record, a meeting and a day at a time, and nothing is written for it ("SD-014 cleared by Jane" as *Jane Doe cleared SD-014, camera 14: 40 clips*). A clip's own naming is not in the day's list, since a meeting names hundreds of clips a day; it is counted on the boards. The `activity_feed` table, which nothing has ever written to, is no longer read (03, what happened).

The existing `LiveOperations` page (3-second polling) and `EditorStatus` (30-second polling) are replaced by this board, so the server answers one poller per open screen instead of three. As implemented (4.4): both are removed from the dashboard, with the live tab of the Operations page, which now points here; an administrator, the coordinator and a group leader land on this page as Home (08, section 3). The server's old `/dashboard/live-operations` answer is left in place for anything else that reads it.

## 5. Alerts

Alerts are rows in `notifications` plus entries in the exceptions list. Timers run every minute in the scheduler.

| Alert | Condition | To | Severity |
|---|---|---|---|
| Card overdue | In hand and copied for more than 20 minutes | Group leader | warning |
| Card very overdue | More than 40 minutes | Group leader, coordinator | critical |
| Clip deleted locally | Not on NAS | Group leader, coordinator | critical |
| Sync stuck | Failed for more than `escalation.sla_minutes` | Group leader | warning |
| Copy problem | `copy_failed` or `unreadable` | Group leader | warning |
| Editor went off | Stale and has undecided clips | Group leader | info |
| Undecided near close | Two hours before the meeting ends and undecided > 0 | Editor, group leader | warning |
| Device risk | No disk encryption, hard disk, or free space under 20 GB | Admin (encryption), editor (disk) | info / warning |
| NAS space | Under 10 % free on the volume that holds the masters; critical under 5 %. Read every minute, whether or not a meeting is in progress | Admin, coordinator | warning / critical |
| Redis refuses writes | Under `noeviction`, Redis full: a write is refused | Admin, coordinator | critical |
| Preview backlog | Over 200 clips or the oldest over 30 minutes | Admin | warning |
| Close-out | Sign-off waiting for more than 30 minutes | Group leader | warning |

Escalation: a warning that is still true after `escalation.sla_minutes` is raised one level and the next role up is notified. Each escalation is audited.

**The server's own two rules** (`AlertService::evaluateServer`, read by the clock whether or not a meeting is in progress, since a volume can fill and Redis can refuse a write at any hour): the room on the volume that holds the masters is read in one place (`App\Support\ServerHealth::space`, the same reading the board's line about storage uses), and a write is offered to Redis (`redisAcceptsWrites`); a database that refuses a write cannot record an alert, and that failure is loud in the log and in every answer instead. Told once while true and again after a while, closed when it stops being true; there is no level to raise, since these are already the administrators'. `ServerAlertsTest`, with a server of the test's own.

**As implemented (4.3).** `gate1:alerts` runs every minute (`App\Services\AlertService`) for every active meeting, reading the same board the page reads, so an alert and the board never disagree. Each finding has a key (`card:SD-014`, `sync:12`, `risk:12:low_disk`, `nas`, `preview`, `close:12`): a person is told once for a finding at one level, told again only after `oversight.renotify_minutes`, and a warning still true `escalation.sla_minutes` after it was first told is raised to critical once to the next role up (a group leader's warning to the coordinator, an editor's to their leader), audited as `oversight.alert_escalated`. A card more than twice the target is critical at once and reaches the coordinator as well as the leader. A finding that is no longer true is closed (`data.closed_at`), and told again as something new if it returns. Who is told: the leaders of the editor's groups; the coordinator (every account with the team-lead role) for deleted clips, very overdue cards and escalations; the administrators for a missing lock, server space and the preview backlog; the editor for their disk and for clips to name. Rows of the rule that need the owner's numbers (owner input 8) are settings with the document's values until changed: `cards.return_target_minutes` 20, `oversight.stale_after_seconds` 90, `escalation.sla_minutes` 30, `oversight.renotify_minutes` 60, and `oversight.close_warning_time` 16:00, the hour of the meeting's last day (`end_date`) from which an editor with clips still to name is told; the meeting has an end date but no end time, so the hour is a setting. Server space and the preview backlog are not asserted by a test, as the first depends on the machine's own disk. The dashboard's Notifications page reads the same rows (unread first, mark one or all as read, each leading to Oversight).

## 6. Close-out check

This is how undecided clips are dealt with at the end of a meeting, **without** automatically uploading anything (decision D-09).

```
meeting end time reached (or admin starts close-out)
   → closeout_state = open; one sign-off row (open) per editor with clips
   → a sign-off becomes ready by itself when undecided = 0 and sync pending = 0
   → leader signs off ready editors; admin may exempt an editor with a reason
   → no open sign-offs left → ready
   → admin closes the meeting → closed; tagging is locked
```

| State | Meaning | Who acts |
|---|---|---|
| `open` | Undecided clips or pending sync remain | Editor |
| `ready` | Nothing outstanding | Group leader signs off |
| `signed_off` | Confirmed by a leader | – |
| `exempt` | Admin decided the remainder does not need tagging (reason recorded) | Admin |

What the editor sees at close-out: a banner in the agent, "2 clips undecided · 1 still syncing", with a button that opens the tagging screen on the first undecided clip.

**Upload as untagged** (admin only): for clips that must be kept although nobody will tag them. It requires `events.upload_untagged_allowed`, a reason, and one audit row per clip. Files keep their original names, are stored under `masters/<meeting>/untagged/`, are never shown to Broadcast, and are counted as `uploaded_untagged_count` on the editor's sign-off. It is never automatic.

**Close-out screen:** one row per editor with undecided, sync pending, sign-off state and minutes since close-out started; buttons *Sign off ready editors* (bulk, per group) and *Exempt*. The meeting cannot be closed while a sign-off is `open`, unless `closeout.block_close` is off. Since 6.3f the row also says what is on a backup disk (*1 · 25%*, green when all of it is), and the numbers above the board say it for the meeting, so a leader signs knowing whether the second copy is made; it does not keep a sign-off from being ready (D-09: the close-out waits for the first copy, on the server), and the record kept with the close has the three columns (6.3e).

**After closing:** a per-editor summary (cards, loaded, renamed, discarded, uploaded untagged, on NAS, failed) is exported and attached to the meeting. The local cleanup of the computers follows once the meeting is closed (6.4, section 7).

**6.1 as implemented (the server).** `CloseoutService` with the endpoints of 03 (section "Close-out"), `meeting_signoffs` (02, section 1.6) and `gate1:closeout` every minute. Every count on the board is the oversight board's own count (`OversightService::editorRowsFor`, the same query), so what a leader sees on the close-out board and on the editor board can never disagree. Start is idempotent (an editor who loads a card later gets a sign-off at the next minute); a sign-off becomes `ready` by itself and, until signed, `open` again if clips become outstanding; an administrator's exemption keeps its reason; the meeting closes only when no sign-off is `open`, unless `closeout.block_close` is off, and the record says when it was closed with one open. The meeting's own close-out starts by itself at the hour of the last day already set for *clips to name before the meeting ends* (`oversight.close_warning_time`), since the meeting has an end date and no end time; a leader may start it earlier. Alerts: `signoff_open`, `signoff_ready` after the SLA, `closeout_ready`. O-8 is held by `CloseoutTest` (12). Found on the way: a boolean setting saved as false was stored empty and read as never set, so no switch could be turned off; `SystemSetting::set` keeps `0` and forgets the cache. The page (6.1b) is on the kit: the five steps, the numbers, the one thing to do next, and a row per editor with the sign-off's state, its minutes, who signed or why exempted. The agent says it to the editor too (6.1c): one line on Today from the moment the close-out starts, with the way to the next clip. **6.2 as implemented (the server).** `POST /closeout/upload-untagged` with `POST /closeout/untagged-allowed` for the flag (03, "Close-out"): a clip kept without a name is a third decided state, queued as it is for the editor's sync, with the reason on the clip and one audit row per clip (O-9, held by `UntaggedUploadTest`, 6); stored under `untagged/` by the camera's file name; never in the Broadcast library; on its way it keeps the sign-off open, so the meeting cannot close over it. The agent takes it as it takes a named clip (6.2b: `04`, sections 7 and 8), and the Close-out page has the way to it (6.2c): *Keep without a name* on an administrator's row, a dialog with that editor's clips still to name (none chosen for them), the reason, and while the meeting does not allow it, *Turn it on for this meeting* as a first step with what it means; the server's answer is shown clip by clip, those refused with why, and the editor's line on the board says how many clips were kept and how many are on the server. Not built yet from this section: the export after closing as a file attached to the meeting (the audit row and the CSV stand in).

## 7. Permissions

| Capability | Admin | Coordinator | Group leader | Editor |
|---|---|---|---|---|
| Meeting headline | ✓ | ✓ | ✓ | – |
| Group board | all groups | all groups | own groups | – |
| Editor board and clip list | all | all | own groups | own counts only (in the agent) |
| Nudge | ✓ | ✓ | own groups | – |
| Exceptions | all | all | own groups, plus device risks | – |
| Close-out sign-off | ✓ | ✓ | own groups | – |
| Exempt, upload as untagged, close meeting | ✓ | – | – | – |
| Export | ✓ | ✓ | own groups | – |

**The backup team (6.3; 02, sections 1.8 to 1.10; 03, "Backup disks").** A backup lead and a backup member have the Backup dashboard (`/backup`) as their home and read all of it: where the team stands, the rounds of the day, every editor, every disk, every run and the team's numbers. They may skip an editor for a round, with a reason. Only a backup lead or an administrator decide what a disk is: register it, change what it is for and where it is kept, choose the disk to bring to an editor, mark it lost, found or retired, and set the team's numbers (the rounds, after how many hours an editor is overdue, how often a disk is read back). An administrator and the coordinator read the dashboard and its record as well. A group leader reads none of it but their own editors' numbers, on their board (the Oversight page) and on the close-out: `GET /backup/summary` answers them their own editors only, with the numbers counted over those. A group leader is told of a round only through their own editors, and only when one of theirs is not done (*Backup round 11:00: 1 of your editors not done*), the note leading to their board; the backup team, the coordinator and an administrator are told the whole round, the note leading to the Backup page. Nothing here uploads: the copy is made by the agent at the editor's desk (04, section 16) and counts only when its hash is the server's.

**Local cleanup (6.4).** An administrator sets the policy for every meeting and may hold, release or start the cleanup of one closed meeting; the coordinator reads the board and the policy as they stand; a group leader and the backup team have nothing to do with it. The computers do the cleaning, each by the server's plan (04, section 17), and a copy is cleaned only when its clip is on the server and on a backup disk with the server's hash, or when nobody kept it and the policy says so.

**Removal requests (6.5).** Only an administrator asks for a removal, approves or refuses one, and never the same administrator for both; the coordinator reads every request and decides nothing.

**Local cleanup (6.4).** After a meeting is closed, the copies on the editors' computers may be cleaned, each computer when it asks for its plan. The rule that is not a setting: a clip somebody kept leaves a computer only when it is on the server and on a backup disk in service with the server's hash, checked when the copy goes to the computer's trash and again before it is purged; a disk lost in between puts the copy back, and it is copied again to the next disk. What an administrator sets once for every meeting is the policy: whether it happens at all (off until switched on), how many days after the closing a copy goes to the trash, how many days it stays there before it is purged, and whether the clips nobody kept (set aside by an editor, or still unnamed when the meeting closed, which have no copy anywhere by design) are cleaned too. For one meeting an administrator may hold the cleanup, with the reason kept in the record, release it, or start it today instead of on its day. The coordinator reads everything and changes nothing. The page is Data protection (`/data-protection`, in the Storage group), on the kit with its words in `messages/protection.js`: the rule said once at the top, the policy with what it means for a meeting closed today, the numbers of the closed meetings (computers holding clips, still to clean, in the trash, purged, kept back), and one row per meeting with its schedule, its numbers and its standing (*In progress, Policy off, Held, Waiting, Cleaning now, Done, Nothing to clean*), the button at the end of a row saying how many computers and opening them. The clock (`gate1:cleanup`, every fifteen minutes) says once to the administrators and the coordinator when a meeting's cleanup begins and once when its computers are clean, as a note that leads to the page and as an audit row. Every report of a computer is an audit row naming the clips. Held by `LocalCleanupTest` (10): among them Gate 6's *cleanup never removes a clip without a copy on a disk*, tested with the copy missing, on a lost disk, on a retired disk, unverified at a read-back, not stored, or legacy; and a day from the closing to the purge with a disk lost in between. The earlier deletion of a meeting's clips from editors' machines (`/media-deletion/*`, its controller, its command and its switch) is removed.

**Removal requests (6.5).** A clip leaves the server only when an administrator asks for it with a reason and a second administrator approves; whoever asked cannot approve their own, and may take the request back until then. The job removes the footage, its preview and its picture; the clip is `removed` from then on, in no list and never uploaded again. Its copies on the computers go at once by the cleanup plan, whatever the policy says; its copies on the backup disks are erased when each disk is next plugged in at any desk, and a disk marked lost keeps its copy until it is found, which the page says. On Data protection the second tab, *Removal requests*: the rule, the numbers (waiting for approval, yours to approve, carried out, not finished), every request the open ones first with what is still elsewhere, the code opening the request onto why, who decided, what became of each clip and the disks; an administrator asks with the clips checked before anything is sent (each with whether it may be asked for and, if not, why), and approves or refuses in a dialog that says what happens. The address may name a clip (`?tab=removals&clip=…`), so that a clip's page can lead here. Held by `RemovalRequestsTest` (8): the reason and the stored-only rule, the second administrator, the job and its audit rows, a file another clip is stored by, a file that will not go, refuse and take back, the copies on computers with the policy off and in a meeting in progress, the erase list on disks, the board per viewer.

**The retention report (6.6).** What each closed meeting holds on the server and whether it may be archived: it may when it is closed, every kept clip is on a backup disk in service, no copy is left on a computer, and the days an administrator sets once (30 by default) have passed since the closing; every reason it may not is said (a clip on no disk in service, a copy still on a computer, the day not yet come). Archiving is a record an administrator takes, refused while a reason stands, since from then on the disks are the only copy and the masters leave the server by hand; the clock says once when a meeting may be archived, to the administrators, the coordinator and the backup team. On Data protection the third tab, *Retention*: what archiving means, the days with what they mean for a meeting closed today, the numbers (how much the closed meetings keep, what may leave now, what is still on computers or on no disk), and one row per meeting with what it keeps, what is on disks and on computers, its standing with the reasons under it, and the way to archive it in a dialog that says what it means. Held by `RetentionReportTest` (5): the report per meeting with every reason and a removed clip kept by nobody, a lost disk not being a copy, the days within range, archiving refused while a reason stands and audited, and the clock saying once.

## 8. What is built| Piece | Work |
|---|---|
| `OversightService` | **Built (4.1).** The definitions of section 2 as query builders; caching; scoping by role |
| `OversightController` | **Built (4.1).** The `/oversight/*` endpoints of 03-api |
| `Oversight` page | **Built (4.2).** Headline, group board, editor board, drill-down, nudge, export, presentation mode |
| `BackupService`, `BackupDisksController` (agent and staff) | **Built (6.3b).** The backup disks: a disk seen and marked, the plan, a run and its copies counted by hash, the read-back, lost, found, retired, the disk to bring, the rounds of the day, the report, a CSV |
| The disk at the desk (the agent) | **Built (6.3c).** 04, section 16 |
| `Backup` page | **Built (6.3d).** Section 7; the backup team's dashboard |
| The second copy on the leaders' boards | **Built (6.3e, 6.3f).** Section 7: the summary scoped to who asks, the close-out's record, a group leader told of a round through their own editors; the Oversight and Close-out pages' three places and column |
| `Exceptions` panel | **Built (4.2)**, as a section of the Oversight page: section 3.5 |
| `Closeout` page | Section 6 |
| `CleanupService`, `CleanupController` (staff and agent), `RunCleanup` | **Built (6.4).** The local cleanup after a meeting closes: the policy, the plan for a computer and its report, the board, hold, release and start; the clock's two words |
| The cleanup at the desk (the agent) | **Built (6.4).** 04, section 17 |
| `Protection` page (Data protection) | **Built (6.4 to 6.6).** Section 7; three tabs: the local cleanup (the policy, the rule and every meeting), the removal requests and the retention report |
| `RetentionService`, `RetentionController`, `RunRetention` | **Built (6.6).** The retention report, the days, archiving a meeting as a record, the clock's word |
| `RemovalService`, `RemovalRequestController`, `RemoveStoredClips` | **Built (6.5).** The removal requests: ask, approve by a second administrator, refuse, take back, retry; the job; the copies on disks asked to be erased |
| `notifications` table, `NotificationService` | **Built (4.1).** What the server tells a person; kept until read |
| `AlertCommands` | **Built (4.3)** as `gate1:alerts` (`RunAlerts`, `AlertService`): every minute, evaluate the rules, write notifications, raise a level, close what passed |
| `SignoffCommands` | Scheduler: create sign-off rows, flip `open` to `ready` |
| Agent home screen | **Built (4.4).** *Yours in this meeting*: Loaded, Renamed, Still to name, On server, counted by the server; a leader's nudge and the alerts as notices that stay until dismissed |
| Retired | **Done (4.4).** `LiveOperations` (the page and the Operations tab), `EditorStatus`, `LiveActivityFeed`; Home is the Oversight page for administrators, the coordinator and group leaders |

A presentation mode (large text, group totals only, no person names) is a toggle on the same page for a screen on the wall.

**4.1 as implemented.** Every number of sections 2 and 3 is counted on the server from the records; none is sent by the agent. The editor board is one grouped query (section 2.6) with the deleted-locally count and the backlog bytes added as `count(*) FILTER` and `sum(...) FILTER` columns; on the test runner 103 editors and 30,015 clips answer in under a second, the first time included, and about 200 ms once the query plan is warm (the runner is a shared container; the production figure is measured at Gate 4). The board is kept five seconds per (meeting, scope). The scope is in the query: an admin or the coordinator gets every active group of the meeting, a group leader only the groups they lead, so a changed id in a request answers `403 not_in_scope` before anything is counted. A card is in hand while its latest custody event is anything but removed, quarantined or lost, held by the editor who last used it, and overdue when copied (`copied` or `clear_ready`) for longer than `cards.return_target_minutes`. The rows of the editor board keep the order of section 3.3 on the server, so the exceptions list, which is made from the same rows, is consistent with the board. `storage_failed_at` was added to `media` so "failed for more than 15 minutes" is a record and not a guess. **4.2 as implemented.** The page is `/oversight` in the dashboard's Meeting group, for administrators, the coordinator and group leaders (08, section 8.1), built on the kit with every word of its own in one file (`messages/oversight.js`). It has the four screens of section 3 on one page: the headline with the day's shape (the last twelve hours, an hour at a time, the clips loaded and of them the ones named), the group board, the editor board, and "What to do now" with the buttons of section 3.5 (*Nudge*, *View clips*, *Call*, *View computer*; *Open storage* and *View queue* go to their pages). Choosing a group narrows the editor board to it. The clips behind a number open in a dialog, newest first, with the nudge at hand. A nudge is a few optional words, sent as a notification; the leader is told it will be seen, and a refusal says it was not sent and keeps the words. The export is the server's file, saved under the meeting's name. The order of the editor board is the server's, who needs help first, and a header sorts while it is asked for. The board is read every ten seconds while the page is on screen and not in a background tab; the time it was true stays on screen, and a refresh that did not arrive keeps the board and says so. Presentation mode is a third larger, group totals only, no names. The editor's phone travels with the board's rows and with the *Call* exception, so the number on file is shown without another request. `OversightTest.jsx` (14) and the service's own tests (11) hold the page's behaviour against a stand-in for the server. Seen in a browser at 1440 and 1280 px with a stand-in for the server's answers; not yet seen against a server built from this branch.

**4.4 as implemented.** The agent reads `GET /agent/oversight/me` on every tick and Today shows *Yours in this meeting* (Loaded, Renamed, Still to name, On server) under the computer's own numbers, counted by the server from the records as the leader's board counts them (section 3.6); the line is absent until the server has answered. What the server tells the person arrives the same way: a leader's nudge is said at once in passing on any screen and kept on Today as a notice until dismissed, with *Name them now* when clips are waiting; a note is marked read only once the window has shown it, and a closed window loses nothing. In the dashboard, `LiveOperations`, `EditorStatus` and `LiveActivityFeed` are removed, the Operations page's live tab points to Oversight, and Home is the Oversight page for the three roles that look after the meeting. Gate 4's timed exercise (leaders find an overdue card and a failed sync from the board alone) still waits for a server built from this branch and three people.

**6.3 as implemented (the backup disks).** The second copy of every renamed clip, and of every clip kept without a name, is made at each editor's desk on the team's registered disks, a round at a time: the server (6.3b), the disk at the desk in the agent (6.3c) and the team's dashboard (6.3d). The dashboard is `/backup` in the Storage group, on the kit with its words in `messages/backup.js`, and it is where a backup lead and a backup member land at sign-in (08, section 3). It replaces the earlier Backups page, which read a `backups` table that nothing writes any more; that page is gone and its address leads here. It answers six questions in this order. *Where the team stands*: the meeting's renamed clips on a disk as one share, editors with clips and editors complete, clips not on a disk, editors overdue, disks in service and clips copied today; and *To do now*, what is waiting, worst first, each in a sentence (a disk full, an editor overdue, an editor without a disk, a run that did not finish, a disk never plugged in), three or more editors in the same trouble as one sentence with their names, so that a large team stays one screen. *Today's rounds*: the worksheet the team works through, the round open now first with the hour it closes, a line per editor with the disk to bring, what is new and where the run reached, then the rounds to come and the ones closed; an editor is skipped for a round with a reason. *Per editor*: clips, on a disk with its share, not yet, the disk to bring, the last backup and the standing; the disk to bring is chosen in a dialog that shows each disk in service with its room, and the editor's clips open, those not yet on a disk or those that are, each with the disk it is on. *The disks*: each with its standing, what it is for, whose clips are on it and whose disk it is to bring, its room, when it was last used and read back, where it is kept and by whom; *Register a disk* ends with the code to write on it as a step of its own, and change, mark lost (with what happened), mark found and retire are asked for in a dialog. *What went on*: every run at a desk, newest first, its numbers and how it ended. The team's numbers close the page. It is read again every ten seconds while on screen and not in a background tab; the time it was true is shown, and a refresh that did not arrive keeps what is shown and says so. A step refused is said once, where the person is: in the dialog that asked, or as a toast for a step asked for on the page. The record is the server's CSV. Every table fits a 1440 and a 1366 px window without scrolling sideways: a disk's standing, purpose and keeping are said under its name, *the disk to bring* under the editor's, and a bar in a table has no label of its own. `Backup.test.jsx` (24) holds the page against a stand-in for the server and `app.test.jsx` where it leads; seen at 1440 and 1366 px in a browser against the stand-in, in four states of a day (morning, midday, evening, all done), as a member, a lead, the coordinator and an administrator; not yet against a server built from this branch. The leaders' numbers are 6.3e: **as implemented (the server).** `GET /backup/summary` is scoped as section 7 says, each editor carrying `group_ids` so a leader's board can place them; the close-out board carries each editor's `backup` (`clips`, `on_disk`, `percent`) and the meeting's `backup_on_disk`, `backup_clips` and `backup_percent`, and its record gains the three columns; a group leader is told of a round through their own editors only. Held by `BackupDisksTest` (10). **As implemented (6.3f, the boards).** The Oversight page reads `GET /backup/summary` beside its board, every ten seconds with it, and says the second copy in three places: in the headline, *On a backup disk: 197 of 282 · 70%*, a pill for the editors overdue, the next round, and *Open Backup* for the coordinator and an administrator (a group leader has no way to the team's page); on the group board, a group's share as *102 · 55%*, the summary's numbers of the editors in it added; and on the editor board a *Backup* column, *90 · 94%* with a bar under it, sortable, green when the whole of an editor's renamed clips are on a disk. For a group leader the three places carry their own editors only, as the server answers them. A summary that does not come leaves the board as it was, without its three places, and never a blank page. The editor board keeps fitting 1440 px with the column: the kit's compact number columns have 8 px of side padding, the Card column is compact, and the Computer cell says the disk and its lock on two lines, so that one computer without a lock does not widen the column for every row. The Notifications page names the round as *Backup round* and leads the team, the coordinator and an administrator to the Backup page, a group leader to their board. Held by `OversightTest.jsx` (16) and the services' tests (`oversight`, `notifications`, `backup`: 18). Seen at 1440 px in a browser against a stand-in, as an administrator and a group leader, on the wall too.

What is not built yet of the close-out: the export after closing as a file attached to the meeting. the export after closing as a file attached to the meeting. O-10 is held by `BackupDisksTest` (the day simulated, 6.3g). The acceptance criteria O-1, O-3, O-4, O-5 and O-6 are held by `OversightTest`; O-7 (an overdue card at 20 minutes, critical at 40) by `AlertsTest` (10); O-2 needs the board and the agent together, which waits for a server built from this branch.

## 9. Acceptance criteria

| # | Criterion |
|---|---|
| O-1 | On a seeded meeting with known counts, every board number equals a direct count from the database |
| O-2 | An editor saves a tag; the leader's board shows it within 15 seconds |
| O-3 | A group leader cannot read another group's numbers or clip list through the interface or by changing an id in the request |
| O-4 | "Undecided" is zero exactly when every verified clip is renamed or discarded |
| O-5 | The editor board answers in under 200 ms for 100 editors and 30,000 clips |
| O-6 | The CSV export equals the board |
| O-7 | A card left in an editor's computer raises an overdue alert at 20 minutes and a critical one at 40 |
| O-8 | A meeting with one `open` sign-off cannot be closed |
| O-9 | Upload as untagged is impossible without the event flag and a reason, and is audited per clip |
| O-10 | The backup report, the leaders' summary and the close-out board equal direct counts from the records at every turn of a simulated day: a wrong hash, a lost disk, a disk chosen instead, a disk found and read back, a disk retired |
