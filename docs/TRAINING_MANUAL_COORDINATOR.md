# Gate 1
## Coordinator Training Manual
### Version 2.0, 29 December 2026

The coordinator is the **team lead** in Gate 1: the person who runs the
meeting from the dashboard while the administrators have set everything the
day before. This manual is written for that role only, and only for what is
built. Where a rule is enforced the manual says so.

---

## 1. Your role

- You keep the meeting moving: every group's board is yours to read, and a
  nudge from you lands on an editor's screen.
- You sign off at the close, for the groups a leader did not, and you close
  the meeting.
- You see everything an administrator sees on Data protection and Backup, and
  change nothing there: those are an administrator's and the backup lead's.
- When something needs an administrator — clearing switched off, footage to
  remove, a meeting to archive — you ask, and the page says why it waits.

---

## 2. Your pages

| Group | Page | What it is for |
|---|---|---|
| Home | **Home**, **Notifications**, **Profile** | The day, what the server told you, your account |
| Meeting | **Groups**, **Events**, **Operations center** | The groups, the meeting, what needs a person now |
| | **Oversight** | Every group's board |
| | **Close-out** | Sign-offs, exemptions (an administrator's), the share on disks |
| | **Analytics**, **Cameras** | The numbers; cameras and their cards |
| Review | **Broadcast library**, **Quality control**, **Issues**, **Search and playback**, **Media library**, **Healing cases** | Review, search, the library |
| Storage | **Backup**, **Storage forecast**, **Data protection** | The disks and rounds; what protection stands |
| People | **Users**, **Shifts**, **Approvals** | Invitation links and many at once for leaders, QA, the backup team and editors; who is on when; registrations to approve |
| Administration | **Reports**, **Activity** | Exports and what happened |
| | **Help** | Answers in the app |

An administrator has three pages more, **Audit**, **Tag form** and **Settings**,
and the decisions described in section 4.

---

## 3. During the meeting

### 3.1 The meeting

Make the meeting in **Events** ahead of the day and start it on the day. You
are asked first. One meeting is in progress at a time; the editors' apps name
clips for it. If another is still in progress, the page says which one and how
its close-out stands before you decide: starting the new one marks that one
completed, and its sign-offs can still be finished from Close-out. Mark it
**Complete** once its close-out is done.
Name each card for its camera before the first card comes in (`SD-014` for
camera 14): the app sends the number with the card the first time it sees it,
and nobody can correct it afterwards. **Cameras** shows every camera of the
meeting with the group it works with and the cards seen in it; an
administrator adds and changes them, and the same code and number may be used
again in the next meeting.

### 3.2 The board, in Oversight

The board shows, for every group and every editor:

- **cards overdue**: a card copied and not yet cleared, past its time;
- **clips still to name**: copied and not yet saved in Tagging;
- **syncs stuck**: named clips that have not reached the server;
- **copies on a computer**, and what is on a backup disk.

The numbers are counted by the server from the records, never sent by the
devices, so they are right again by themselves after any restart. A group
leader sees their own groups only; you see all of them.

**Nudge** an editor from a line of the board. The app shows it on the
editor's Today as *a nudge from your leader*, with a button to go and name the
clips. A nudge is a word, not a warning: the alerts below are the server's.

### 3.3 The alerts

The server watches its own clock and tells people, in **Notifications** and
by mail, when:

- a card is overdue past its minutes (the group leader first; a card very
  overdue is critical and reaches you at once);
- a clip was deleted locally on a computer (critical: the leader and you);
- a sync is stuck, a copy failed, or an editor is away with clips to name;
- a preview backlog grows (the administrators);
- on the last day from the set hour, an editor still has clips to name.

Each alert is told once while it stays true, raised a level when it lasts, and
closed when it stops being true. An issue that QA or a leader escalates is told
to you too, in **Notifications**, leading to **Issues**.

### 3.4 The close, in Close-out

When the meeting ends:

1. Every group leader **signs off** their group: every clip named or set
   aside, every named clip on the server, every kept clip on a backup disk
   with the server's hash.
2. An editor who cannot finish is **exempted**, by an administrator, with a
   reason.
3. Clips that must go up although they were never named are **uploaded as
   untagged**, by an administrator.
4. You **close** the meeting. The close is refused while any reason stands,
   and the page says which.

The close-out board carries each editor's **share on the disks**: of the clips
that editor renamed, how many are on a disk in service. A copy that hashes
otherwise never counts; a lost disk counts for nothing until it is read back.

Closing is the moment the rest follows: the local cleanup of the editors'
computers begins by the policy an administrator set, and the retention days
start to count.

### 3.5 The accounts waiting, in Approvals

When someone asks for their own account while *A new account waits for
approval* is on, they wait in **Approvals** until you or an administrator
decides (a group leader decides for the people of their own groups).
**Approve…** names the group they join as an editor; **Refuse…** refuses them
with a reason. The server mails them either way, and the decision is recorded.
To bring someone in without waiting for them to ask, make an invitation in
**Users**.

### 3.6 Who is on when, in Shifts

**Shifts** shows who is on when, a day at a time: the day in progress first,
with who is on now and who comes next. **Add a shift** names who, the group,
the day and the hours; a person is never put in two places at once, and the
page says who is already on when the hours would overlap. A shift still to come
can be changed or removed. On the day, **Mark arrived** when someone starts and
**Mark left…** when they finish (they can do both themselves).

### 3.7 The Operations center

**Operations center** shows the meeting in four parts. **Attention** is what
needs a person now, the serious first: a clip deleted on a computer, a card
taken out early, a copy that has stopped, an editor away with a copy under
way, an issue that is serious and open. Read it first, then go to the board in
**Oversight** for the person; **Open Oversight** at the top goes there.
**Cards** lists every card of the meeting with how it stands and who had it
last; a card taken out early too often is said so. **The second copy** says how
many of the meeting's clips are on a disk and how many are not yet (nothing on
a lost disk counts, so the numbers fall when a disk is marked lost); the disks
themselves are the backup team's, on **Backup**. **Productivity** says how the day goes:
clips an hour, clips by the hour, who is bringing them in, and the copies that
are slow.

### 3.8 What happened, in Activity

**Activity** shows one day of the meeting in words, the newest first: every
card's movements, every shift, every issue and the meeting's own steps, each
with who did it. Choose the meeting and the day, and **What to show** with
the day's count beside each kind; **Show more** brings what came before. When
a leader asks what became of a card or when a shift was changed, this is the
page to read. **Audit** is an administrator's; this is yours.

### 3.9 Reports

**Reports** shows one meeting and one day (today by default): the day in
numbers (the copies, the clips, the second copy, the issues, each editor who
brought in a clip), the meeting in numbers (clips, the share on disks,
issues, clips by group and by editor), and the lists to take away as files a
spreadsheet opens: the clips, the issues, the healing cases and how the
editors did over the last seven days. The record and the second copy's file
are not yours; they are on **Audit** and **Backup**.

### 3.10 Analytics

**Analytics** is yours since 30 December 2026. *By day* shows the last seven
days, the clips brought in and the second copies made. *Groups* shows each
group's clips and its share on disks. *Editors* shows each editor's clips,
listed by name, so that you can see who has much on their plate and move
work; it is not a ranking. *Incidents* shows what went wrong over the last
seven days. *Planning* shows how the day is going: the work waiting, the
pace, whether there are few or many hands, and who is at their computer with
what on their plate.

---

### 3.11 The Media library

**Media library** shows the meeting's clips by where they stand. The numbers count each
standing (clips, named, on the server, on a disk, with an open issue, flagged, still to name,
removed), and a tab lists each; the removed are a record alone and cannot be watched or taken
out. Choose **Open** on a clip to watch it, report an issue on it, flag it for Broadcast, copy
the link to its preview or take it out, as in Search and playback. The page reads itself again
every half minute while it is open.

### 3.12 The Healing cases

You record and edit cases as a group leader does (3.11 of their manual), under
any group. You do not take a case out, confirm one or publish one: those are an
administrator's.

## 4. What you see on Data protection and change nothing of

| Part | What it says | Who changes it |
|---|---|---|
| **Clearing cards** | Whether cards may be cleared at all | An administrator |
| **Local cleanup** | The policy (on, the days, the clips nobody kept), and each closed meeting's cleanup: held with a reason, waiting, cleaning, done | An administrator |
| **Removal requests** | Every request to remove footage from the server: asked, approved, carried out, refused, taken back | Two administrators, never the same |
| **Retention** | Each closed meeting: what it keeps on the server, whether it may be archived, and every reason it may not | An administrator sets the days and archives; the backup team reads it too |

When the clock says a meeting may be archived, it tells the administrators,
you and the backup team at once. The masters then leave the server by the
backup team's hands; nobody moves a file from the dashboard.

### 4.1 Backup

You see the backup team's page: the disks registered and marked, the rounds of
the day, each editor's clips waiting for the disk, and the report. A backup
lead or an administrator sets the team's numbers. When a disk is lost, it is
marked lost on that page: its copies count for nothing until it is plugged in
and read back, and the editors concerned are given another disk.

### 4.2 The Storage forecast

You see the same page as the backup team: whether the server and the disks
have room for the meeting, how long the server lasts at the rate of the last
hour, each disk with its room and when it is full, and whether the disks in
service can hold what is left to copy. When the page says they cannot, and
about how many more disks are needed, that is the moment to speak to the
backup lead. You change nothing on this page.

---

## 5. What you must not do

- Close a meeting while a reason stands. The server refuses it; find the
  reason and the person who can clear it.
- Nudge in anger, or twice within minutes. One nudge is a word; two are noise.
- Ask an editor to clear a card by hand, or to rename a file by hand. If the
  app refuses, the refusal is right until an administrator says otherwise.
- Look at footage you do not need to. Watching is recorded, per clip.

---

## 6. When something goes wrong

| What you see | Do |
|---|---|
| No card can be cleared, anywhere | An administrator switched clearing off: Data protection says so. Editors keep their cards; nothing is lost |
| An editor's app says the server is not to be trusted | Stop that editor. Tell an administrator at once: it is a security event |
| Uploads wait for everyone | The server may be full or restarting. The app waits and resumes; the operator's book has the rest |
| A group leader is away | You sign off their group yourself, from Close-out |
| A disk was lost | Mark it lost on Backup; give its editors another disk at the next round |

---

## Quick reference

| To | Where |
|---|---|
| Start the day | Events → Start |
| End the meeting's days | Close-out, then Events → Complete |
| See who is behind | Oversight |
| Tell an editor | Oversight → nudge |
| Sign off, close | Close-out |
| A lost disk | Backup → mark lost |
| What needs an administrator | Data protection |
| Approve someone who asked for an account | Approvals |
| Say who is on when; mark someone arrived or left | Shifts |
| See what needs a person now | Operations center → *Attention* |
| See what happened today, or on another day of the meeting | Activity |
| See the day and the meeting in numbers; take a list away as a file | Reports |
| See the last seven days and how the day is going; who has much on their plate | Analytics |

---

*Gate 1 — preserving evidence with dignity.*
