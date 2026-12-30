# Gate 1 System - Backend API

PHP/Laravel backend for the Gate 1 System (MCQEMS).

## Requirements

- PHP 8.1+
- MySQL 8.0+
- Composer

## Installation

```bash
# Install dependencies
composer install

# Copy environment file
cp .env.example .env

# Generate application key
php artisan key:generate

# Generate JWT secret
php artisan jwt:secret

# Run migrations
php artisan migrate

# Seed roles
php artisan db:seed

# Start development server
php artisan serve
```

## API Endpoints

### Authentication
- `POST /api/auth/login` - User login
- `GET /api/auth/register` - Whether asking for an account is open and whether it then waits for approval (the Register page asks before it shows a form)
- `POST /api/auth/register` - Asking for an account: the address is kept in lower case and one address is one account whatever its case; it waits for approval when the setting says so
- `POST /api/auth/logout` - User logout
- `POST /api/auth/refresh` - Refresh JWT token
- `GET /api/auth/me` - Get current user

### Agent (Desktop App)
- `POST /api/agent/register` - Register agent
- `POST /api/agent/heartbeat` - Agent heartbeat
- `GET /api/agent/config` - Get agent configuration
- `POST /api/agent/sd-card/bind` - Bind SD card to camera
- `GET /api/agent/sd-card` - Get SD card info

### Sessions
- `POST /api/session/start` - Start camera session
- `PUT /api/session/{id}/progress` - Update copy progress
- `POST /api/session/{id}/end` - End session
- `GET /api/session/{id}` - Get session details

### Media
- `POST /api/media/sync` - Sync media metadata
- `POST /api/media/batch-sync` - Batch sync
- `GET /api/media/search` - Find clips by whom they are about (code, file, name, condition, region, age, camera, card, editor, group, issue, days) or by where they stand (named, on the server, on a disk, flagged, removed), with the counts of each standing whole: every clip for whoever runs the meeting and QA, a leader's own editors'; each row a code and a file, never a path
- `GET /api/media/{id}` - One clip by its code, with its issues and its meeting
- `GET /api/media/{id}/playback-source` - Where a clip may be watched from, and why not
- `GET /api/media/{id}/status` - Get media status

### Issues
- `GET /api/issues` - The review queue: one meeting's issues by standing (`open`, `escalated`, `resolved`, `closed`, `all`), the escalated first, with what there is of each standing; a leader reads their own editors'
- `GET /api/issues/{id}` - One issue in the reader's scope
- `POST /api/issues/report` - Report an issue on a clip (editors too): filed under the clip's editor's group, telling the editor and, when serious, their leaders
- `POST /api/issues/{id}/acknowledge` - Acknowledge issue
- `POST /api/issues/{id}/resolve` - Resolve issue
- `POST /api/issues/{id}/escalate` - Escalate issue; the escalation stays on the issue

### Backup
- `GET /api/backup` - The backup team's dashboard: the report of the meeting (the team, every editor, every disk, the day's rounds, the problems, the runs)
- `GET /api/backup/summary` - The share of the meeting's clips on disks in numbers and a line per editor, for leaders
- `GET /api/backup/coverage` - The share as the Operations page reads it, counted as the Backup page counts (a copy on a disk in service whose hash matched); the disks for the backup team and an administrator
- `GET /api/backup/export` - The report as a CSV
- `POST /api/backup/disks`, `PATCH /api/backup/disks/{id}`, `POST /api/backup/disks/{id}/lost|found|retire|assign` - What a backup lead or an administrator does about a disk
- `POST /api/backup/rounds`, `POST /api/backup/rounds/skip`, `PUT /api/backup/settings` - The day's rounds and the team's settings

### Events
- `GET /api/events` - List events
- `POST /api/events` - Create event (Admin)
- `GET /api/events/{id}` - Get event details
- `PUT /api/events/{id}` - Update event (Admin)

### Groups
- `GET /api/groups` - List groups
- `POST /api/groups` - Create group (Admin)
- `GET /api/groups/{id}/members` - Get group members
- `POST /api/groups/validate` - Validate group code

### Dashboard
- `GET /api/dashboard/my-day` - The signed-in person's own day (everyone): their counts as the board counts them, their card, what asks for them, their computer, the close-out as it stands for them and the open issues on their clips, for the meeting in progress
- `GET /api/dashboard/incidents`, `/comparative`, `/predictive` - The Analytics page (admin, team-lead, group-leader)
- `GET /api/dashboard/alerts`, `/sd-card-lifecycle`, `/time-analytics` - The Operations center (the same roles)
- `GET /api/healing-cases` - The healing cases: one meeting's cases by standing (to confirm, confirmed, published) with the counts whole, each said as the page needs it; recorded and edited with the clips by their codes, confirmed with a finding and notes (admin), published (admin) (admin, team-lead, group-leader; testimony is personal data, read by leaders alone)
- `GET /api/storage` - The storage forecast: what the meeting brought in by day, the pace of the last day's copies, the server's room and hours left as the board counts them, each disk's room and hours at its own pace, room for what is still to copy, and the footage by group and by editor (admin, team-lead, backup, backup-lead)
- `GET /api/quality-control` - How completely the meeting's named clips fill the form, the clips for QA to look at, the editors by name and the groups by code (admin, team-lead, group-leader, qa, qa-lead; a leader reads their own editors)

## Roles

| Role | Slug | Description |
|------|------|-------------|
| Administrator | `admin` | Full system access |
| Editor | `editor` | Copy, rename, report, backup |
| Group Leader | `group-leader` | Monitor group, coordinate |
| QA Team | `qa` | Review issues, confirm fixes |
| Backup Team | `backup` | Verify backups, disk rotation |
