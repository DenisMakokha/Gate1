# Gate 1 System
## API Reference
### Version 1.0

---

## Base URL
```
https://api.gate1.cloud/api
```

## Authentication
All protected endpoints require JWT Bearer token:
```
Authorization: Bearer <token>
```

---

## 1. Authentication Endpoints

### POST /auth/login
Login and receive JWT token.

**Request:**
```json
{
  "email": "user@example.com",
  "password": "password123"
}
```

**Response:**
```json
{
  "status": "success",
  "user": {
    "id": 1,
    "name": "John Doe",
    "email": "user@example.com",
    "roles": ["editor"]
  },
  "authorization": {
    "token": "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9...",
    "type": "bearer",
    "expires_in": 3600
  }
}
```

### POST /auth/register
Register new user.

**Request:**
```json
{
  "name": "John Doe",
  "email": "user@example.com",
  "password": "password123",
  "password_confirmation": "password123",
  "phone": "+254700000000"
}
```

### POST /auth/logout
Logout current user.

### POST /auth/refresh
Refresh JWT token.

### GET /auth/me
Get current user info.

---

## 2. Agent Endpoints

### POST /agent/register
Register desktop agent.

**Request:**
```json
{
  "editor_name": "John Doe",
  "device_id": "DEV-ABC123",
  "os": "Windows 11",
  "agent_version": "1.0.0",
  "group_code": "G-07"
}
```

**Response:**
```json
{
  "status": "verified",
  "agent_id": "EDT-001",
  "sync_mode": "metadata_only",
  "settings": {
    "expected_filename_format": "FULLNAME_AGE_CONDITION_REGION"
  }
}
```

### POST /agent/heartbeat
Send agent heartbeat.

**Request:**
```json
{
  "agent_id": "EDT-001",
  "device_id": "DEV-ABC123",
  "status": "online",
  "latency_ms": 42,
  "watched_folders": ["Before Interviews", "After Healing"]
}
```

### GET /agent/config
Get agent configuration.

### POST /agent/sd-card/bind
Bind SD card to camera.

**Request:**
```json
{
  "hardware_id": "SD-ABC123",
  "fs_uuid": "uuid-string",
  "camera_number": 10,
  "sd_label": "B",
  "capacity_bytes": 32000000000
}
```

### GET /agent/sd-card
Get SD card info by hardware_id.

---

## 3. Session Endpoints

### POST /session/start
Start camera session.

**Request:**
```json
{
  "event_id": 1,
  "sd_card_id": 5,
  "camera_number": 10,
  "device_id": "DEV-ABC123",
  "files_detected": 142,
  "total_size_bytes": 38400000000
}
```

**Response:**
```json
{
  "status": "started",
  "session": {
    "session_id": "SESS-10B-2025-ABC1",
    "camera_number": 10,
    "sd_label": "B",
    "files_detected": 142
  }
}
```

### PUT /session/{sessionId}/progress
Update copy progress.

**Request:**
```json
{
  "files_copied": 96,
  "files_pending": 46
}
```

### POST /session/{sessionId}/end
End session.

**Request:**
```json
{
  "removal_decision": "safe",
  "files_copied": 142,
  "files_pending": 0
}
```

---

## 4. Media Endpoints

### POST /media/sync
Sync media metadata.

**Request:**
```json
{
  "agent_id": "EDT-001",
  "device_id": "DEV-ABC123",
  "file": {
    "filename": "ROSE_AWITI_34_CRIPPLE_KISUMUWEST.mp4",
    "original_path": "/HealingVideos/Before/",
    "type": "before",
    "size_bytes": 124512334,
    "checksum": "sha256:abc123..."
  },
  "parsed_metadata": {
    "full_name": "ROSE AWITI",
    "age": 34,
    "condition": "CRIPPLE",
    "region": "KISUMU WEST"
  },
  "event_id": 1
}
```

**Response:**
```json
{
  "status": "synced",
  "media_id": "MED-ABC12345"
}
```

### POST /media/batch-sync
Batch sync multiple files.

### GET /media/search

Finding clips by whom they are about (docs/upgrade/03-api.md, section 7, *Finding clips*). Administrators, the coordinator, QA and the QA lead find every clip of the meeting named, or of every meeting; a group leader names a meeting and finds their own editors' clips, with no value of a person.

**Query Parameters:**
- `event_id` - the meeting; required of QA and group leaders
- `q` - a code, a clip tag, a file or a name
- `full_name`, `condition`, `region` - as typed, whatever the case
- `age`, `camera_number` - numbers
- `card` (or `sd_label`) - part of the card's label
- `editor` - part of an editor's name; `editor_id`
- `group` - part of a group's code or name; `group_id`
- `issue` - `any`, or `open` (an issue still standing); `issue_type`, `issue_status`
- `date_from`, `date_to` - the days the clips came in, from and to
- `per_page` (1 to 100, default 50), `page`

**Response:** `{ "event_id", "clips": [ { "media_id", "clip_tag", "file", "camera_number", "card", "editor", "group", "person", "named", "on_server", "removed", "backed_up", "flagged", "consent_no", "watching", "issues": { "open", "list" }, "brought_in", "size_bytes" } ], "near", "counts", "person", "page", "per_page", "pages", "total", "generated_at" }`. The best match first (a whole clip's code straight to its clip; then a person, a condition or a region named exactly; then clips whose words begin as typed; then the rest) and the newest among equals; `near` is true when no clip has every word and the people whose names come closest are listed instead (since 31 December 2026; `q` is at least two letters). A removed clip is never listed.

### GET /media/{mediaId}

One clip by its code, with every issue on it and its meeting: `{ "clip": { …, "meeting" } }`; `404` for another group's. Audited as `media.view`.

### GET /media/{mediaId}/playback-source, POST /media/{mediaId}/log-playback

Where a clip may be watched from, and the record of who watched.

### GET /media/{mediaId}/status
Get media status.

---

## 5. Issue Endpoints

The review queue (docs/upgrade/03-api.md, section 7, *The review queue*). Read by QA, the QA lead, group leaders, the coordinator and administrators; an editor reads the issues they reported. A group leader reads and works the issues on their own editors' clips only.

### GET /issues

One meeting's issues by standing, the escalated first.

**Query Parameters:**
- `event_id` - the meeting; without it, every meeting's
- `status` - `open` (default: every issue still standing), `escalated`, `resolved`, `closed`, `all`
- `severity` - `low`, `medium`, `high`, `critical`
- `type` - `no_audio`, `low_audio`, `blurry`, `shaky`, `cut_interview`, `filename_error`, `duplicate`, `other`
- `per_page` - 1 to 100 (default 50); `page`

**Response:** `{ "event_id", "standing", "counts": { "open", "escalated", "resolved", "closed", "all" }, "issues": [ { "issue_id", "type", "severity", "status", "description", "reported_by": { "id", "name" }, "reported_at", "clip": { "media_id", "clip_tag", "file", "camera_number", "editor": { "id", "name" } } | null, "group": { "id", "group_code", "name" } | null, "acknowledged_at", "in_hand_with", "escalation": { "by", "at", "reason" } | null, "resolved_at", "resolved_by", "resolution_notes", "updated_at" } ], "page", "per_page", "pages", "total", "generated_at" }`. The counts are whole, before the standing and the filters are applied.

### POST /issues/report

Report an issue on a clip: its own editor, QA, a group leader (on their own editors' clips) or whoever looks after the meeting.

**Request:**
```json
{
  "media_id": "MED-ABC12345",
  "type": "no_audio",
  "severity": "high",
  "description": "No audio in the entire recording"
}
```

**Response:** `201 { "status": "reported", "issue_id", "issue": { … } }`. Filed under the clip's editor's group. Tells the editor (when somebody else reported it) and, when rated high or critical, the leaders of the editor's groups.

### GET /issues/{issueId}

One issue in the reader's scope: `{ "issue": { … } }`; `404` for another group's.

### POST /issues/{issueId}/acknowledge

An open issue only; it is then in hand with the signed-in person.

**Response:** `{ "status": "acknowledged", "issue_id", "issue": { … } }`

### POST /issues/{issueId}/resolve

While the issue stands.

**Request:**
```json
{
  "resolution_notes": "Audio confirmed present after re-check"
}
```

### POST /issues/{issueId}/escalate

While the issue stands. The escalation stays on the issue (who, when, why) and the coordinator and the administrators are told, once while it stays escalated.

**Request:**
```json
{
  "reason": "Cannot resolve at group level"
}
```

## 6. Backup Endpoints

### GET /backup/coverage
The share of the meeting's clips on disks as the Operations page shows it (*The second copy*): `{ "event", "team": { "clips", "on_disk", "not_yet", "percent" }, "disks" }`, counted as the Backup page counts it (a clip is on a disk when a disk in service holds a copy whose hash matched, so the numbers fall when a disk is marked lost). A group leader's numbers are over their own editors; the disks, each as the Backup page says it with what it holds of the meeting, are the backup team's and an administrator's (`null` for the others). Administrators, team leads, group leaders, backup leads and the backup team; `event_id` is optional, the meeting in progress by default. The shape is in `docs/upgrade/03-api.md`, section 7.

The backup team's dashboard and what the team does (`GET /backup`, `GET /backup/summary`, `GET /backup/export`, `POST /backup/disks` and what a lead does about a disk or a round) are in `docs/upgrade/03-api.md`, section 7, and the desk's own routes in section 6. The earlier dashboard's backup answers (`/backup/pending`, `/backup/analytics`, `/backup/disk/{id}`, the pending-by lists, `/backup/team-pending-total`) and its ways to write a disk, a copy or a check by hand (`POST /backup/disk/register`, `POST /backup/create`, `POST /backup/verify`) were removed on 30 December 2026: a disk is registered by a lead with `POST /backup/disks`, and a copy is what a desk reports with the hash of the file it wrote.

---

### GET /healing-cases
One meeting's healing cases by standing (`event_id`, `status`, `q`, `group_id`, `per_page`, `page`), with the counts of each standing whole, each case said as the page needs it (admin, team-lead, group-leader; a leader reads their own groups' cases and those of no group). `GET /healing-cases/{id}` is one case; `POST` and `PUT /healing-cases/{id}` record and edit one with `before_clip` and `after_clip` by their codes; `POST /healing-cases/{id}/verify` records a finding with notes (admin, qa, qa-lead); `POST /healing-cases/{id}/publish` (admin); `DELETE /healing-cases/{id}` (admin, group-leader). The shape is in `docs/upgrade/03-api.md`, section 7.

### GET /storage
The storage forecast of the meeting named (`event_id`), else the one in progress: what was brought in and by what day, the pace of the last day's copies, the server's room and how long it lasts, each disk's room and how long it lasts at its own pace, the room on the disks in service against what is still to copy, and the footage by group and by editor (admin, team-lead, backup, backup-lead). The shape is in `docs/upgrade/03-api.md`, section 7.

### GET /backup/coverage
Get backup coverage stats.

### GET /backup/pending
Get pending backups list.

### GET /backup/disk/{diskId}
Get disk status.

---

## 7. Event Endpoints

### GET /events
List all events.

### GET /events/active
Get active events.

### POST /events
Create event (Admin only).

**Request:**
```json
{
  "name": "Healing Service January 2025",
  "description": "Monthly healing service",
  "location": "Nairobi",
  "start_date": "2025-01-15",
  "end_date": "2025-01-17"
}
```

### GET /events/{id}
Get event details.

### PUT /events/{id}
Update event (Admin only).

### POST /events/{id}/activate
Activate event.

### POST /events/{id}/complete
Complete event.

### GET /events/{id}/stats
Get event statistics.

---

## 8. Group Endpoints

### GET /groups
List groups.

### POST /groups
Create group (Admin only).

**Request:**
```json
{
  "name": "Blue Team - Camera 3",
  "description": "Handles cameras 3-5",
  "event_id": 1,
  "leader_id": 5,
  "leader_phone": "+254700000000"
}
```

### GET /groups/{id}
Get group details.

### PUT /groups/{id}
Update group.

### GET /groups/{id}/members
Get group members.

### POST /groups/{id}/members
Add member to group.

### DELETE /groups/{id}/members
Remove member from group.

### POST /groups/validate
Validate group code.

---

## 9. Dashboard Endpoints

The pages behind the Analytics page and the Operations center, and the editor's own day. The role
dashboards the old Home page read (`/dashboard/admin`, `/dashboard/group-leader`, `/dashboard/qa`,
`/dashboard/backup`, `/dashboard/editor`, `/dashboard/workflow-progress`) and `/dashboard/live-operations`
were removed on 30 December 2026; each role's Home reads its own page's routes now
(`docs/upgrade/03-api.md`, section 10).

### GET /dashboard/my-day
The signed-in person's own day for the meeting in progress (everyone): their counts as the board
counts them, their card, what asks for them, their computer, the close-out as it stands for them
and the open issues on their clips. `meeting` is null without a meeting in progress.

### GET /dashboard/incidents, /dashboard/comparative, /dashboard/predictive
The Analytics page (administrators, the coordinator and group leaders).

### GET /dashboard/alerts, /dashboard/sd-card-lifecycle, /dashboard/time-analytics
The Operations center (the same three roles).

### GET /quality-control
How completely the meeting's clips are named, against the form the administrators set (admin,
team-lead, group-leader, qa, qa-lead): the numbers, what is missing by field, the clips to look at
with what each lacks, the editors by name, the groups by code, the last days and the open issues
by type. A group leader reads their own editors only. `needs-training` and `editor/{id}` were
removed on 30 December 2026, as were the `/analytics/*` routes nobody read
(`docs/upgrade/03-api.md`, section 10).

---

## Error Responses

### 400 Bad Request
```json
{
  "status": "error",
  "message": "Validation failed",
  "errors": {
    "field": ["Error message"]
  }
}
```

### 401 Unauthorized
```json
{
  "error": "Unauthenticated"
}
```

### 403 Forbidden
```json
{
  "error": "Unauthorized"
}
```

### 404 Not Found
```json
{
  "error": "Resource not found"
}
```

### 409 Conflict
```json
{
  "status": "duplicate",
  "message": "Resource already exists"
}
```

---

*Gate 1 System - API Reference*
