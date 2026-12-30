# Gate 1
## Editor Training Manual
### Version 2.0, 29 December 2026

This manual is written only for editors, and only for what is built: the
Gate 1 app on the editor's computer, where the work is, and the few pages of
the dashboard an editor opens. The rules it describes are the system's, not
advice: each one is enforced, and the manual says where.

---

## 1. Your role

You are the first pair of hands on every recording, and the one who gives
each clip its name. You are responsible for:

- bringing the footage of a card onto your computer, whole and verified;
- naming each clip correctly, with the person's details as they are;
- saying when a clip is not usable, and why;
- keeping the card until the app says it may be cleared;
- doing your share when the backup team brings a disk to your desk.

You are not responsible for searching all footage, for the camera teams, or
for managing anyone.

---

## 2. Where you work: the Gate 1 app

The app lives in the menu bar or the tray. Its first start asks for the server's
address and shows a **fingerprint**. Compare it with the one on the welcome page
of the server (`https://<the server>/`), letter by letter. If it differs, stop
and tell your group leader: nothing is sent to a server that is not the one
pinned.

Then sign in with your account. The app keeps your session encrypted by the
operating system; you sign in again only when an administrator asks you to or
after a long time away.

The app has these screens:

| Screen | What it is for |
|---|---|
| **Today** | Your numbers for the meeting, counted by the server; what the server told you (a nudge from your leader, an alert); the closing of the meeting as it asks something of you |
| **Sync** | Your uploads, and the backup disks when the backup team's round is at your desk |
| **Tagging** (its own window) | Naming the clips, one by one |
| **Issues** | What could not be copied, and what you reported |
| **Settings** | The server's address and its fingerprint; where this computer keeps its working folder |

A card put in the computer opens its own small window.

### 2.1 Your account, and when you forget its password

Your account is made for you by an administrator or your group leader, who sends you an
invitation link; or you ask for one yourself on the dashboard's sign-in page, **Ask for one**, if
asking is open. An ask waits for an administrator's approval, and you get an email when it is
ready. If you forget your password, choose **Forgot password?** on the sign-in page and give your
email: if the account exists, an email brings a link to choose a new one. The link works once, for
an hour; nothing came? Check the spam folder, then ask your administrator.

---

## 3. Your day

Follow this order.

### 3.1 The card comes in

1. **Put the card in.** The app shows the card's label and the camera it is
   bound to. If the camera is not the one you expected, say so there; the
   card and the camera are bound once, in **Cameras**, by a coordinator.
2. **Copy.** Every file is copied to your working folder and **read back and
   hashed** as it lands. A file that does not read back is not counted as
   copied, and the app says which.
3. **The card waits.** Until every clip on it is safe on your computer, the
   app says the card *cannot be cleared yet*. That is not a fault.

### 3.2 Clearing the card

When every clip is safe, the app offers **Clear card**. Before it deletes
anything it asks the server, and the server answers only when:

- an administrator has not switched clearing off;
- no copy is under way on the card;
- the server knows the card, and every clip on it has a verified copy that may
  be cleared from here.

And the app checks its own side: that it holds every clip, at the size it was
copied, on this computer, from this card's volume. Everything is asked again
just before the first file goes. If any answer changed, nothing is deleted.

Clearing removes the clips from the card. They stay on your computer and go
to the server as usual. Take the card out when the app says you can, and put
it back in the camera.

If clearing is refused, the app says which of the reasons stands and what a
person can do. *Clearing cards is switched off* means an administrator switched
it off for everyone: do not clear by hand.

**Never delete files from a card with the file manager.** The camera may accept
the card again, but the server will not know, and the card will be asked for
by name at the close-out.

### 3.3 Naming the clips

Open **Tagging**. The form has the fields your administrator set, in the order
they chose, with the lists they chose: by default the full name, the age, the
condition, the region, and whether the person agreed to be filmed; a note for
the agreement and a note for the clip are optional. The file is renamed from
the form, by the template the administrator set; you never type the file name.

- **Save** keeps the clip's details and renames it. **Next** saves and goes on.
- **Back** returns to the clip before. A saved clip can be corrected: the
  second save is a **revision**, and the first stays in the record.
- A clip that cannot be used is **set aside**, with a reason from the list. It
  is not uploaded, and it is counted as decided.
- What you type is kept on your computer until the clip is saved, across
  restarts of the app and of the computer.
- After the meeting closes, a clip is no longer yours to change: the server
  answers *closed* and the app shows it.

Write the name as the person gave it, and the details as the person gave them.
The person's name and condition are in the record and in the file's name, and
nowhere else: not in the server's logs, not in a notification. That is by
design, and it is tested.

### 3.4 Uploads

Only a clip with a name is uploaded, and only after it is. The app uploads by
itself, two at a time, and **resumes** from where the server says it stopped:
if the server restarts, if the network goes, if the app is closed, nothing is
sent twice and nothing is lost. When the server is busy, it gives the app a
place in its queue and a time; the clip waits there and goes on.

Look at **Today** for *Waiting for the server*: reports that have not reached
the server yet. They go when it answers.

### 3.5 The backup disk at your desk

The backup team brings registered disks round, a round at a time. When the disk
for your desk is plugged in, the app copies to it every named clip the round
asks for, reads each copy back and compares it with the server's fingerprint of
the clip. A copy counts only when the two match. **Today** says when a new disk
is plugged in and asks you to mark it on **Sync**; mark it, so that the server
knows which disk is at which desk.

If a disk is plugged in that is not the one the team brings to your desk, the
app says so and copies nothing to it.

### 3.6 The meeting closes

When the meeting closes, **Today** says what is asked of you: clips still to
name, or copies still on your computer. Your group leader signs off for your
group; an administrator may exempt a clip.

After the close, your computer is cleaned by the server's plan, set by the
administrators: a clip leaves your computer only when it is on the server **and**
on a backup disk in service with the server's hash. It goes to **Gate 1 Trash**
under your working folder first, and is purged some days later; until the purge
it can be put back by the server's word if a disk is lost in between. If the
copy on your computer is not safe to go, the plan says so and keeps it.

Do not empty *Gate 1 Trash* by hand: the server counts what is in it.

### 3.7 The dashboard: My day

The app is where you work. If you open the dashboard in a browser and sign
in, you land on **My day**, one page about you and nobody else:

- **Your numbers** in the meeting: *Loaded · Named · Still to name · On
  server*, counted by the server exactly as your group leader's board counts
  them, so what you see and what they say agree;
- **What asks for you**: each thing the server found, in words, with what to
  do about it (a card in the computer too long, clips waiting for the server,
  a clip that could not be copied, a disk nearly full or not locked);
- **Your card**, and when it may be cleared;
- **Your shift**: on the day, **I have arrived** when you start and **I have
  left** when you finish. The server records both, and your leader and the
  coordinator see them on Shifts;
- **Your computer**: when the app was last heard from, its disk and its lock;
- **Issues on your clips** that are still open, and **the close-out** as it
  stands for you.

When somebody reports an issue on one of your clips, **Notifications** tells
you, with what was said. Put the clip right in the app; the issue is resolved
on the reviewer's Issues page.

The page reads itself again every half minute while it is open, and says when
its numbers were true. It never compares you with anyone.

---

## 4. What you must not do

- Delete from a card by hand, or format a card, before the app says it may be
  cleared.
- Rename a file by hand in the file manager: the app renames from the form, and
  the server trusts only that.
- invent or guess a person's details. If you do not know, ask the journalist
  who filmed, or set the clip aside with the reason.
- Share your account. Each account is one person; the server binds it to the
  computer that enrolled.
- Open the working folder over the network or put it on a network drive: the
  app refuses a network folder as a working folder.

---

## 5. When something goes wrong

| What you see | What to do |
|---|---|
| The card cannot be read, or some files were not copied | Look at **Issues**: the app says which. Do not clear the card. Try the card in another reader once; then tell your group leader |
| The card was pulled out during the copy | Put it back in. The copy goes on from where it was; nothing is copied twice |
| Your computer's disk is nearly full | The app waits when there is no room for what remains. Free room, or tell your group leader |
| The server cannot be reached | Keep working: copying and naming go on, and uploads wait. The app says when the server is back |
| The app says the server is not to be trusted | Stop. Do not sign in. Tell your group leader at once |
| A nudge from your leader | **Today** shows the clips it names and a button to go and name them |
| A clip of yours is refused at the server as *already removed* | An administrator removed it by a request. The app skips it; do not upload it again |

---

## Quick reference

| To | Do |
|---|---|
| Start | Compare the fingerprint, then sign in |
| Bring footage in | Put the card in; wait until every clip is safe |
| Clear a card | **Clear card**, only when the app offers it |
| Name a clip | **Tagging**: the form, then **Save** or **Next** |
| Reject a clip | **Set aside**, with a reason |
| Correct a saved clip | **Back**, then save again: a revision |
| Mark the backup disk at your desk | **Sync**, as **Today** says |
| See your numbers, your card, what asks for you, on the dashboard | **My day** |
| Say you have arrived, or left | **My day** → **Your shift** |
| Get help | Your group leader, then **Issues** in the app |

---

*Gate 1 — preserving evidence with dignity.*
