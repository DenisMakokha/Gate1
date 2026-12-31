# 04 — Editor agent

The agent is where the editor's day is won or lost. Everything in this section serves one path: **card in → copy → verify → card back to the camera → tag while listening → renamed clips sync.**

## 1. What the agent does, end to end

| Step | What the editor sees | What the agent does |
|---|---|---|
| First run | A five-screen wizard | Saves server address and certificate pin, signs in, checks the working folder, enrols the device |
| Card inserted | Popup: "SD-014 · 10 clips · 58 GB · about 11 min" with **Copy all** | Identifies the card, lists its media files, estimates the time |
| Copy | Per-file progress, speed, time left | One pass from the card with SHA-256 computed on the fly; each finished file is immediately re-read and compared |
| Verify | "10 of 10 verified" | Sends each hash to the server; the server records the confirmation |
| Clear card | "All clips verified. Clear SD-014 for the camera?" | Checks the release rules again, deletes only the ingested files, reports each one |
| Card out | "You can remove SD-014" | Flushes, closes handles, records the removal when the volume disappears |
| Tag | Player and form, clip 1 of 10 | Plays, saves, renames, moves to the next clip |
| Sync | Small badge on each clip: queued, uploading 43 %, synced | Uploads only renamed clips, in the background, with resume |

## 2. Module map

| Path | Status | Responsibility |
|---|---|---|
| `src/core/config/serverConfig.ts` | new | Server URL, certificate pin |
| `src/core/config/deviceConfig.ts` | new (2.8) | The device's settings in one answer (03, section 2), kept from one run to the next; a version heard of that differs asks for the answer again |
| `src/core/device/enrolment.ts` · `deviceInfo.ts` · `autoStart.ts` · `singleInstance.ts` · `heartbeat.ts` | new | Device identity, enrolment, login item, one running instance, the heartbeat every thirty seconds |
| `src/core/drives/types.ts` · `win.ts` · `mac.ts` · `linux.ts` · `index.ts` | new, replaces `sdDetectorWin.ts` | Detect added and removed volumes on three systems |
| `src/core/cards/identity.ts` · `registry.ts` · `custody.ts` | new, replaces `sdSessionEngine.ts` | Volume id, known or unknown, relink, custody events |
| `src/core/ingest/session.ts` · `copyEngine.ts` · `verify.ts` · `freeSpace.ts` · `clearCard.ts` | new, built from `backupEngine.ts` | The copy session, hashing, verification, clearing |
| `src/core/tagging/queue.ts` · `rename.ts` · `template.ts` · `drafts.ts` · `playback.ts` | new | Undecided list, save and rename, drafts, player choice |
| `src/core/sync/uploadQueue.ts` · `chunker.ts` · `throttle.ts` · `resume.ts` | new | Upload renamed clips with resume and fair share |
| `src/core/backup/index.ts` · `server.ts` · `copy.ts` · `verify.ts` · `verifyWorker.ts` | new (6.3c) | The backup disk at the desk: seen, marked with its code, read back, and the run that copies what is new onto it (section 16) |
| `src/core/observe/copyWatcher.ts` · `deleteWatcher.ts` | rewrite of `copyObserver.ts` | Manual copies, local deletions |
| `src/core/clipRegistry.ts` | new, replaces `snapshotEngine.ts` | Local record of every clip: id, path, hash, states |
| `src/core/apiClient.ts`, `offlineQueue.ts`, `connectivityMonitor.ts`, `auditLogger.ts`, `issueEngine.ts` | keep, extend | Existing, sound code (`policyCache.ts` and `filenameRules.ts` went with what read them, 2.8) |
| `src/core/secureToken.ts` | rewrite | Electron `safeStorage` instead of `keytar` |
| `src/main.ts` | shrink | App lifecycle and window creation only; engines move to `core/*` |
| `src/preload.ts` | extend | New channels (section 11) |
| `src/renderer/OnboardingPage` · `TodayPage` · `TaggingPage` · `SyncPage` · `SettingsPage` · `FloatingTagWindow` | new or rewritten | Screens |

## 3. Onboarding wizard

| Screen | Content | Checks before **Next** |
|---|---|---|
| 1. Welcome | What the agent does, in three lines, and the version | – |
| 2. Server | Address field, default `https://gate1.local` | `GET /api/health` answers. The certificate authority's fingerprint is shown and must be confirmed once ("Trust this server"). The same fingerprint is printed on the NAS welcome page and on a label on the NAS, so the editor can compare |
| 3. Sign in | Email and password | `/auth/login` succeeds and the account is active and approved. Tokens are stored with `safeStorage` |
| 4. Working folder | Default per system, can be changed | The folder is on a **local** disk (not a network share, not the card), has at least 100 GB free, and is on an SSD. Results are shown plainly: "D: · SSD · 412 GB free · encrypted". A hard disk or missing disk encryption is a warning, not a block, and is reported to the server so admins see it |
| 5. This computer | Computer name and "Start Gate 1 at login" (on by default) | `POST /agent/enrol` returns `approved`, or the screen shows "Waiting for approval" and polls |

Defaults: Windows `%USERPROFILE%\Videos\Gate1`, macOS `~/Movies/Gate1`, Linux `~/Videos/Gate1`.

The wizard can be reopened from Settings (change server or folder). Changing the server or signing in as a different user asks for confirmation and never touches existing clips.

**Certificate pinning.** The pin is the SHA-256 of the certificate authority's public key. Every later connection must present a certificate issued by that authority. A mismatch shows a blocking screen ("The server identity changed. Ask your coordinator.") and does not send credentials. Renewing the server certificate does not change the pin.

**Session.** Access token 60 minutes, refresh token 30 days, both stored with `safeStorage`. On Windows and macOS this is always available. On Linux without a keyring the agent keeps the session in memory only and asks for sign-in after each restart.

**What was decided while implementing (2.1).**

- *Which servers ask to be compared.* A server certified by Gate 1's own authority hands out that authority at `/gate1-ca.crt`, and is believed only if that authority issued the certificate the server presented. The screen shows the authority's fingerprint, the SHA-256 of its public key, in groups to be read against the NAS, and the server is trusted only once the person has ticked "I compared it. It matches." A server whose certificate comes from an authority the computer already trusts (the cloud today, which publishes no Gate 1 authority) asks nothing of the kind. The server is read once more as it is trusted, and refused if the authority changed in between; nothing is saved until it has answered through the pin.
- *The sign-in* is the server's `/auth/login`, kept with `safeStorage`. A wrong email or password is said in the agent's own words under the field, and the person is brought back to it; an account waiting for approval, or switched off, is told in the server's own words.
- *The folder* is looked at as the screen opens and said plainly. A folder that is not there can be made from the screen. The server learns the disk's kind and its encryption with the device (`/agent/enrol`), where an administrator can read them; the warning says so, until the screen for devices exists.
- *Waiting for approval.* The screen asks again every ten seconds and goes on by itself. A computer that waits is remembered as `pending`, so that the agent knows it after a restart.
- *Who sees it.* An install that was at work before the server's address became a setting (it has a sign-in, or had registered an agent) never sees the first run. Until a server is chosen, nothing is sent anywhere, not a health check either.
- *Done in 2.9, in part.* A computer that is signed in but was never let in is shown the last screen of the first run again, where the wait is. The server's address is read in Settings and is not changed there. The agent's loops that predated the device flow (heartbeat, config, the meeting in progress) called the routes of the earlier agent after the first run until 2.8 put them on the device's own routes (section 13).

## 4. Drive and card detection

| System | Command | Fields used |
|---|---|---|
| Windows 10/11 | PowerShell `Get-Volume` and `Get-Disk` through CIM (`Get-CimInstance`), one long-lived process streaming volume-change events; polling every 2 s as fallback | `DriveLetter`, `FileSystemLabel`, `UniqueId`, `FileSystem`, `Size`, `SizeRemaining`; `BusType` (USB, SD), `SerialNumber` |
| macOS | `diskutil list -plist external physical`, then `diskutil info -plist <dev>`; polling every 2 s | `MountPoint`, `VolumeName`, `VolumeUUID`, `FilesystemType`, `TotalSize`, `ContainerFreeSpace`, `Ejectable`, `Protocol` |
| Linux | `lsblk -J -b -o NAME,PATH,TYPE,SIZE,FSTYPE,LABEL,UUID,MOUNTPOINT,RM,TRAN,MODEL,SERIAL,ROTA`; `udevadm monitor` when available, polling every 2 s as fallback | `RM`, `TRAN` (`usb`, `mmc`), `UUID`, `FSTYPE`, `MOUNTPOINT`, `ROTA` |

`wmic` is removed: it is absent from current Windows 11 builds.

**Volume id:** `<filesystem UUID or serial>:<capacity in bytes>`. The label (for example `SD-014`) is the human key. A known label with a different volume id is a card that was formatted in a camera: the agent offers **"This is SD-014, formatted again. Relink?"**.

**Is it a camera card?** Removable or on a USB/SD bus, FAT32 or exFAT, and with a camera folder at its root (`DCIM`, `PRIVATE`, `AVCHD`, `MPROOT`, `VIDEO`) *or a clip anywhere on it* (a file of a kind the copy takes: `.mp4`, `.mov`, `.mts`, `.m2ts`, `.mxf`, `.avi`). Until 31 December 2026 the five folder names alone decided, and the venue's cameras, which keep `.MP4`, `.MTS` and `.MXF` in folders of their own naming (`CAM 2`, `MENENGAI_9`), were never cards: the agent said nothing, card after card (Editor 1). Any other disk that can leave the computer is spoken of on Today (*A disk is in… It does not look like a camera card*) with **Copy anyway** and *It is not a card*; nothing is done to it unless the person asks. Drives registered for backup are never treated as cards. The look through a disk reads names only, stops at the first clip, and gives up after 50,000 entries, so a large disk that is not a card does not hold up the window.

**Media files.** Video files with extensions in `ingest.extensions` (default `mp4, mov, mts, m2ts, mxf, avi`). Sidecar files with the same base name (`jpg`, `thm`, `xmp`, `wav`, `nrt`) are copied next to their clip and cleared together with it. Every other file on the card is left alone.

**What was decided while implementing (2.2).**

- *One reader a system, each in two parts:* a pure reading of the system's output, tried on fixtures, and the command that produces it (`core/drives`). The room on a volume is asked of the volume itself (`statfs`) on every system, because lsblk does not say it and a card's room changes while it is copied from.
- *macOS.* `diskutil` answers in a property list; the Mac's own `plutil` turns it into JSON, so no parser for property lists is written. `diskutil list -plist external physical` names every external device and, on each partition, where it is mounted and its UUID; the bus, whether it can be taken out, and the room are asked of each mounted volume (`diskutil info -plist`). A recording corrected two assumptions: the protocol is `BusProtocol` in the property list (the text says `Protocol`), and `VolumesFromDisks` holds names, not dictionaries. Whatever is not inside the computer counts as removable.
- *Windows.* One call to PowerShell answers with JSON: `Win32_LogicalDisk` for the volumes and their serials, `Get-Partition` to find a volume's disk, `Get-Disk` for its bus. A USB disk is fixed to Windows (`DriveType` 3) and still leaves the computer, so the bus is kept beside the flag.
- *Linux.* `lsblk -J -b` once; a volume has the medium it is on under whatever lies between (LUKS, LVM); a card in the computer's own slot is on `mmc`, counted as SD. A share (`cifs`, `nfs`) is not a drive of the computer.
- *The watcher* looks every two seconds on every system and says `drive:added` and `drive:removed`; the same volume turning up at another place is said to have left the one and come to the other. Where a system can tell at once (WMI events, `udevadm monitor`), that is added on top of this in 2.7.
- *The fixtures.* What this Mac wrote for an internal disk, and for a FAT32 volume on a throwaway disk image, is recorded. No card was at hand: a card in a reader, and all of Windows and Linux, are written from the documented shapes and marked `$recorded: false` in `__tests__/fixtures`; 2.7 replaces them with recordings.
- *wmic* is gone from the old card detector as well, which asks the new reader; where PowerShell does not answer, nothing is a card (the old fallback took every letter from E to P that answered, which on a Windows 11 without wmic was every look).

**Cards (2.3).** `core/cards` listens to the watcher. A camera card is a volume that can leave the computer, FAT32 or exFAT, with one of the folders a camera makes at its root, in any case, or a clip anywhere on it (`identity.ts`: `holdsClips`, once as the volume arrives); a drive registered for backup is never one, whatever it holds. Another disk that can leave the computer is told of as that (`unrecognised`, `card:not-card`) and of when it is taken out (`card:not-card-gone`); until 31 December 2026 it was dropped without a word. As one comes, the server is asked (`POST /agent/cards/seen`) and the window is told (`card:seen`) with the answer: known, a label the server knows on another volume (the card was formatted again; `cards:relink` joins them on the person's word), unknown (`cards:register` names it), or not answered at all, which is said as such and never as "unknown". A person can ask about any volume (`cards:seen`), which is the "Copy anyway" above; when nothing comes of it, the disk is still spoken of and *Gate 1 cannot read this disk* is said. As a card goes, the server is told it was taken out, and the window is told when that could not be written down. A volume that is mounted and cannot be read is asked about too, and kept apart (quarantine) with what was seen when the server knows it.

## 5. Copy engine

### 5.1 What bounds the speed

The copy can only be as fast as its slowest part. The plan removes every software limit and tells the editor when the hardware is the limit.

| Part | Typical rate | Software answer |
|---|---|---|
| SD card, sequential read | UHS-I 40–100 MB/s; UHS-II 200–280 MB/s; CFexpress B 1 GB/s and more | Nothing to do; measured and shown |
| Card reader | USB 2.0 stops at about 35 MB/s; USB 3.0 UHS-I about 90–100 MB/s; UHS-II readers 250 MB/s and more | Measured per session and reported to admins, so slow readers can be replaced |
| Local disk write | SSD 500 MB/s and more; hard disk 80–160 MB/s | Working-folder check in the wizard |
| SHA-256 hashing | 1–2 GB/s per core with hardware instructions; 300–500 MB/s without | Self-test at startup; hashing always runs off the main process |

Expected times for a 58 GB card: about **4 minutes** with a UHS-II card and a UHS-II reader, **10–12 minutes** with UHS-I, **about 28 minutes** on a USB 2.0 reader. The popup's estimate uses the rate measured on this computer for this card, so it becomes accurate after the first session.

### 5.2 The recipe

1. **One pass.** Each file is read once from the card in 8 MB blocks. Every block goes to the SHA-256 hash and to the output file. The card is never read a second time.
2. **Preallocated output.** The output file is created at its final size before writing, which avoids fragmentation and keeps the write sequential.
3. **Sequential for large files.** Files above 64 MB are read one at a time so the card sees one sequential stream. Smaller files are read four at a time.
4. **Verify in parallel.** As soon as a file is written it is re-read **from the local disk** and hashed again while the next file is still copying. The card and the local disk are different devices, so this costs no extra waiting. The two hashes must agree.
5. **Work off the main process.** Copying and hashing run in a utility process. The window stays responsive.
6. **One flush per file.** The output is flushed to disk when its verification passes, not after every block.
7. **No network traffic during copy** except small progress calls (one per 2 seconds).

A clip is **verified** when: bytes written equal the size on the card, the source hash equals the re-read hash, and the server has acknowledged `POST /agent/clips/{media}/copied`.

### 5.3 Session flow

```
card inserted → list media files → popup with count, size and estimate
   Copy all → POST /agent/ingest-sessions → server returns media ids
   for each file: copy + hash → re-read + hash → compare → POST …/copied → next
   all files done → POST …/ingest-sessions/{session}/finish
   server confirms every clip → release check → clear prompt → tagging prompt
```

| Event | Behaviour |
|---|---|
| Card pulled out during copy | Session pauses. Files in progress lose only their `.part` file. The same card reinserted resumes with the unfinished files |
| Read error on one file | File is marked `copy_failed` or `unreadable`, the session continues with the others, the card is **not** offered for clearing |
| Not enough local space | Refused before the session starts, with the numbers shown |
| App closed during copy | On restart the open session is found in the clip registry, `.part` files are swept, and the editor is asked to reinsert the card |
| Server unreachable | Copy and verify continue locally. Reports wait in the durable queue. Clearing waits for the server's release check, because the server must confirm too |

**What was decided while implementing (2.4).** `core/ingest` holds it: `listFiles` (what is on a card), `engine` (the copy), `freeSpace`, `sweep`, `reports` (the line), `runner` and `worker` (the thread), `session` (the session).

- *Where copies land.* `<working folder>/<meeting code>/<card label>/<path on the card>`, so a card's tree is kept as the camera wrote it and a second card of the same meeting sits beside it. The code comes with the session's answer from the server, never from a guess.
- *One session at a time.* A second card waits. A session that is begun is kept in `ingest-session.json` until the server has its last word, so that a restart finds it: a copy that was being made waits for its card (the person is asked to put it back in), and goes on by itself when the card is in.
- *Reports in order, apart.* The shared offline queue goes on past an item the server did not take, which would let `finish` overtake a `copied` and close a session with a clip unsaid. Sessions have their own line (`ingest-reports.json`): the first report still waiting is sent and nothing passes it. A report the server will never take (4xx, and 403 too) is dropped, and the session hears it: a `pause` or `resume` refused because the server closed the session ends it here as well.
- *The card going.* The drives module says it within two seconds; the engine often finds out first, with a read that finds no file. Both pause the session the same way, and a failure whose only fault is a file that vanished is not held against the file. What is in hand loses its `.part`; nothing more is begun.
- *Coming back.* The session resumes by itself with the files that remain. Before it reads, each remaining file is sized again: one that is not the size it was when the copy began (shot over while the card was away) is said `copy_failed`, not copied wrong. The disk is asked for room again for what remains; without it, the copy waits and says the numbers.
- *Sidecars.* A sidecar that fails does not fail its clip: the clip's footage is safe and is said copied, the sidecar is kept in the session's record as not brought in, so that clearing (2.5) deletes only what was copied.
- *Brought in before.* A clip the server marks `already_copied` is not read again and counts as verified.
- *The speed of a card.* After a copy of at least 64 MB the measured rate is kept for that card's volume id (`copy-rates.json`), and the next `ingest:plan` estimates from it. The first time there is no estimate, and the window says so rather than guessing.
- *The person's words.* Start (`ingest:start`), wait (`ingest:pause`), go on (`ingest:resume`) and stop (`ingest:cancel`). Stopping cancels the session on the server (`POST …/cancel`, written with this slice); what was verified stays verified.
- *Room.* Asked before the session starts and again before a resume, with a margin of 2 GB for what the computer writes meanwhile.
- *The thread.* The copy runs in a worker thread started from `core/ingest/worker.js`; the session listens for every block, file begun and file done, and stops it with a message.
- *As implemented (2.9).* Today asks "Copy all" for a known card, with what the copy would be, and shows a copy under way: how far in files and in size, how fast, how long is left, and *Pause* and *Stop*. A card taken out is said so, with the way back; a copy that was stopped leaves the card its own panel, since it can start again. The old loops are no longer started (`OLD_CARD_LOOPS` in `main.ts`); their code stays until 2.7 has run on Windows.

## 6. Clearing the card

The card is offered for clearing as soon as its local copies are verified; nothing waits for the NAS.

Checks, all of which must pass:

| # | Check | Where |
|---|---|---|
| 1 | `clear_card.enabled` is true (admin switch) | Agent, from config |
| 2 | `GET …/release-check` returned `all_clear: true` a moment ago | Server |
| 3 | Every eligible clip has a local file whose size equals the verified size | Agent, just before deleting |
| 4 | Each file on the card still has the size and modification time recorded at discovery (same file, not a new recording) | Agent, just before deleting |
| 5 | The card is the same volume id as the one that was copied | Agent |

Then, file by file: delete, record, continue. A file that cannot be deleted (locked by another program) is reported as kept with the reason. The agent never formats the card, never deletes folders, and never deletes files it did not copy. The report `POST /agent/cards/{card}/cleared` lists every file, so the server and the agent agree on exactly what was removed.

After the last file the agent flushes, closes its handles and shows **"You can now remove SD-014."**

**What was decided while implementing (2.5).** `core/ingest/clear.ts` holds it, and `core/ingest/registry.ts` the clip registry of section 12, which it needs.

- *The registry first.* A computer can vouch for a clip only if it remembers holding it. The session writes each clip to the registry as its copy is verified, before the server hears of it, with the sidecars brought in with it. An entry outlives the clearing: the copy stays the editor's.
- *The server's word, then this computer's.* `GET …/release-check` is asked first. It refuses while a copy is under way, and says of every clip on the card whether it may be cleared here or why not (`not_copied`, `copy_failed`, `unreadable`, `verified_on_other_device`). Then, for each eligible clip, the registry must hold it, from the very volume in the computer, with a local copy the size it was verified at. The server alone is not trusted: a card whose copies were verified on another computer is never cleared here.
- *All checks before any file goes.* If one eligible clip fails a check, nothing is deleted: a card is cleared whole or not at all this time. The person is told which clip and why.
- *Asked again just before deleting.* Each file is sized and timed against what was found at discovery, and its copy against its verified size, in the moment before it is deleted. A file that changed on the card is kept with that reason.
- *File by file.* The clip and the sidecars the registry says were copied with it; nothing else. Folders stay, empty or not. A sidecar that cannot be deleted is said as kept beside its clip; the clip itself is gone.
- *Already gone is gone.* A file no longer on the card is reported deleted, not kept, so that the server and the agent agree that the card has one file fewer.
- *The switch.* `policies.clear_card_enabled`, from the device config; off means the agent does not ask at all.
- *The report.* `POST …/cleared` joins the session's ordered line (section 5), so a server that went after giving its word still hears exactly what went.
- *Channels.* `card:release-check` and `card:clear`, with `card:clear-progress` per file and `card:cleared` at the end. "You can now remove SD-014." is the window's to say (2.9), when nothing was kept.
- *As implemented (2.9).* The window asks before it clears, never by one press, says what stands in the way file by file while something does, and says afterwards what went and what was kept.
- *Not yet.* No real card has been cleared: the tests work on folders of their own, and 2.7 is where a card is.

## 7. Tagging workspace

### 7.1 Layout

```
┌──────────────────────────────────────────────────────────────────────┐
│ SD-014 · Clip 3 of 10 · undecided 8        [Back] [Discard] [Save ⌘↵] │
├───────────────────────────────────────┬──────────────────────────────┤
│                                       │ Full name *  [Mary Wanjiku  ] │
│                                       │ Age          [34]             │
│               video                   │ Condition *  [Asthma      ▾]  │
│                                       │ Region *     [Nairobi     ▾]  │
│                                       │ Consent *    ( ) Yes ( ) No   │
│                                       │ Note         [               ]│
│  ▶  00:12:04 / 00:15:31               │                               │
│                                       │ Will be saved as:             │
│                                       │ MARY_WANJIKU_34_ASTHMA_       │
│                                       │ NAIROBI__7F3A91C2.mp4   [sync] │
└───────────────────────────────────────┴──────────────────────────────┘
```

### 7.2 Behaviour

| Action | Result |
|---|---|
| **Save** (Ctrl/Cmd+Enter) | Required fields are validated. The tag is saved with the current revision. The server returns the filename. The agent renames the local file, reports the rename, marks the clip *queued*, and loads the next undecided clip with playback started |
| **Back** (Alt+←) | Opens the previous clip with its latest saved values. Saving again creates a new revision. If the clip is already on the NAS only its name and record change; the bytes are not uploaded again |
| **Next without saving** (Alt+→) | Asks "Leave this clip undecided?" The clip stays undecided and appears on the leader's list |
| **Discard** (Ctrl/Cmd+D) | Needs a reason from a short list plus an optional note. The file stays on the computer, marked discarded, and is never uploaded |
| **Revision conflict** | "This clip was updated by someone else." The editor chooses *Reload* (loads the latest values) or keeps editing and overwrites with a note |
| Drafts | Every keystroke is saved locally as a draft. A crash loses nothing. A draft is not a revision and sends nothing to the server |
| Meeting closed | Saving answers `423`; the form becomes read-only with the message from the server |
| **Kept without a name** | An administrator decided the clip goes to the server as it is (05, section 6). The clip is shown as *kept*: no form, no Save, Enter does nothing, and it is not counted among the clips left. *Set aside* is still the editor's |

The form's fields, required flags and option lists come from the server (`tag_form.*`), so admins can change them without a new release. The interface is English only (decision D-13).

As implemented (6.2b): a clip the server says `untagged` is a status of its own (`ClipStatus`), not `undecided`: it is not in the person's own *n left*, the screen does not open on it, and when it is on screen the form's place says *Kept without a name* with why (the administrator's decision), the file it goes up as (the camera's own name), and no *Save*. The server's word of it is written to the clip registry as the server last said it, so that the screen and the queue know it while the server is away. A save that reaches the server for such a clip is answered `409 clip_untagged`: the list is read again, the screen says so, and nothing is offered to try again.

### 7.3 Playback

The file is probed once with `ffprobe` (already a dependency).

| Case | Player |
|---|---|
| H.264 or VP9 in MP4, MOV, WebM or MKV, with AAC or Opus audio | Built-in `<video>` player: frame-accurate seeking, autoplay, keyboard control |
| Anything else (HEVC, ProRes, MXF, XAVC) | System default player opens the file. A small always-on-top form window stays beside it with the same fields and shortcuts |

A local transcoded preview for the second case is a post-pilot item; it would add CPU load and waiting during the meeting.

### 7.4 Keyboard

Space play/pause · ←/→ seek 5 s · Shift+←/→ previous/next clip · Tab next field · Ctrl/Cmd+Enter save · Ctrl/Cmd+D discard. The shortcuts are printed on the screen.

### 7.5 Where "prevents deletion" applies

The agent never deletes anything itself except the files it cleared from a card after verification. On a personal computer the editor can still delete a file with the file manager, so the control is detection:

- The working folder is watched. When a registered clip disappears, the agent records `deleted_by_user` with the time, sends `POST /agent/clips/{media}/deleted`, and the server raises a critical issue for the group leader and notifies them.
- A clip that was already synced to the NAS is safe; the issue says so. A clip that was not synced is a real loss and is escalated immediately.

As implemented (3.5). The folder is read on every tick (every thirty seconds; `core/observe/observation.ts`), so a deletion is seen within a minute. A registered copy missing from two looks in a row is deleted (one look alone may be the agent renaming the file itself, or a folder a moment unreadable); the registry then keeps `deletedByUserAtIso`, an issue is raised at once (`CLIP_DELETED`: a warning when the clip's bytes are on the server as the queue of what goes up knows, otherwise an error), and `POST …/deleted` is told until the server hears (`deletionTold`). The server raises one issue for the group leader, critical until the clip is stored and medium once it is, saying that nothing is lost (03, section 5). Such a copy goes for nothing from then: the queue of what goes up and the offline list leave it out, and the server's list no longer has it. A copy missing with a file of its size and time found that is registered nowhere was renamed in the folder, not deleted (section 9).

As implemented (3.2). The screen is the one window, grown for it (980×660, and 800×560 at the least; 460×680 otherwise: `core/tagging/window.ts`): the clip on the left and the form on the right; in the header the card, *Clip n of m* and how many are left, and the same words as buttons there and as shortcuts at the bottom. One thing to do: *Save and next*. Enter in a one-line field or Ctrl/Cmd+Enter saves, Ctrl/Cmd+D sets aside, Shift or Alt with the arrows goes to the clips around (never while a field is being typed in), and Space and the plain arrows belong to the player when nothing else has the focus. The cursor waits in the first field of each clip that comes on screen; two short fields share a row, so that the whole form fits a clip's height at the window's size; the name the clip will be given, made by the rules of `template.ts` as the person types, stays in view under the form with the way to clear what was typed. The fields, the required flags and the lists are what the device is told (`tag_form`, 3.1); a list with nothing on it is typed. **Since 31 December 2026** *Condition* and *Region* are typed into, the list offered as suggestions by the window's own list as the person types (an input with a `datalist`, so that any value can be saved and one the list has is a keystroke away), unless the administrator set the field to the list alone, when it is a select again; each field wears the name the administrator gave it (`tag_form.fields`, 02 section 3), the window's own words where none was given. The values are settled before they are checked and sent, as the server keeps them (`settled`, `template.ts`): trimmed, and spelled as the list spells a value that would be named as one of the list's is (`NAIROBI` as `nairobi`); one on no list is left as typed. Until then both fields were selects and an editor with a condition nobody had listed could not save the clip. **And a file already named as the form names a clip is recognised** (the same day; 02 section 3, 03 the device's list and manual copies): the main process reads a name back into the form's values by the template (`readName`, `template.ts`, the same rule and the same cases as the server's `TagForm::readName`), and a clip still to be named whose file on the computer carries such a name — renamed by hand in the folder, or brought into the working folder already named — is shown with those values in its form, under the words *This file was already named. Its details were read from the name: check them, then save.*, until something is typed. The server's word is taken when it gave one; while it is away, the name is read here from the copy's path. A draft typed before, or a save, comes first. A file brought in already named keeps the tag its name carries when nobody has it, so that the save confirms the name and renames nothing. Until then the form opened empty for every clip, and a renaming begun outside the app was lost. What is wrong with a save is marked under each field once the save was tried, never while the person types, and the cursor comes back to the first field. A save that is taken renames the copy on this computer and reports the rename, and the next clip waiting opens with playback started; the words said of the name stay above the next clip until they are dismissed. *Previous* opens the clip before, saved or not, with its latest values (a new save is a new revision); on the first clip it waits. *Next clip* asks *Leave this clip undecided?* when something was typed and not saved, and goes on without asking otherwise; past the last clip waiting, the screen says the sitting is over: every clip named, with the count of what the person named, or the clips left undecided, with the way back to them. *Set aside* asks the reason from the list and a note, and sends nothing until a reason is chosen; a clip set aside is shown with its reason and *Take back*. A clip saved from another computer meanwhile shows their values as the form shows them, and asks for the why before saving the person's own over them (the why is kept with the clip, as the reason of a revision); the person can take their values instead. A meeting closed while saving leaves the form read-only with the server's words. Drafts are kept in `tagging-drafts.json` (section 12): what is typed is written 400 ms after the typing stops, and also when the clip is left and when the screen goes; a draft is not a revision and sends nothing. While the server is away the list is this computer's (the registry), the screen says so, typing is kept, and nothing is sent: there is no queue of saves made offline (a candidate for 3.4). The list is read again every thirty seconds while the screen is shown and whenever the window is shown again, so that what another computer did is known.

Playback. No probe ships with the agent, so the player is chosen by reading the file's own headers (`playback.ts`): the boxes of the MP4 family are walked to the movie header and the tracks' formats are read from it, and a file of another kind is known by its first bytes (MKV, AVI, MXF, a transport stream). A file of the MP4 family (MP4, MOV) holding H.264 or VP8/VP9 with AAC or Opus, or with no sound, plays in the window (Chromium's own player, the bytes served from the copy by ranges through a scheme of the agent's own, `gate1-clip://`, so that seeking works: `serve.ts`); anything else opens in the system's player, a WebM or Matroska file with it, since the reader opens the MP4 family only (the table above names WebM and MKV for the window; a camera card holds neither, and the system's player takes them). The screen says why in the format's own name ("It is filmed in HEVC, which this window cannot play."). A file the window's player refuses is opened in the system's player instead.

The small form beside the player (`FloatingTagWindow`, `core/tagging/floating.ts`). *Open in my video player* opens the file in the system's player and a small window that stays above it (420×680 against the right edge of the screen the window is on, never larger than the screen; above a fullscreen player too). The small form is the tagging screen without its player: it opens on the clip the window was on and opens each clip that comes on screen in the player by itself, so that *Save and next* goes on clip after clip; a clip the window's own player can play is handed back to the window before the form's screen changes, and at the end the form closes by itself. Whoever closes it, what was typed is written as the clip's draft first. The window, told which clip the form was on, reads the list again and opens that clip with what was saved there, else the next one waiting, and says that the small form is beside the player while it is open. The form has the same fields and shortcuts; the clips around it are moved between from its header.

Today says how many clips wait for a name and has *Start tagging*: the one thing to do when no card asks for anything, the second thing when a card asks for its name, its copy or its way back to the camera; while the server is away the count is this computer's and says so. From Today the window grows for tagging and the clips are listed; *Back to Today* shrinks it and writes the draft first.

A file renamed in the folder (3.5). When the person renames a clip's file to a name of another kind, the box under the form says which name the file has and which it should have, with *Give it its name*: the file takes the clip's name again and the server is told. Another file having the name is said, and nothing is forced.

The rename work (3.3). The registry remembers, for each copy named here, whether the server was told where it is now (`reported`). A rename the computer would not do just then (a player having the file open, which on Windows refuses a rename), a telling that did not arrive because the server was away, or a name another file has already, leaves the copy owed; on every tick (every thirty seconds) and at the start the work takes the owed copies in turn: the name is made so if it is not, and the telling is tried again. The server's word stands for the name (`filename_mismatch`, and the copy takes the name the server says); a server that will not hear of the copy (it holds none, the clip is another's, the meeting is closed) is answered as told. What a person has to look at is one issue per clip and trouble, not one every half minute: `RENAME_NAME_TAKEN` (another file has the name; rename or move it and the copy takes its name) and `RENAME_COPY_MISSING` (the copy is gone; nothing is left to tell). On the server, a save of a clip that is stored already queues the rename of its file (03, section 5, as implemented in 3.3).

Found by the tests while building: the first clip was never opened after the list came (the order was read from a render behind), the words said of a save were wiped the instant the next clip opened, and saving the last clip left it on screen instead of the ending. Not done: a local transcoded preview (a post-pilot item, above); the `[sync]` badge of the layout waits for 3.4; the renaming of the server's file for a clip already stored waits for 3.3. Nothing of this has run in the built app on real footage: the screen and the small form were seen in a browser against a stand-in for the main process's work, at the window's two sizes and at the form's, and the work behind them (the list, the drafts, the save and the rename, the player's choice on files made by ffmpeg, the serving of ranges, the form's place on a screen) is proven by the suite. The first look in the built app, and on a real card (2.7), is still to have.

## 8. Sync

Only clips with `tag_status = tagged`, or `untagged` (a clip an administrator kept without a name: 05, section 6), are uploaded. The queue is rebuilt from the local clip registry on every start.

| Aspect | Rule |
|---|---|
| Order | Flagged for Broadcast first, then oldest renamed first |
| Chunk size | `upload.chunk_mb` (16 MB), read from the local file as a stream |
| Parallel uploads per editor | `upload.parallel_per_editor` (2) |
| Bandwidth cap | Token bucket at `upload.per_editor_mb_s` (60 MB/s) per device |
| Server busy (`429`) | Show the queue position, retry after `retry_after` seconds |
| Offset mismatch (`409`) | Ask the server for its offset and continue from there |
| Hash mismatch at completion | Mark failed, show *Retry*, upload again from zero |
| Connection lost | Resume from the last acknowledged offset after reconnect |
| During a copy session | Uploads drop to one at a time at 20 MB/s so that copying has the disk and CPU. On a hard-disk computer uploads pause until the copy ends |
| Server down | Stay queued. Nothing is lost; the badge shows *waiting for server* |

Badge per clip: not queued (dash) · queued with position · uploading with percent · synced (tick) · failed (retry).

As implemented (3.4). The queue (`core/sync/uploadQueue.ts`) is made once the sign-in is back, from what this computer holds: copies saved here (`tag.status` `tagged`) whose rename the server was told of (`reported` is not false) and whose file is still on the computer, the oldest renamed first, two at a time, in 16 MB pieces at 60 MB/s, as the device is told (`policies.upload`; 03 section 6). On every tick it is made again from the server's list of the meeting's clips, whose word stands: a clip the server has is stored; one it no longer queues (set aside, or `not_queued` or `skipped`) goes for nothing; one it queues again goes from here whatever this computer thought. A clip of another meeting is not in that list and still goes up, since the server takes a renamed clip whatever meeting it was copied in. Where each upload stands is kept in `sync-uploads.json` (section 12): the bytes the server has, the upload's id and token, the state, written before anything is said of a change of state, so that after a restart a pass continues from the server's offset and no byte is sent twice. Decided: a clip is never asked for over and over. A pass that moved nothing ends with the clip waiting, and a waiting clip is asked for when the queue is next woken (the tick, the server coming back, a copy starting or ending, the person's word), never twice in one wake; a pass that moved and lost its token goes on at once with a new one. The server's answers as 03 section 6 says: a smaller offset is taken, so many times in one pass; a busy server (`429`, `503`, or a failure of its own) is asked again after `retry_after`, so many times in one pass; `hash_mismatch` is failed with *Retry* from zero; a lost connection, or a sign-in that ran out, has the clip wait with no failure shown; `upload_incomplete` goes on from the server's offset, and is failed as a changed file when the server holds another size; a clip the server does not know (`404`) or will not take (another's, set aside, no longer named) is not going, with that said; a copy no longer on the computer is failed without *Retry*. A copy under way means one at a time at 20 MB/s, and on a hard disk nothing until it ends (`TokenBucket`, `core/sync/throttle.ts`). Stopping the app cuts a wait for the server's word, so that quitting never hangs on a busy server's minute. The screen is in section 10, the channels in section 11. Found on the way, by the tests: a pass that ended in waiting was picked up again by its own ending, a loop that asked the server without end; the throttle kept an asker waiting for ever once the limit was taken off; a wait for the server's word could not be cut, the release being overwritten as the queue was made; and the file of what was kept was written in full on every piece, which at a month of clips would have been a megabyte with a sync to disk several times a second. Not yet: a flag for Broadcast (Phase 5), and nothing of it has run against a server built from this branch.

As implemented (6.2b): the queue takes a clip kept without a name as it takes a named one, on the server's word (`GET /agent/clips` says `status: "untagged"`, `storage_state: "queued"`), and without the list, on the registry's word as the server last said it. It goes by the camera's own name for the file (`name` and `clipTag` are that name, `kept` is true in the view), and the Sync screen says *Kept without a name* over it rather than showing `FILE0001.MP4` as a name. Set aside since, on the server already, or still waiting for a name: nothing goes. A named copy whose telling of its name did not arrive still waits for the rename work, whatever the list says.

## 9. Manual copies and other local changes

| Detected | Action |
|---|---|
| A new video file appears in the working folder outside a copy session | Quick hash, registered through the existing `/media/batch-sync` (repaired in Phase 0), then fully verified and confirmed like any other clip. Not offered for card clearing, because the agent did not copy it from a card |
| A registered clip is renamed in the file manager | The new name is sent and confirmed in the app (`POST …/renamed`). If it does not follow the template, the clip is listed as *needs a proper name* |
| A registered clip is deleted | Section 7.5 |

As implemented (3.5). The observer reads the working folder on every tick against what this computer holds (`core/observe`). A video file of the copy sessions' own kinds (`policies.ingest.extensions`) that is registered nowhere and has had the same size on two looks was put there by a person: it is hashed in full in a thread of its own (`hashWorker.ts`), taken in with `POST /agent/manual-copies` (03, section 4) as a clip of the meeting in progress with no card and no session behind it, and written to the registry with `cardId` null; the list of what waits for a name is read again at once. Decided: the plan's `/media/batch-sync` is the earlier agent's way and makes records the tag form and the upload refuse, so the server has a call of its own; a manual copy is registered once, hashed in full, with no quick hash first, since it is rare and the hash is off the main thread; the same bytes as a clip this computer holds already are not a second clip (the file stays, and one issue says so); nothing is taken in while a copy is under way, so that the copy has the disk; with no meeting open the files wait and are asked for again, hashed once; a file the server will not take is said once. A registered copy gone with a file of its size and time found that is registered nowhere was renamed in the folder: the new name is sent as the person's own (`renamed` with `from_file_manager`, 03, section 5) and kept, and the clip is listed as needing its name when the file's name is not the clip's (section 10); the rename work of 3.3 leaves it alone, since the server was told where the file is. A copy gone with no such file is a deletion (section 7.5). Not done: nothing of it has run in the built app on real footage; the work is proven by the suite (the folder read, the thread, each answer of the server) against a server that answers as 03 says.

## 10. Screens

| Screen | Purpose |
|---|---|
| `OnboardingPage` | The wizard of section 3 |
| `TodayPage` | The home screen: card popup, copy progress, clear prompt, "Start tagging" prompt, counts of the day (loaded, verified, tagged, syncing, synced) |
| `TaggingPage` | Section 7 |
| `SyncPage` | The upload queue with positions, speeds and a *Retry* button per failed clip |
| `IssuesPage` | Existing screen, kept |
| `SettingsPage` | Server, folder, start at login, version, **Copy diagnostics** |
| `FloatingTagWindow` | The form that sits beside the system player |

As implemented (2.9). The window is one frame: the mark, the server's state and the meeting's name, and the way around (Today, Sync, Issues, Settings; Issues says how many wait). What is shown follows what the main process says of this computer: a fresh install sees the first run; one whose sign-in ran out sees why and the form, with no way around; one signed in but never let in sees the last screen of the first run; the rest see Today. Today leads with the one thing due: a card to name, a card to copy (*Copy all*), a copy under way, a card that can go back to the camera (*Clear card*, asked for in a dialog), or a copy that ended with files not copied, which are named and kept in Issues. Every size and time is said as a person reads it (58.3 GB, about 10 minutes), and when nothing is due the screen says so. Sync (3.4) is the queue: a bar of how many named clips are on the server, the counts of what goes up, waits and needs a look, and each clip saying where it stands (its place in the server's queue, its percent and the rate, or that it is on the server) and why it failed, with *Retry*; *Pause* and *Go on* are the person's word; what is on the server is behind a switch; the Sync tab says how many clips need a look, and otherwise how many are still to go. Settings has the server, the folder for copies, start at login and what is known of copying here, each saved as it is changed. Issues is on the kit as well, with a way to mark a report as reviewed, and the main process keeps a clip that could not be copied there. The window has one stylesheet, `kit.css`: the reset and the page's base as the dashboard has them. The stylesheet of the earlier screens was keeping the kit's dialog alive from outside (it is rendered into the page, past every screen) and let the browser's own defaults show in it: a title with the browser's margins, a close button in a grey box, a black focus ring. Every screen was compared property by property before and after the change, across the first run's five screens, Today's twenty states and the other three tabs: nothing moved anywhere but in that dialog. Where a person reads the agent's name (the tray, the window's title, the login item's entry) it is "Gate 1 Agent"; the names that keep an install's data where it is still say v2 (section 13) (`INGEST_FILE_FAILED`). The dialog the main process opens when it stops for a decision is on the kit too. The screens of the earlier agent that the plan has no place for (Sessions, Backup, Advanced, Tools and the sign-in page) are gone from the window; their code in the main process is untouched and reached by nothing. A stand-in for the main process, `renderer/src/dev/previewToday.ts`, opens each state of Today in a browser while the window is built (`?preview&today=copying`), and `previewSync.ts` each state of Sync (`?preview&tab=sync&sync=working`). Not done: the server's address is not changed from Settings, the mascot waits for D-14, and nothing has been seen on a real card (2.7).

## 11. IPC channels

Each new channel is added to the allowlist in `src/preload.ts`:

`onboarding:defaults`, `onboarding:check-server`, `onboarding:trust-server`, `onboarding:sign-in`, `onboarding:choose-folder`, `onboarding:inspect-folder`, `onboarding:create-folder`, `onboarding:enrol`, `onboarding:approval`, `drives:list`, `cards:list`, `cards:seen`, `cards:register`, `cards:relink`, `cards:lost`, `ingest:plan`, `ingest:status`, `ingest:start`, `ingest:pause`, `ingest:resume`, `ingest:cancel`, `card:release-check`, `card:clear`, `tagging:list`, `tagging:get`, `tagging:save`, `tagging:discard`, `tagging:undiscard`, `tagging:open-external`, `sync:status`, `sync:retry`, `sync:pause`, `sync:resume`.
Events from main to renderer: `drive:added`, `drive:removed`, `card:seen`, `card:gone`, `card:named`, `card:relinked`, `card:unreadable`, `ingest:progress`, `ingest:file-verified`, `ingest:file-failed`, `ingest:paused`, `ingest:resumed`, `ingest:finished`, `ingest:cancelled`, `card:cleared`, `sync:progress`, `clip:deleted-by-user`, `config:changed`.

As implemented (2.5): `card:release-check` (`{ mountPoint }`) answers whether the card may be cleared here, with the files or with what blocks it; `card:clear` (`{ mountPoint }`) asks everything again, deletes, and answers what went and what was kept; `card:clear-progress` comes once per file and `card:cleared` at the end. The shapes are `ClearCheck`, `ClearResult` in `core/ingest/clear.ts`.

As implemented (2.9): `ingest:diagnostics` answers what Settings and Sync show (the speeds measured on this computer, the folder for copies, how many clips this computer holds, how many reports wait, the version); `settings:set-working-folder` looks at the folder as the first run did, keeps it only when nothing is the matter with it, tells the server with the device, and answers the folder, whether it was kept and whether the server was told (`core/device/onboarding.ts`); `settings:set-start-at-login` remembers the login item; the sign-out is the existing `auth:logout`; `core:get-status` says `autoStart` and `appVersion` too. After a clear, the card is told of again (`card:seen`) with the state the server gave it, before `card:cleared` comes, so that the window never offers a cleared card again.

As implemented (3.2): `tagging:list` answers the clips on this computer that are still waiting or were named here, newest first, and who knows the list (the server, or this computer while the server is away); `tagging:get` answers one clip with the form as the device was told it, its draft, which player plays it and where the player asks for its bytes; `tagging:draft` and `tagging:drop-draft` keep and drop a draft (channels the list above did not have); `tagging:save` (`{mediaId, values, revision, reason?}`) saves and renames the copy, the `reason` being the why of saving over another computer's values; `tagging:discard`, `tagging:undiscard` and `tagging:open-external` do what they say; `ui:set-workspace` gives the window the size of what it shows. The small form beside the system's player has `floating:open` (the file in the player and the form beside it), `floating:done` (which clip the form was on), the event `floating:show` (the window asked for the form while it was open) and the event `tagging:floating` to the window, saying when the form opens and goes. `core:get-status` says `undecided`, `undecidedKnownBy` and `undecidedKnownAtIso` (Today's count and whose it is) and `platform` (for the shortcuts' key). The shapes are `ClipView` and the answers in `core/tagging/queue.ts`.

As implemented (3.5): `tagging:name-file` (`{mediaId}`) gives a clip's file the clip's name again after the person renamed it in the folder (the file renamed, the server told, the clip answered as it stands after; `NameFileAnswer` in `core/tagging/queue.ts`), and `tagging:list` says of each clip whether its file carries the clip's name (`needsName`). The observer's own calls go to the server (`/agent/manual-copies`, `…/renamed`, `…/deleted`; 03, sections 4 and 5), not through the window.

As implemented (4.4): the event `oversight:me` carries what the server counts for this editor (`GET /agent/oversight/me`, 03, section 7: `counts` as the leader's board counts them, the card in hand, the alerts), read on every tick by `core/oversight/own.ts` and shown on Today as *Yours in this meeting*; the event `notify:note` carries something the server told this person (`GET /notifications`, unread ones newer than the last shown), sent on every tick until the window answers `notify:shown` (`{id}`), which marks it read on the server and keeps its id in the local data (`lastShownNoteId`), so a closed window loses nothing and nothing is shown twice. Today keeps the last three notes as notices until the person dismisses them, and each is said once in passing on any screen.

As implemented (6.1c): the same event carries `closeout`, the meeting's close-out as it stands for this editor (`GET /agent/oversight/me`: the meeting's state, where the person's own sign-off stands, and what is still outstanding, counted as the board counts it). From the moment the close-out starts, Today says so in one line above the person's own numbers (05, section 6): while their sign-off is open, *The meeting is closing — 2 clips still need a name · 1 is still on its way to the server*, with *Name the next clip*, which opens the tagging screen on the first undecided clip as the panel below does; then *Nothing left on your side* when their sign-off is ready, *You are signed off* or *You are exempt* once a leader or an administrator decided; and *The meeting is closed* after, from which a save answers `423`. Nothing is asked of the person that the server has not counted, and nothing is uploaded by it (D-09). Seen in the renderer's preview (`&closeout=open|ready|signed|exempt|closed`) at 460×680; held by `TodayPage.test.tsx`.

As implemented (3.4): `sync:status` answers the queue's view (`SyncQueueView` in `core/sync/uploadQueue.ts`: the person's word, the counts by state, each clip's state, offset, size, percent, the server's word on a failure and its place in the queue, whether the server can be reached and whether a copy is under way), and the event `sync:progress` carries it with every change; `sync:retry` (`{mediaId}`) sends a failed clip again from zero; `sync:pause` and `sync:resume` are the person's word. The heartbeat's `counts` say what goes up and what waits from the queue.

As implemented (6.3c): `backup:status` answers the disk at this desk as the window shows it (`BackupView` in `core/backup/types.ts`: its state, its name, the server's word, what is to go on it, the run under way with its numbers, the last run, a read-back under way), or null when none is; `backup:bind` (`{ code }`) marks a registered disk with a lead's code and answers the server's word on a refusal; `backup:start` and `backup:stop` are the person's word on the run. The event `backup:changed` carries the view with every change.

As implemented (2.4): `ingest:plan` answers what copying the card would be (clips, bytes, unreadable, folders skipped, and an estimate once the card's speed is known) without asking the server; `ingest:status` answers the session under way or the last one, which is how the window after a restart learns that a copy waits for its card. Every `ingest:*` event carries the session's view (`IngestView` in `core/ingest/session.ts`); `ingest:file-verified` and `ingest:file-failed` carry the clip.

## 12. Local data

| Data | Where | Notes |
|---|---|---|
| Server address, certificate pin, working folder, login item | `electron-store` config | Plain settings |
| Tokens | `safeStorage` | Encrypted by the operating system |
| Clip registry | `clips.json` in the user data folder, written atomically (`core/ingest/registry.ts`) | About 200 bytes per clip. Revisit only above 5,000 clips per device. Written by the session as a clip is verified; a clip stays in it after it is cleared from its card (2.5) |
| Drafts | Same mechanism | Cleared per clip after save |
| What was done with a copy here (3.2, 3.3) | `tag` on the clip's row in `clips.json` | `status`, `revision`, the name the server gave (`displayFilename`), the values of the last save, and `reported`: whether the server was told where the copy is now. False leaves the copy owed to the rename work (`settle` in `core/tagging/queue.ts`), which runs on every tick |
| What became of a copy (3.5) | the clip's row in `clips.json` (`core/observe/observation.ts`) | `deletedByUserAtIso` once the copy was deleted on this computer, and `deletionTold` once the server heard; such a copy goes for nothing from then. A copy the person put in the folder is a row like any other with `cardId` and `cardLabel` null and an empty `volumeId`, so it is never offered for card clearing. |
| Drafts of the tagging screen (3.2) | `tagging-drafts.json` in the user data folder, written atomically (`core/tagging/drafts.ts`) | One per clip, by media id; dropped after a save and when the person clears the typing; kept through a restart and read when the clip comes on screen |
| Where each upload stands (3.4) | `sync-uploads.json` in the user data folder, written atomically (`core/sync/resume.ts`) | One per named clip by media id: the state, the bytes the server has, the upload's id and token, the server's word on a failure, the place in the server's queue. A change of state is written at once; where the bytes stand is written with the next one, the server's offset at the first ask being what sends no byte twice. An upload under way when the app stopped stands queued at a start. A clip on the server, or not going, is kept thirty days and then dropped at a start; the server's list makes the record again while the meeting is open. |
| Durable report queue | `offlineQueue.ts` | Replayed in order on reconnect |
| Open copy session | `ingest-session.json` in the user data folder, written atomically | One at a time; kept until the server has the session's last word |
| A session's reports, in order | `ingest-reports.json`, same folder | The first waiting is sent and nothing passes it (2.4) |
| A backup run's reports, in order | `backup-reports.json`, same folder | Each copy with its hash, then the run's end (section 16); the same line as a session's |
| Measured speed of a card | `copy-rates.json`, same folder | By volume id; from a copy of 64 MB or more |
| Local audit log | `auditLogger.ts` | Kept |

## 13. Packaging and platform work

| Item | Windows | macOS | Linux |
|---|---|---|---|
| Installer | NSIS (x64) | DMG and ZIP (Apple Silicon and Intel) | AppImage and `.deb` |
| Unsigned behaviour | SmartScreen warning ("More info → Run anyway") | Gatekeeper blocks; the documented step is right-click → Open, or `xattr -d com.apple.quarantine` | None |
| Start at login | `app.setLoginItemSettings` | `app.setLoginItemSettings` | `~/.config/autostart/gate1-agent.desktop` |
| Card reader note | USB 2.0 front-panel readers are the usual cause of slow copies; detected from the measured rate | Built-in SD slots are UHS-I on most machines | Built-in SD slots depend on the model |

Installers are published on the NAS welcome page (`https://gate1.local/installers/`, reached from the welcome page's **Get the app for your computer**), so no internet is needed to install. Code-signing certificates are an owner decision (section 6 of the index); without them the two documented steps above are part of onboarding.

Electron version: stay on the current major during the upgrade; bump after the pilot.

**As implemented (2.6).**

- *Installers.* Built by CI on every push, one job a system (`windows-latest`, `macos-latest`, `ubuntu-latest`), each where it runs (nothing in the agent is native since 2.8, so this is only where each installer can be made); kept fourteen days as artefacts of the run. By hand: `npm run dist:win`, `dist:mac`, `dist:linux` (each system is built on itself). Windows is the NSIS installer as before; macOS a DMG and a ZIP for Apple Silicon and for Intel; Linux an AppImage for 64-bit. A `.deb` is left out until there is a maintainer's address to put in it, which is an owner decision.
- *Names.* `Gate 1 Agent-Setup-<version>-x64.exe`, `Gate 1 Agent-<version>-<arm64|x64>.dmg` and `.zip`, `Gate 1 Agent-<version>-x86_64.AppImage`, so that a person and the installers page can tell them apart.
- *Unsigned.* No certificate is bought (owner decision 6): `CSC_IDENTITY_AUTO_DISCOVERY=false` on the build machines, and nothing is signed. The copy thread (`core/ingest/worker.js`) was checked to start from inside the packaged app.
- *On the server.* The welcome page's link to the installers leads to `/installers/`, a page in the bundle (`deploy/nas/www/installers/index.html`) published by `install.sh` with the welcome page. It reads `installers/manifest.json` (version, files with system, arch, size, hash) beside the installers and shows the steps of the table above for each system; without the list it says that nothing is on the server yet. The folder is `GATE1_WWW_PATH/installers`, made by `install.sh`. The installers are put there by a release (2.8, below) or by hand (the NAS README says how).
- *Start at login.* Already on the three systems (2.1): the system's setting on Windows and macOS, a file in `~/.config/autostart` on Linux.
- *Icon.* One drawing (`build/icon.svg`) gives the Windows icon and, as `build/icon.png` of 1024 px, the macOS and Linux ones.

**As implemented (2.8).**

- *A release is a run of CI that passed.* `.github/workflows/agent-release.yml` is started by hand with the number of a CI run. It refuses a run that is not CI's or did not pass, checks out the commit the installers were built from (the scripts of the bundle are taken from there), and takes that run's three artefacts (`agent-installers-*`). It publishes nothing on GitHub and writes to no server: it keeps one bundle, `gate1-agent-installers-<version>.tar.gz`, for ninety days, with its list in the run's summary.
- *The list.* `desktop-agent/scripts/release-manifest.mjs` writes `manifest.json` from the files of a folder, in the page's shape (`version`, `builtAtIso`, `files` with `file`, `system`, `arch`, `size`, `sha256`): every installer must be named as the packaging names it and all of one version, the three systems are required of a release, and anything else in the folder is refused rather than guessed at. `--check` verifies a folder against its list (size, hash, a file missing or not listed). `--built-at` writes the time of the run that built them. Thirty-nine tests.
- *The bundle.* `deploy/nas/bundle-installers.sh <folder>` writes the list, gathers `installers/` (the installers and the list), `publish-installers.sh`, the server's `README.md`, `SOURCE.txt` (which run and commit they came from) and a `SHA256SUMS` of all of it, and checks the copies. It serves as well for installers built by hand on the three systems and put in one folder.
- *On the server.* `sudo ./publish-installers.sh <unpacked folder>`, which ships with the server's bundle and with every upgrade. It checks every file against `SHA256SUMS`, copies what the list names under `installers/` into a corner of the installers' folder, checks the copies again, then moves each into place by its name, the list last, which is what the page goes by; what is no longer listed is removed, with a note for each. The folder itself is never replaced: on a folder shared with a virtual machine a directory was seen to answer as present right after being renamed away, and the swapped folder ended up nested. A check that cannot run to its end is a refusal, not a pass. The folder is root's, `755`; the files `644`.
- *Proven in CI on every push*, in the job that installs the stack: stand-ins for the installers of two versions are bundled; a copy with one byte more in one installer is refused and the server is left as it was, with nothing left behind; the good one is published and each file is fetched through the reverse proxy with the hash and the size its list names, the page among it; the next version takes the first one's place; the installer, run again, keeps them.
- *The device's routes (2.8, continued).* After the first run the agent called the routes of the earlier agent for everything it needed to know: its settings came from `/agent/config`, the meeting's name from `/events/active`, the deletion policy of a meeting from `/events/{id}` (cached encrypted, for the attention dialog that is gone), and it said it was there on `/agent/heartbeat`. The old config route's answer has no `policies` in it, so the copy always ran on its built-in list of what is a clip and the clearing was never switched on. Now `core/config/deviceConfig.ts` asks `GET /agent/device/config` (kept in the settings from one run to the next; the copy's and the clearing's settings are read from it) and `core/device/heartbeat.ts` sends `POST /agent/device/heartbeat` every thirty seconds: the disk's kind, its room and its encryption (found when the folder was chosen, kept with it), the app's and the system's versions, the latency, and whether a copy is under way. The answer's `config_version`, when it differs from the answer kept, asks for the settings again; a change is heard of within half a minute. One round at a time (the sign-in is kept fresh in it, the mascot and the log follow the connection); a device says it is there only when signed in, let in and online. On the server, a report that says less than the one before keeps what was kept (what is not said is no longer written over with null). The call that says whether the person is at work (`/users/heartbeat`) stays until the dashboard's list of who is online is rebuilt (Phase 5). Gone with the old loops: `policyCache.ts`, the settings keys `agentConfig`, `activeEvent*`, `eventPolicyCipher` and the backup and watched-folder settings of the earlier agent (removed from an install's settings at start), and the client's calls to nine routes nothing asks any more. Twenty-one tests.
- *What is not done.* The workflow has not been started yet: GitHub lists a workflow under Actions, and lets it be started, only once its file is on the default branch, and this branch is not merged. Until then the bundle is made by hand from a run's artefacts with `bundle-installers.sh`, which is the same bundle (the NAS README says how). No real installer has been put on a server: that is the owner's hand (the cutover rehearsal, 1.7). The installers are unsigned (owner decision 6).

## 14. What is removed from the agent

| Removed | Replaced by |
|---|---|
| Tunnel client, `ws` dependency, poll loop in `main.ts`, `AgentStreamController` client | Direct HTTPS calls and background sync |
| Deletion handler in `main.ts` (server-pushed file deletion) | Nothing of it. The agent removes a local copy only by the server's cleanup plan after a meeting closes, into its own trash first (section 17, 6.4) |
| `wmic` detector | PowerShell CIM |
| `keytar` | `safeStorage` |
| Hard-coded default server address and the code that resets to it | The wizard and Settings |
| Windows-only guards | Three-system drive module |

**As implemented (2.8)**, one commit each, tests with each:

- *Tunnel client, `ws`, poll loop in `main.ts`, `AgentStreamController` client.* Out of the agent, with the stream tunnel of the main process. The server's stream service and its two controllers stay until the cutover (1.7), as today's playback in the dashboard depends on them.
- *Deletion handler in `main.ts`.* Out, with the old loops it belonged to. The old SD-card, backup, media and copy-observer engines went with them, the channels nothing in the window called, and the attention dialog with its mechanism (it had no handler in the main process and never worked). The loops that were left on the old routes (heartbeat, config, the meeting and its deletion policy) went onto the device's routes in the same slice (section 13).
- *`wmic` detector.* Gone with the old loops; `core/drives` asks PowerShell's CIM (2.2).
- *Enrolment (31 December 2026, a real computer showed it).* The fifth screen's call sent the description in the agent's own names (`deviceId`, `osVersion`, `workingRoot`…) where the server validates `device_id` and its kind (`DeviceController::enrol`), so the one field it requires never arrived and no computer could join any server: the window said *The device id field is required*, after the certificate was trusted and right. The rehearsal on the server wrote the names by hand and never saw it, and no unit test did, for their fake server looked at no name. The agent sends the server's names now (`core/device/enrolment.ts`, `enrolmentBody`); the tests' fake server refuses a missing `device_id` or a name it does not know, as the real one does, and one test proves the old body is refused. Every other call of the agent was set against the server's validation rules the same day: they agree.
- *Presence (31 December 2026).* The agent still said on `POST /users/heartbeat` that the person was there, with what they were doing read from the earlier agent's states, which the window no longer goes through: a person copying a card was said to be idle. The call stayed, and stays, because the dashboard's lists of who is online (Groups, Shifts, the day's productivity) are judged by the server from it within five minutes. Now `core/presence.ts` says what is under way: the card being copied and what is happening to it, then that clips are going up, then how many wait for a name, else *At the desk*; and when the app quits or the person signs out, `POST /users/offline` is said first, within a second and a half whatever the server does, so that no list shows them on for five minutes more. Held by `presence.test.ts` (5).
- *`keytar`.* Gone: the sign-in is in `safeStorage` only. An install coming from the earlier agent asks for the sign-in once more.
- *Hard-coded default server address and the code that resets to it.* Gone: there is no address to fall back to, and a request made before a server is chosen is refused with a word to the person.
- *Windows-only guards.* Gone: the core is wired on every system. It had sat inside a block that ran on Windows only, so that on macOS and Linux none of the new agent's work started; fixed.
- *The earlier agent.* Its folder is removed from the repository (it ran with Node integration on and context isolation off). The agent's folder is `desktop-agent/`; it was `desktop-agent-v2/`. The names inside the agent (`gate1-agent-v2`, the store's and the package's) are kept as they are, so that an install keeps its settings.

## 15. Acceptance criteria for the agent

| # | Criterion |
|---|---|
| A-1 | On a fresh Windows, macOS and Linux machine the wizard reaches "Insert an SD card" without a support call |
| A-2 | A 64 GB card is copied and verified at the measured maximum of the card and reader, with the window responsive throughout |
| A-3 | Pulling the card mid-copy and reinserting it resumes without duplicating or losing files |
| A-4 | The clear prompt appears only when all five checks pass; a card with one failed file is never offered |
| A-5 | After clearing, the card still opens in the camera with its folder structure intact |
| A-6 | Save renames the file, advances to the next clip and starts playback; Back returns and creates a second revision |
| A-7 | Only tagged clips reach the NAS. A discarded clip and an undecided clip never upload |
| A-8 | An upload interrupted at any point resumes from the server's offset and passes the server's hash check |
| A-9 | With the server off, copy, verify and tag continue locally and nothing is lost on reconnect |
| A-10 | Deleting a registered clip in the file manager raises a critical issue within one minute |
| A-11 | A registered disk plugged in at a desk takes what is new of that editor's clips, each file held against the server's hash; a file that hashes otherwise is never left on the disk; pulled out mid-run, what was written is reported and nothing is half-written; with the server away, the reports wait and are sent in order when it is back |

## 16. The backup disk at the desk

As built (6.3c). The second copy of every renamed clip, and of every clip kept without a name, is made here: on a disk the backup team registered, plugged into the editor's computer, a little at a time, for what is new only (07, 6.3; 03, the backup disks; 02, sections 1.8 to 1.10). The first copy is the NAS sync the moment a clip is named (section 8); this one is so that no clip is lost if the editor's computer and the NAS are lost together. The server is the one record: it says which disk this is, what is to go on it and what each file must hash to. The computer copies, reads back and reports, and the server counts.

`core/backup` (`index.ts` the disk at the desk, `server.ts` the calls and the marker file, `copy.ts` one file, `verify.ts` and `verifyWorker.ts` the read-back):

- **Seen.** A volume that can leave the computer comes (`DriveWatcher`, section 4). `Gate 1/disk.json` at its root is the marker (`{ gate1: 1, token, label }`), written when the disk is marked and read first; the computer's facts go with it (`hardware_id` is the volume id of section 4, `fs_uuid` its key). `POST /agent/backup/disk/seen` says which disk it is. A volume nobody registered is forgotten at once and nothing is shown. A disk with `Gate 1` at its root is never taken for a card (`Cards`).
- **The code.** A registered disk that was never marked asks for the code: Sync's card takes six characters, as capital letters and digits, and `POST /agent/backup/disk/bind` marks the disk; the marker is then written and the disk is this editor's first one, so the run starts at once. A wrong code is said in the server's own reason under the field; the server away is said so, and the code can be given again.
- **The run.** A disk in service starts by itself when it is the one the team brings to this editor's desk (`current_for_me`) or the editor has none (`has_current` false); another in-service disk waits on the card for the person's *Start*, since a run on it makes it the disk to bring next. The plan (`seen.plan`, or `GET …/plan` when the person starts later) names each clip's file on the disk: `Gate 1/<meeting>/<editor>/[Kept without a name/]<the master's name>`. Each clip is looked up in the clip registry by media id: one not on this computer (cleared, deleted, another computer's) is skipped. A file already there and right (a run that ended before the server heard of it) is read and reported, not written again.
- **One file.** The ingest engine's `bringIn` in its own thread: copied and hashed as it goes, read back from the disk and hashed again, flushed, and given its name only once the two agree. The hash is then held against the server's (`sha256` of the plan); otherwise the file is taken off the disk and made once more, and still otherwise it is not left there and *what was written* is reported, so the server keeps it on record and never counts it. Without room for the file and a 2 GB margin, the run ends `disk_full`.
- **Reports.** Each copy is `POST /agent/backup/replicas` with its hash and path, and the run's end follows: all through a `ReportLine` of their own (`backup-reports.json`), in order, waiting on this computer while the server is away and sent when it is back. The numbers as the computer counts them go with each file (`progress`), best effort.
- **While a card is copied** the run waits, as the upload does, and goes on when the copy has ended.
- **Pulled out.** The run ends `disk_removed`; what was written and reported counts. *Stop* ends it `stopped`.
- **A removal's copy (6.5).** The plan's `erase` names the copies on this disk of clips a removal request removed: each is erased where the server was told its file is, before anything is copied and whoever's desk this is, and said (`POST /agent/backup/disk/{drive}/erased`: erased, missing or failed). A path that would lead out of the disk's folder is never followed.
- **The read-back.** A disk due (`verify_every_days`) or found again (`needs_check`) is read first: `GET …/checklist` names every copy the server believes is on it; each is hashed in a thread (`verifyWorker.ts`) and said `ok`, `missing`, `mismatch` or `unreadable` by `POST …/checked`. A disk found again is asked about once more after it, and is in service only then.

**The window.** Sync's card, first on the page (`BackupDiskCard`), and one line on Today when the person has something to do or to know:

| The disk | Sync says | Today says |
|---|---|---|
| Registered, never marked | *Mark this backup disk*: the code | *A new backup disk is plugged in. Mark it on Sync*, with *Go to Sync* |
| In service, the usual one, nothing new | *ARCHIVE-2 is plugged in. Nothing is new to go on it.* | nothing |
| Copying | *Copying to ARCHIVE-2 · 12 of 48 clips*, the bytes so far, *Stop* | nothing |
| Reading back | *Reading ARCHIVE-2 back · 1,204 of 5,311 files*, and how many did not read right | nothing |
| Done | *Done. 12 clips are now on ARCHIVE-2, and everything new is on it. You can unplug it.* | nothing |
| Some did not copy | *1 clip did not copy. The backup team will see it; nothing to do here.* | the same |
| Full | *ARCHIVE-2 is full. Tell the backup team; they will bring another disk.* | the same |
| Not the usual one | *Start a backup on ARCHIVE-4?* and what would go on it, *Start* | *ARCHIVE-4 is plugged in, but it is not the disk the backup team brings to your desk.* |
| Lost, retired | the server's word | the server's word |
| The server away | *A backup disk is plugged in. The server has not said which it is…* | nothing |

The window never counts a copy: every number is the run's own as the computer made it, and the server's word is what the team's dashboard shows (08).

Seen in the renderer's preview at 460×680 (`?preview&today=caughtup&tab=sync&sync=empty&backup=code|copying|reading|done|failed|full|ask|lost|offline`); not yet in the built app against a server built from this branch, nor with a real disk.

## 17. Cleaning this computer after a meeting closes

**As implemented (6.4).** `core/cleanup`. The server decides what this computer may clean and when (03, *Local cleanup*); the computer does it file by file and says what became of each copy. Nothing waits in a queue of its own: the plan is asked for again, and a copy the computer already moved is said again with where it went, so a word that did not arrive is made up for by the next plan.

- *When it asks.* Every heartbeat's answer says whether the cleanup could touch this computer (`cleanup_due`, since it holds a copy of a closed meeting). When it is true the plan is asked for on the tick; after a plan with nothing to do, not again for ten minutes unless the flag changes or the server comes back.
- *To the trash.* A copy the plan names is moved, with what travels with it (the sidecars), to `<working folder>/Gate 1 Trash/<meeting code>/<clip tag> <file name>`: the same volume, so the move is instant; the clip's tag before the name, so two clips with one file name never meet. The registry keeps `trashedAtIso`, `trashPath` and `trashSidecars`; a copy in the trash is not on the computer, so the tagging list, the upload queue, the backup run and the observer all leave it out, and the trash folder is never looked into, so nothing in it is taken for a copy put in the folder or for one deleted. Today's *On this computer* does not count it.
- *Purged.* When the plan names a copy in the trash, it is removed for good with its sidecars, and the meeting's folder goes with the last of them; the registry keeps `purgedAtIso`.
- *A removal asked for it (6.5).* A copy whose clip a removal request removed goes whatever the policy says, in a meeting in progress as in a held one: the plan names it with `why: removed, purge_at_once: true`, and it is trashed and purged in the same run, said in order. Meanwhile the upload of that clip is refused `clip_removed` and skipped like a discarded clip's, so nothing of it goes to the server again.
- *Put back.* When the plan says so, or when the server's word on a report is `put_back` (the disk was lost in between, or the policy changed), the copy is moved back to where it was, with its sidecars, and the registry has it on the computer again.
- *What goes wrong.* A copy not on the computer is said `missing`; one the registry does not know, `failed`; a step that throws is said `failed` with what went wrong, and the rest go on. Nothing is retried by the computer: the next plan asks again.
- *Waits for a card.* A copy is moved only while no card is being copied, as the upload waits.
- *What the person sees.* Today says one line, only when there is something to say: what went wrong first, then what is in the trash with the day it is purged, then what was removed, then what is to come (`renderer/src/today/cleanupNotice.ts`).

Held by `core/cleanup/__tests__/cleanup.test.ts` (16) and `cleanupNotice.test.ts` (6).
