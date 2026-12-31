# Gate 1
## Administrator Training Manual
### Version 2.0, 29 December 2026

This manual is written only for administrators, and only for what is built:
the dashboard at `https://<the server>/`, its pages as the menu lists them for
an administrator, and the rules the server enforces. Where a rule is enforced
the manual says so; nothing here asks you to be careful about something the
server allows you to do carelessly.

The operator's book — installing, upgrading, going back, copies of the
database — is separate: [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md).

---

## 1. Your role

You decide what the system does for everyone, and you are the last pair of
eyes on what leaves it:

- accounts, roles and groups;
- the form every clip is named with, and the file name it produces;
- the switches and policies on Data protection;
- removing footage from the server, with a second administrator;
- saying a meeting may be archived, when every reason not to has gone.

You do not do the daily work of the meeting. The coordinator and the group
leaders do, and the less they need you during a meeting, the better the
meeting goes. Set everything the day before.

---

## 2. Your pages

The menu has six groups. An administrator sees all of them.

| Group | Page | What it is for |
|---|---|---|
| Home | **Home** | The meeting in progress and its queues: open, acknowledged, in progress, resolved, pending backups, by editor |
| | **Notifications** | Everything the server told you |
| | **Profile** | Your name, address and password |
| Meeting | **Groups** | The groups and their members |
| | **Events** | The meetings: made ahead of the day, started on the day, marked completed |
| | **Operations center** | What needs a person now, the cards of the meeting, the share of its clips on disks, the productivity of the day |
| | **Oversight** | Every group's board: cards overdue, clips to name, syncs stuck |
| | **Close-out** | The closing of the meeting: sign-offs, exemptions, the share on disks |
| | **Analytics** | The numbers over the day |
| | **Cameras** | The cameras of the meeting, and the cards seen in each |
| Review | **Broadcast library** | The clips a broadcast may see, and their downloads |
| | **Quality control**, **Issues**, **Search and playback**, **Media library** | Review and search |
| | **Healing cases** | The cases the team follows, each verified and published when it is ready |
| Storage | **Backup** | The backup team's disks, rounds and report |
| | **Storage forecast** | Storage and backup as they stand: by disk, by group, by editor |
| | **Data protection** | The clearing switch, the local cleanup policy, removal requests, the retention report |
| People | **Users**, **Shifts**, **Approvals** | Accounts, who is on when, registrations to approve |
| Administration | **Reports**, **Activity**, **Audit**, **Devices**, **Tag form**, **Settings** | Exports, what happened, the record, the computers that run the app, the naming form, the server's mail and name |
| | **Help** | Answers in the app |

---

## 3. Set these the day before a meeting

### 3.1 The meeting, in Events

The meeting in progress is at the top, with how its close-out stands. Under it
every meeting, with its standing and its close-out.

- **New meeting**: a name, the first day, the last day if there is more than
  one, where, and what it is about. The server makes the code.
- **Start** on the day. You are asked first. If another meeting is still in
  progress, the page says which one and how its close-out stands: starting
  the new one marks that one completed, and its sign-offs can still be
  finished from Close-out.
- **Complete** once the close-out is done. You are asked first, and told if
  the close-out is not finished. A completed meeting can be started again.

An archived meeting is a record: it is not started or changed any more. A
meeting is closed in **Close-out** and archived in **Data protection**
(section 4.4). The coordinator may do everything on this page too.

**The groups**, in **Groups**. Choose the meeting. **New group** asks for a
name, what the group is about, its leader if one is chosen (they get the
leading role with the group) and the phone the leader can be reached on.
**Add a member** offers every account not in the group; **Remove** takes one
out, after asking you. A group leader sees their own groups in this page and
changes nothing; the coordinator sees every group and changes nothing.

### 3.2 Accounts, in Users

The page has three parts, chosen by a tab.

**Accounts** lists every account. Find one by a name, an address, a role or
its standing. An account has a name, an address, a phone if there is one, and
one or more roles. Roles decide the menu: an editor sees almost nothing of the
dashboard, because an editor's work is in the app.

- **Add an account** asks for the name, the address, a password to start with
  (eight characters at least) and a tick for every role the person has.
- **Change** changes the name, the address, the phone or the roles. Tick every
  role the person has: a person with two keeps both unless you untick one. A
  new password is set only if you type one.
- **Switch off** stops an account at once, everywhere; **Switch on** lets it
  back. **Remove** deletes it. Both ask you first.
- An account that asked for itself and is **Waiting for approval** has an
  **Approve** action in its row: it opens the same dialog as *Approvals*
  (section 4.4), where you choose the group the person joins. Switching such
  an account on does not approve it, and changing its roles does not either;
  an approval is always into a group.
- A group's leader must be an account that is approved and on. The server
  refuses a leader who is still waiting, and says so.
- You cannot switch your own account off or remove it, and nobody can give
  themselves a role.

A person's groups are changed in **Groups**, by adding or removing them there.

**Invitations** makes a link a person follows to make their own account, with
the role and the group chosen when the link is made, the number of times it
works and the days it works for. The server does not send the link: copy it
and give it to the person yourself. The list under the form shows every link
that still works and how many uses are left. **Stop the link** ends one at
once. Broadcast is not invited this way: a broadcast account is added one by
one, under Accounts.

**Many at once** brings in one line a person, `name,email,phone`, pasted in or
chosen as a file, up to 500 lines, all with one role and, if chosen, one
group. An address that is already there is skipped and listed. Each person's
password to start with is shown once, after the import: **Copy the names and
passwords** before you leave the page.

Every address is checked as an address, with no line break in it. Every change
is in **Audit**.

### 3.3 The naming form, in Tag form

This is the most important page for the footage. It decides:

- which fields the editor fills for each clip, and in which order;
- which are required (by default the full name, the condition, the region and
  the agreement to be filmed);
- what each field is called on the form, and whether **Condition** and
  **Region** are typed into, with the list offered as suggestions as the editor
  types (the default), or chosen from the list alone;
- the lists of conditions and regions offered;
- the reasons a clip may be set aside for;
- the **template** the file name is made from.

When a field is typed into, an editor can save a value the list does not have.
Under each list the page shows **Typed by editors, and on no list**: each such
value with how many clips carry it, and **Add … to the list** to offer it from
now on. Look at it after a day of tagging: a value many editors typed is one
the list should offer.

Change it between meetings, never during one: clips named with one form and
clips named with another in the same meeting cannot be told apart afterwards.

### 3.4 Settings

The page has nine parts, chosen by a tab; each part is saved on its own with
**Save this part**, and every change is in the record. A value the server cannot
keep is refused under its field, in words, and nothing of that save is taken.

**Uploads and devices**: how many clips may be uploaded at once on the server and
from one computer, the size of a piece a clip travels in (smaller is kinder to a
poor network), the fastest upload from one computer (0 is no limit), the endings
counted as clips and those brought along with a clip (without dots, separated by
commas), after how many seconds without a sign of life a computer is shown as
away, whether a computer joins at once or waits on **Devices**, and whether
clearing a card is offered in the app. The computers hear of a change at their
next check-in; the page says so when you save.

**Previews**: whether a small copy of every clip is made for watching from the
server, its height, and how hard the server works on it.

**Oversight**: how many minutes a card may stay in an editor's computer before the
camera is waiting, after how many minutes a warning still true is raised and the
next role up told, after how many it is told again, and from which hour of the
meeting's last day an editor with clips still to name is told.

**Broadcast and close-out**: what a person of Broadcast may see of a clip (the
code is always shown, it is how a clip is asked for), and whether an open sign-off
keeps a meeting from closing.

**Backup rounds**: the hours of the rounds (as 13:00,18:00), after how many hours
without a backup an editor is overdue, and after how many days a disk is read
back when plugged in.

**Computers and the server**: whether copies are taken off the editors' computers
after a meeting, when they go to the trash and when they are gone, whether clips
nobody kept are cleaned too (the same policy as on **Data protection**), and how
many days the server keeps a meeting's clips. A setting nobody has saved yet
shows the value in use and says so.

**Tag form**: the form an editor fills for a clip, as on its own page.

**General**:

- **The name in the server's mails**: what the server calls itself at the head
  of every letter it sends, in its subject as on its page.
- **The dashboard's address**: leave it empty to keep the one the installer set;
  the address in use is written under the field. The links in the server's mails
  (a password reset, an approval, an invitation) lead there.
- **People may ask for their own account**: on, the sign-in page's *Ask for one
  account* takes a request; off, only an account you make or an invitation makes
  one.
- **A new account waits for approval**: on, an account someone asked for waits
  until it is approved in **Approvals**; off, they can sign in at once.

**Mail**: the account the server sends from (server, port, security, user name,
password, from address, from name). A password that is kept is never shown; type
a new one to change it, leave the field empty to keep it. **Send the test mail**
to your own address before every meeting: the server connects with what was
saved and writes to the address you give. Until a mail server is set, no letter
leaves: **Approvals** then says so at its top, and a person who asks for a new
password is told the server has no mail. Set the mail, then tell the person by
word of mouth or ask for the link again.

Every change is in **Audit**.

### 3.5 Data protection

Four things live here, and three of them are tabs kept in the address.

**Clearing cards** (a card, not a tab). A switch for everyone. When it is
off, no card is cleared at any computer, the server refuses every computer
that asks, and the app tells editors an administrator switched it off. The
server refuses first, so an app changed by hand cannot ask around it. Turn it
with the button; a word of confirmation says what it means; the audit log
keeps who turned it and when.

**Local cleanup** (a tab). What happens to the copies on the editors'
computers after a meeting closes. The rule that never bends: *a clip somebody
kept leaves a computer only when it is on the server and on a backup disk in
service with the server's hash.* It is checked when the copy goes to the
computer's trash and again before it is purged, and a copy is put back if the
disk is lost in between. The policy sets whether cleanup is on (it is, by
default), the days before a copy goes to the trash and before it is purged,
and whether the clips nobody kept are cleaned too (they are, by default: they
have no copy anywhere by design). A meeting can be **held** with a reason,
released, or started today. The coordinator sees all of this and changes
nothing.

**Removal requests** (a tab). Footage leaves the server only by a request:
an administrator asks, with a reason, for clips by id or tag; the server reads
them back first and says of each whether it may be asked for and why not; a
**second administrator approves** — never the same person. Whoever asked may
take the request back before it is carried out. What is removed: the footage,
its preview and its picture. Its copies on the editors' computers go by the
cleanup plan at once; its copies on disks are erased when each disk is next
plugged in at a desk; a lost disk keeps its copy until it is found, and the
page says so. A removed clip is in no count and no list from then on, and is
never uploaded again.

**Retention** (a tab). What each closed meeting keeps on the server, where its
second copies are, and whether it may be archived: closed, every kept clip on
a disk in service, no copy left on a computer, and the days passed — thirty by
default, which you set once here. Archiving is a **record**: from then on the
disks are the only copy and the masters leave the server by the backup team's
hands, so nothing is moved by the page. The clock says once, to you, the
coordinator and the backup team, when a meeting may be archived.

### 3.6 Backup

The backup team runs the disks; you see the same page. A backup lead or an
administrator sets the team's numbers: the rounds of the day, and how often a
disk is read back.

### 3.7 The cameras, in Cameras

Choose the meeting above; the one in progress is chosen for you. Add each
camera with a code that has a number in it (`CAM-003`) and the group that
films with it: the number is the camera's number, and a card says which camera
it was in by it, so the code and the number belong to one camera *in this
meeting*; the next meeting uses the same ones again. The model, the serial
number, the standing (in use, set aside, under care) and a note can be filled
in or changed later. Under each camera are the cards seen in it during the
meeting, as the computers reported them. A card's number is the one it was
given when first seen and cannot be corrected here, so ask the team to name
cards for their cameras (`SD-014` for camera 14). Removing a camera takes it
off the list; its clips keep their camera's number.

---

## 4. During the meeting

### 4.1 Oversight and Close-out

You see every group. You can **nudge** an editor from the board; the app shows
it on the editor's Today as *a nudge from your leader*. At the close, group
leaders sign off their groups; you may **exempt** a clip that cannot be
named, and you may have clips uploaded as untagged. The meeting closes when
every sign-off stands or is exempted; a close is refused while a reason stands.

### 4.2 What only an administrator does

| Action | Where | What the server checks |
|---|---|---|
| Switch clearing off or on | Data protection | Recorded; every device told in its next config |
| Set the cleanup policy, hold, release, start | Data protection | Days within range; a reason for a hold |
| Ask for removal, approve, refuse, retry | Data protection | The approver is not the asker; clips read back first |
| Set the retention days; archive a meeting | Data protection | 7 to 3650 days; no reason standing |
| Exempt a clip; close the meeting | Close-out | Every editor accounted for |
| Manage accounts and roles | Users | Nobody gives themselves a role |
| Let a computer in, withdraw one, let one back in | Devices | Recorded; a withdrawn computer is refused everywhere until it is let back in |
| Turn *Let it in at once* off or on | Devices | Recorded; a computer already let in is not withdrawn |
| Set the naming form, the lists, the template | Tag form | The template names the clip's tag once |

### 4.3 Audit

Everything above is in **Audit**, in order, with who, when, from where, and
what changed. Find an entry by a name, an address or an action, by the action,
by what it is about, or by the days; **Details** shows one entry in full. The
record is a chain: each entry carries the hash of the one before it, and the
database refuses any change to a row.

**Check it now** walks every entry and says whether the record is whole. Run it
when something disagrees with what you remember: the record is right, and the
check says which entry was changed or removed if one was.

### 4.4 The accounts waiting, in Approvals

When someone asks for their own account while *A new account waits for
approval* is on, they wait in **Approvals** until you, the coordinator or a
group leader decides (a leader for the people of their own groups, into their
own groups). **Approve…** names the group they join as an editor, any group,
with a note kept on their account if you write one; **Refuse…** refuses them
with a reason. The server mails them either way, and the decision is in the
record. While the server has no mail set, the page says so at its top (with the
way to Settings): the decision stands, but nobody is told by mail, so tell the
person another way, and set the mail (3.4). A refused address stays taken, so the person cannot ask again with it
(D-27). To bring someone in without waiting, make an invitation in **Users**.

### 4.5 Who is on when, in Shifts

**Shifts** shows who is on when, a day of the meeting at a time: the day in
progress first, with who is on now, whether they are at their computer, and who
comes next. **Add a shift** names who, the group, the day and the hours; a
person is never put in two places at once, and the page says who is already on
when the hours would overlap. A shift still to come can be changed or removed;
one that has begun stays on record. On the day, **Mark arrived** and **Mark
left…** stand in for the editors' own checking in and out. A group leader does
all of this for their own groups only.

### 4.6 The Operations center

**Operations center** shows one meeting, the one in progress by default, in
four parts behind tabs. **Attention** is what the server found in the last day
that needs a person, the serious first: a clip deleted on a computer, a card
taken out early, a copy that has stopped, an editor away with a copy under
way, an issue that is serious and open. It reads itself again every half
minute while it is on screen. **Cards** lists every card seen in the meeting
with how it stands and who had it last; a card taken out early too often is
one to look at, and is said so. **The second copy** says how many of the
meeting's clips are on a disk and how many are not yet (nothing on a lost disk
counts, so the numbers fall when a disk is marked lost), and lists the disks as
**Backup** does, each with its standing. **Productivity** says how the day goes: clips an hour, minutes a copy,
clips by the hour, who is bringing them in, and the copies that are slow. The
board of every group is in **Oversight**; **Open Oversight** at the top goes
there.

### 4.7 What happened, in Activity

**Activity** shows one day of the meeting, today by default, the newest
first: every card's movements (seen, a copy started, paused or finished,
cleared, taken out early), every shift (made, changed, someone arrived or
left), every issue (reported, escalated, resolved) and the meeting's own steps
(started, the close-out begun, signed off, closed, a nudge, the clearing of
cards switched on or off). Each line says who did what, in words. Choose the
meeting and the day, and **What to show** with the day's count beside each
kind; **Show more** brings what came before. Today is read again every half
minute while it is on screen. Nothing is written for the page: it is read
from the server's own records, so it cannot disagree with them. **Audit** has
every change, for administrators; this is the day in words.

### 4.8 Reports

**Reports** shows one meeting and one day (today by default). *The day in
numbers* says what the day brought: the copies, the clips and their size, the
second copy made, the issues, and each editor who brought in a clip. *The
meeting in numbers* says how the whole meeting stands: clips, the share on
disks, copies, issues, and clips by group and by editor. Under them, *Take a
list away* offers the files a spreadsheet opens, each made when you ask for
it: the clips, the issues, the healing cases, how the editors did over the
last seven days, the second copy copy by copy, and the record. A coordinator
and a group leader are offered fewer, by the same rule as their pages.

### 4.9 Analytics

**Analytics** shows the meeting over the last days in five parts. *By day*
is the last seven days: the clips brought in and the second copies made,
day by day, with today against yesterday. *Groups* is each group's clips and
its share on disks. *Editors* is each editor's clips, listed by name: the
numbers say who has much on their plate, so that work can be moved; they are
not a ranking. *Incidents* is what went wrong over the last seven days:
clips deleted on a computer, cards taken out early, naming issues.
*Planning* is how the day is going: the work waiting, the pace, whether
there are few or many hands, at this pace when the waiting work is done, and
who is at their computer with what on their plate. The productivity of the
day and the cards are in **Operations center**.

---

### 4.10 The Media library

**Media library** shows the meeting's clips by where they stand. The numbers count each
standing (clips, named, on the server, on a disk, with an open issue, flagged, still to name,
removed), and a tab lists each; the removed are a record alone and cannot be watched or taken
out. Choose **Open** on a clip to watch it, report an issue on it, flag it for Broadcast, copy
the link to its preview or take it out, as in Search and playback. The page reads itself again
every half minute while it is open.

### 4.11 The Storage forecast

**Storage forecast** says whether the server and the disks have room for the meeting. The numbers
along the top are brought in, how fast it is being copied, the server's room, what is still to copy,
the room on the disks and how many disks are in service. **Room for the meeting** shows the server
and the disks as bars: how long the server lasts at the rate of the last hour, and whether the disks
in service can hold what is left to copy. When they cannot, the page says about how many more disks
are needed: register them on the Backup page and bring them to the desks. **The disks** lists each
with its standing and its room, and when it is full at its own pace; **Brought in by day**, **By
group** and **By editor** say whose footage it is, so that help can be offered where it is needed,
never to rank anyone. The page reads itself again every half minute while it is open.

### 4.12 The Healing cases

**Healing cases** holds a person's testimony with the clips that show it. A leader of a group or
the coordinator records a case: the person, what happened, when, the group, and the clips before and
after by their codes. Open a case to read it and to watch its clips. **Review…** asks for your
finding (confirmed, partly confirmed, not confirmed) and what you saw; a finding short of confirmed
keeps the case under *To confirm*; **Publish** shares a confirmed case outside the review. You may
also edit a case and take one out; the record of a case stays on the Audit page. Testimony is
personal data: you, the coordinator and group leaders are the only ones who read this page. The page
reads itself again every half minute while it is open.

### 4.13 The computers that run the app, in Devices

**Devices** holds the computers that run the Gate 1 app, each under the account someone signed
in with on it, the newest first: whose it is, the system it runs, whether it is online now, and
how it stands, *Waiting*, *Let in* or *Withdrawn*. The tabs count each standing.

A computer asks to join when someone signs in to the app on it. While *Let it in at once* is
ticked it is in from that moment. Untick it and **Save** when every computer should wait for
you: it then waits on this page, touching nothing, and its screen says so. Turning it off does
not withdraw a computer already let in. A change is not saved until **Save** is pressed.

**Let in…** on a waiting computer lets it work from its next call; **Withdraw…** on a waiting or
let-in computer refuses it everywhere from its next call: it sends nothing and clears nothing,
its screen says so, and asking to join again changes nothing. Write why; it is kept with the
record and is shown on the page. **Let back in…** on a withdrawn computer lets it in again.
Each decision is on the Audit page.

## 5. What you must not do

- Remove footage from the server by hand, or by the file manager. It is a
  removal request, with a reason and a second administrator.
- Empty an editor's *Gate 1 Trash*, or a disk, by hand. The server counts
  what is there.
- Change the naming form during a meeting.
- Approve your own removal request (the server refuses it: find another
  administrator).
- Give anybody a role because they asked for it in person; the request is in
  **Approvals**, and it is recorded.
- Look at footage you do not need to. Watching is recorded, per clip, with
  your name on it.

---

## 6. When something goes wrong

The operator's book has the table: [`DEPLOYMENT_GUIDE.md`, section 10](DEPLOYMENT_GUIDE.md).
For what is the server's and not the operator's:

| What you see | Do |
|---|---|
| An editor's app says the server is not to be trusted | The certificate was replaced without the authority. Stop everything; it is a security event, not a fault |
| Clearing is refused everywhere | Look at **Clearing cards** on Data protection: you or another administrator switched it off |
| A removal request fails when carried out | Open it: the page says which clip stayed and why; **Retry** runs it again |
| A meeting may not be archived | The page says every reason: a clip on no disk, a copy on a computer, the day not yet come |
| The mail does not arrive | **Settings**, Email, **Send a test** |

---

## Quick reference

| To | Where |
|---|---|
| Stop every card from being cleared | Data protection → *Clearing cards* |
| Set what happens to editors' computers after a meeting | Data protection → *Local cleanup* |
| Remove footage from the server | Data protection → *Removal requests* |
| Say a meeting may be archived | Data protection → *Retention* |
| Make a group, give it a leader, add or remove a member | Groups |
| Add or change a camera; see the cards seen in it | Cameras |
| Set the mail the server sends from; test it | Settings → *Mail* |
| Change how clips are named | Tag form |
| Add an account, switch one off, remove one | Users → *Accounts* |
| Invite a person, or bring many in | Users → *Invitations*, *Many at once* |
| See who did what | Audit |
| See the computers that run the app; let one in, withdraw one, let one back in | Devices |
| Make computers wait to be let in, or let in at once | Devices → *When a computer asks to join* |
| Check that the record is whole | Audit → *Check it now* |
| Close the meeting | Close-out |
| Approve or refuse someone who asked for an account | Approvals |
| Say who is on when; mark someone arrived or left | Shifts |
| See what needs a person now; the cards of the meeting; how much is on disks | Operations center |
| See what happened today, or on another day of the meeting | Activity |
| See the day and the meeting in numbers; take a list away as a file | Reports |
| See the last seven days, the groups, what went wrong, and how the day is going | Analytics |

---

*Gate 1 — preserving evidence with dignity.*
