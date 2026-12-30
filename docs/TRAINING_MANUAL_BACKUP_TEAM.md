# Gate 1
## Backup Team Training Manual
### Version 2.0, 29 December 2026

This manual is written only for the backup team — the backup lead and the
backup members — and only for what is built. Your job is the second copy.
Nothing is safe until it is on a disk and read back; a RAID is not a backup.

---

## 1. Your role

- Bring the registered disks to the editors' desks, a round at a time, so the
  app at each desk copies the clips the round asks for.
- Mark each disk the first time it is plugged in at a desk, with the code a
  backup lead has, so the server knows which disk is where.
- Watch what is on a disk and what is not; bring the right disk to each editor.
- Say when a disk is lost, and when it is found.
- Keep the disks: labelled, whole, in a safe place between rounds.
- When a meeting may be archived, take the masters off the server by hand:
  from then on the disks are the only copy.

---

## 2. Your pages

| Group | Page | What it is for |
|---|---|---|
| Home | **Home**, **Notifications**, **Profile** | The day, what the server told you, your account |
| Storage | **Backup** | Where the team stands, the rounds, each editor's clips, the disks, what went on |
| | **Storage forecast** | Storage and backup by disk, by group, by editor |
| | **Data protection** | One tab for you: **Retention**, what each closed meeting keeps and whether it may be archived |
| People | **Users** (the backup lead) | Invitation links, and many at once, for the backup team |
| | **Help** | Answers in the app |

---

## 3. The disks

### 3.1 Registering

A disk is **registered** on the Backup page by a backup lead: a label like the
cards' (`G1-0001`), and the server keeps its identity. Registered disks are
labelled, and the label is what people say.

### 3.2 Marking at a desk

The first time a disk is plugged in at a desk, the editor's app shows on its
Today: *A new backup disk is plugged in. Mark it on Sync.* The editor marks
it, entering the **code a backup lead has** for that disk; from then on the
server knows the disk is at that desk, and the editor's clips for the round go
to it. A disk that is plugged in but is not the disk the team brought to that
desk copies nothing: the app says so.

### 3.3 Rounds

The team's numbers — set by a backup lead or an administrator on the Backup
page — are the rounds of the day, as times (`13:00, 18:00`), and how often a
disk is read back. For each round the page lists **which disk to bring to which
editor**, and each editor's clips waiting for it. An editor can be **skipped
this round**, with the reason kept; their clips wait for the next one.

### 3.4 What counts as a copy

When the app at a desk copies a clip to the disk, it **reads the copy back and
compares it with the server's own fingerprint** of the clip. A copy counts
only when the two match. That is why the report may say *nothing left* only
when every renamed clip is on a disk with the server's hash — and why a copy
that hashes otherwise never counts.

Bring the disks in at every round even when the page says everything is on a
disk: a clip named since then waits on it.

### 3.5 Lost, found, retired

| What happens | What to do | What the server does |
|---|---|---|
| A disk is lost | **Mark lost**, with what happened | Its copies count for nothing at once. Its editors are assigned another disk; the close-out waits for those clips again |
| A lost disk is found | **Mark found** | It counts again only after it has been **read back**, which happens the next time it is plugged in at a desk |
| A disk is worn out | **Retire** | It is no longer brought to a desk; its copies stay recorded as what they are |
| A disk runs out of room | — | The app says so, the page lists it as a problem, and the team brings another |

A copy of a clip an administrator removed stays on a lost disk until the disk
is found and plugged in; the Data protection page says so honestly rather
than pretending otherwise.

### 3.6 The Storage forecast

**Storage forecast** says whether the server and the disks have room for the
meeting. The numbers along the top are brought in, how fast it is being
copied, the server's room, what is still to copy, the room on the disks and
how many disks are in service. **Room for the meeting** shows the server and
the disks as bars; when the disks in service cannot hold what is left to
copy, the page says about how many more disks are needed, and that is the
moment to register them and bring them to the desks. **The disks** lists each
with its standing, its room and when it is full at its own pace of the last
day. By group and by editor say whose footage is waiting, so that help can be
offered where it is needed. The page reads itself again every half minute.

---

## 4. The close, and after

At the close of the meeting, every kept clip must be on a disk in service with
the server's hash. The close-out board shows each editor's share, and the
leaders' summary says where the team stands. When everything is on a disk, the
coordinator closes the meeting.

After the close, on **Data protection → Retention**, each closed meeting says
what it keeps on the server and whether it may be archived: closed, every kept
clip on a disk in service, no copy left on a computer, and the days passed
since the closing. When the clock says a meeting may be archived, it tells the
administrators, the coordinator and you. An administrator marks it archived
as a record; **the masters then leave the server by your hands**, and from
then on your disks are the only copy. Keep them accordingly: two places, never
one.

---

## 5. What you must not do

- Bring a disk to a desk without marking it, or with another disk's code.
- Trust a copy because a file is there. It counts when the server's hash says
  so, and the page is where that is said.
- Erase a disk by hand. A copy of a removed clip is erased when the disk is
  next plugged in at a desk, by the app, and said.
- Leave the disks in one place with the server. A fire or a theft takes both.
- Take the masters off the server before an administrator has marked the
  meeting archived.

---

## 6. When something goes wrong

| What you see | Do |
|---|---|
| An editor's app says the disk is not the one the team brings | It is marked for another desk. Check the label and the page; mark it for this desk only if the round says so |
| A disk is full | Tell the lead; bring another. The page lists the disk as a problem |
| Clips did not copy to the disk | The app says how many; the page shows them waiting. The copy is made again at the next round |
| The page says a disk is never marked | It was registered and never plugged in at a desk with its code. Bring it, or retire it |
| A disk is lost with the only copies of an editor | Mark it lost; the editor is given another disk; the copies are made again from the editor's computer, which is why cleanup waits for the disk |

---

## Quick reference

| To | Where |
|---|---|
| Register a disk | Backup → Register a disk |
| Mark a disk at a desk | The editor's app, Sync, with the code |
| See which disk to bring to whom | Backup → today's rounds |
| Skip an editor this round | Backup → skip, with the reason |
| A disk lost, found, worn out | Backup → mark lost, found, retire |
| What may be archived | Data protection → Retention |

---

*Gate 1 — preserving evidence with dignity.*
