# 08 · Design system and experience

**Status:** plan. **Owner of the decisions:** the product owner (section 12).
**Applies to:** the dashboard (`web-dashboard`), the desktop agent and its
window, and every screen built from Phase 1 on.

## 1. What this is for

The system is used on the hardest day of the week: cards come out of cameras,
people are unwell in the footage, a card has to go back within minutes, and
leaders must know at any moment what is done and what is not. The interface
has one job in that day: **let each person see where things stand, do the one
thing that is theirs to do next, and see it land.**

Three words describe the result we are building for:

| Word | What it means on a screen |
|---|---|
| **Easy** | The next action is the most prominent thing on the screen. Nothing has to be looked for, remembered or worked out. |
| **Friendly** | The system speaks like a calm colleague. It says what happened and what to do, never blames, and never leaves a person guessing. |
| **Mature** | Numbers are exact and say when they were true. Destructive things are hard to do by accident. The look is steady under pressure: quiet surfaces, colour only where it means something. |

**Engagement follows from that.** People stay with a service that shows them
their own progress, gives them a clean ending to each piece of work, and never
makes them feel watched or ranked. Section 7 turns this into mechanics.

## 2. Principles

Each principle is a rule that can be checked on a screen.

1. **One primary action.** Every screen has at most one filled button. It is
   the next thing the person should do. Everything else is secondary or a link.
2. **State first, detail on demand.** The top of every screen answers "where
   are we?" in one line of counts with the time they were true. Detail follows.
3. **Say what to do, not what went wrong.** "Card not readable. Try another
   USB port, or call your group leader." Never "Error E-1402".
4. **Nothing disappears silently.** Every action ends in visible confirmation
   in the place the person is looking. Every failure stays on screen until it
   is fixed or dismissed.
5. **Safe by default.** Removing, overwriting or clearing needs a second step
   that names exactly what will happen. A default is always chosen; a person
   can accept it without reading.
6. **Colour means one thing.** Green means finished and safe, amber means
   waiting on a person, red means something is wrong now, blue means "this is
   yours to do". Colour never carries meaning on its own; an icon or a word
   goes with it.
7. **Numbers are honest.** Counts say when they were taken ("updated 4 s
   ago"). A number that may be stale is shown as such, not hidden.
8. **Respect the work and the people in it.** Footage is of patients. Screens
   show the least identifying detail needed for the task and never expose
   names where a count will do.
9. **Fast is part of friendly.** A screen shows its shape within a second; data
   fills in. A press reacts within 100 ms.

## 3. People and their day

| Role | What they come to do | The screen they live in | How they know they are done |
|---|---|---|---|
| **Editor** | Cards in, copied, verified, back to the camera; then name the clips | Agent · **Today** | "Undecided 0 · All synced" and the day summary |
| **Group leader** | Their group's cards and editors moving; step in where stuck | Dashboard · **Group board** | No row on the board is red or amber |
| **Team lead (coordinator)** | The whole meeting: which group is behind, what to do now | Dashboard · **Exceptions**, then **Meeting headline** | Exceptions list is empty; close-out signed |
| **QA lead, QA** | Review flagged and sampled clips, raise and resolve issues | Dashboard · **Review queue** | Queue at zero; issues resolved or handed on |
| **Backup lead, backup** | A disk registered, the right disk at each desk, every renamed clip on one | Dashboard · **Backup** | Every editor complete; *To do now* is empty |
| **Admin** | Accounts, devices, system health, audit | Dashboard · **Administration** and **System** | No system exceptions; audit verifies |
| **Sign-in** | Everybody | Both | — |

Rules that follow from the table:

- **A person's home screen is the one they live in.** After sign-in, an editor
  does not land on an operations dashboard; a QA reviewer does not land on
  storage. The navigation shows the groups that role uses, in the order of the
  table, and nothing else.
- **Nobody sees a number about another person that they cannot act on.**
  Leaders see their scope; admins see the system.
- **The editor's experience is the agent.** The dashboard for editors is one
  page: their own counts and their issues.

## 4. Foundations (tokens)

One file of tokens is shared by the dashboard and the agent window, so both
look and feel like one product. Dashboard: Tailwind theme read from the tokens.
Agent: CSS variables from the same values. Letters: read from the same file when
each is written (since 31 December 2026), so that a letter a person receives
looks like the screen it leads to; where the file cannot be read, a letter goes out
uncoloured rather than not at all, and the log says so.

### 4.1 Colour

| Token | Value | Used for |
|---|---|---|
| `ink` | `#16202E` | Text |
| `ink.secondary` | `#4B5A6B` | Explanatory text, labels |
| `ink.muted` | `#6B7A8C` | Placeholders, timestamps; never for text a person must read to act |
| `canvas` | `#F4F6F9` | Page background |
| `surface` | `#FFFFFF` | Cards, panels, dialogs |
| `border` | `#DDE3EA` | Lines, input borders |
| `primary` | `#2456D6` | The one primary action, links, "yours to do" |
| `primary.hover` | `#1D46B3` | |
| `primary.soft` | `#E8EEFC` | Selected rows, info banners |
| `success` | `#177A4B` on `#E3F4EB` | Finished, verified, safe |
| `warning` | `#8A5200` on `#FFF1DB` | Waiting on a person, nearly full, nearly due |
| `danger` | `#B42318` on `#FDECEA` | Wrong now; destructive actions |
| `highlight` | `#F4B942` | Milestones only (section 7), never for status |

Contrast: every pair above is checked by an automated contrast test in CI
(`ink`, `ink.secondary` and all four status colours on their backgrounds must
reach WCAG 2.1 AA, 4.5 : 1). `ink.muted` is allowed only for text that is not
needed to act.

Dark mode is not part of this plan (decision D-17).

### 4.2 Type

System fonts only: the venue's network has no internet, so nothing is
downloaded. `-apple-system`, `Segoe UI`, `Roboto`, `Helvetica Neue`, `Arial`.

| Style | Size / line | Weight | Used for |
|---|---|---|---|
| Display | 32 / 40 | 600 | The headline count of a screen |
| Title | 20 / 28 | 600 | Screen and dialog titles |
| Body | 14 / 20 | 400 | Everything |
| Label | 13 / 16 | 600 | Field labels, table headers, buttons |
| Caption | 12 / 16 | 400 | Timestamps, help text |

Numbers that people compare use tabular figures so that they do not jump as
they change. Large counts are grouped by thousands with a no-break space: `12 480`.
(A thin space was the first choice; measured in the 32 px display font it added
1.4 px to 71 px, as did a narrow no-break space, so neither showed at all. A
no-break space adds 9 px in every font, and keeps the number on one line.)

A moment older than a day is written the same way on every machine, in the
viewer's own time: `20 Dec 2026, 12:30`. The day comes first and the month is a
word, so `03/04` can never be read two ways.

### 4.3 Space, shape, depth, motion

| Token | Value |
|---|---|
| Space scale | 4, 8, 12, 16, 24, 32, 48 px |
| Page margin | 24 px (dashboard), 16 px (agent window) |
| Control height | 36 px (dashboard), 40 px (agent; used with a mouse in a hurry) |
| Radius | 8 px controls, 12 px cards and dialogs, 999 px pills |
| Border | 1 px `border` |
| Shadow | one level: `0 1px 3px rgba(22, 32, 46, 0.12)` on dialogs and popovers only |
| Motion | 150 ms for presses and toggles, 250 ms for panels; none when the system asks for reduced motion |

### 4.4 Icons

One family (Lucide, already in the dashboard), 16 px in text, 20 px in
navigation. An icon never appears without a label except in a toolbar, and
then it has a tooltip and an accessible name.

## 5. Components

Both surfaces are built from this kit and nothing else. Each component lives
once per surface (`web-dashboard/src/ui`, `desktop-agent/renderer/src/ui`),
has the same name and the same states, and has a rendering test.

| Component | Rules |
|---|---|
| **Button** | Primary (filled, one per screen), secondary (outlined), quiet (text). Danger is red and never placed next to the primary action. A busy button keeps its width and says what is happening: "Saving…". |
| **Field** | Label above, help below, error in place in `danger`. Validation runs when the person leaves the field, not while typing. |
| **Select** | For up to 12 options; above that, a searchable list. |
| **StatusPill** | Green / amber / red / blue with an icon and a word. Never colour alone. |
| **Count** | A number with a label and a timestamp: `Undecided 1 742 · 4 s ago`. Animates from the previous value, once. |
| **Progress** | For one thing with a known size: a card, a disk, an upload. Shows the number, not only the bar. A reader is told the number's words whether or not the eye is shown them, so that a size in bytes is never read as a number; the bar is primary, green when a thing is finished, amber when it is nearly full, red when it is too close, and grey when there is nothing to say about it (until 31 December 2026 the last three were asked for by the Storage forecast and the Backup page and every bar drew primary, and a reader heard the bytes). |
| **Banner** | For something the person must know before continuing. Sticky versions persist until dismissed. |
| **Toast** | For confirmation of something just done. Bottom right on the dashboard, bottom centre in the agent. 4 s, no stacking of the same message. |
| **EmptyState** | Says what this place is for and shows the action that fills it: "No cards yet. Insert a card to begin." |
| **Table / List** | 50 rows a page; sticky header; a row's primary action appears at the end; the row is not clickable as a whole. |
| **Board** | Cards in a grid, one per group or per editor: name, the counts that matter, one progress bar, the most urgent status. Sorted by "needs help" first, alphabetical within the same status. |
| **Dialog** | For a decision that must be made now. Title says the decision; body says what happens; buttons name the outcome ("Clear card", "Keep clips"). An action can wait until it may be chosen (`disabled`), as *Set aside* does until a reason is picked (3.2). |
| **Stepper** | For the agent's first run and close-out. Shows the five steps, the current one, and what has been checked. |
| **Skeleton** | The shape of the content while it loads. Never a spinner on a whole page. |
| **Timestamp** | Relative while fresh ("4 s ago"), absolute in a tooltip. |
| **InlineNotice** | For a row-level problem with its fix next to it. |
| **RadioGroup** | For one answer among two or three, where one is always picked: yes or no. The question names the group; the arrow keys move between answers. Added with the tagging form (3.2). |

## 6. Voice

The system is a calm, competent colleague: warm, brief, never chummy, never
stern. Written in English only (decision D-13, taken on 27 December 2026): no
second language is planned. All copy lives in message files, never in
components, so a word is changed in one place.

| Rule | Not this | This |
|---|---|---|
| Say what to do | "Error: card verification failed" | "This card could not be checked. Try another USB port, or ask your group leader." |
| Name the thing | "Item updated" | "SD-014 is ready for the camera" |
| Be exact | "Some clips failed" | "2 of 10 clips need another look" |
| Never blame | "You forgot to name 6 clips" | "6 clips still need a name" |
| Confirm, once | "Success! Operation completed successfully!" | "Saved" |
| Ask plainly | "Are you sure?" | "Clear SD-014? The 10 copied clips stay on this computer and on the server." |
| Offer the way out | "Sync failed" | "Sync paused. It continues on its own when the server is back." |
| Respect the patient | "Asthma clip of Mary W." (in a list) | "Clip 3 · needs a name" |

## 7. Keeping people engaged

Engagement here is not games. It is the feeling of a day that moves: progress
you can see, one clear next step, clean endings, and a team that notices.

| # | Mechanic | Where | Rule |
|---|---|---|---|
| 1 | **My numbers, live** | Agent · Today; dashboard home | Every person sees their own counts at the top: for an editor *Loaded · Renamed · Undecided · On NAS*. People fix what they can see. |
| 2 | **One next step** | Agent; Exceptions | The primary button is always the next thing to do: *Copy all* → *Clear card* → *Start tagging* → *Done*. When nothing is due, the button is absent and the screen says so: "All caught up." |
| 3 | **Clean endings** | Agent | Each unit of work ends in a visible moment: "10 of 10 verified" with a check, "SD-014 is ready for the camera", "Synced" turning green clip by clip. The moment lasts under half a second and never blocks. |
| 4 | **The day, in one line** | Agent | At the end of a session and at sign-out: "Today you loaded 30 clips and named 21. 9 are waiting for you." No score, no comparison with others. |
| 5 | **A board that helps, not ranks** | Dashboard · Group board | Leaders see who needs help first. There is no leaderboard, in either direction: the work is careful and the footage is private, and a ranking rewards speed over care. |
| 6 | **Nudge, kindly** | Exceptions | A leader's *Nudge* sends a fixed friendly message: "Hi Mary, 6 clips still need a name. Need a hand?" The editor can answer *Coming* or *Stuck, please call*. |
| 7 | **Thanks** | Group board → agent | A leader can thank a person or a group from a row. The editor sees it in the agent: "Your group leader thanked the Alpha team." (Decision D-16.) |
| 8 | **Milestones** | Agent, dashboard | At a round number for the meeting (10 000 clips on the server, all cards returned), a single quiet line in `highlight` for the day. No confetti, no sound by default. |
| 9 | **The mascot as a quiet companion** | Agent | It shows state in its pose and speaks only when something changes (card ready, signed out, needs attention). It never covers content, never repeats itself, and can be switched off in Settings. (Decision D-14.) |
| 10 | **Calm under pressure** | Everywhere | Red is reserved for "wrong now". During a busy hour the screen does not blink, bounce or stack alerts; new exceptions join the list in order. |

What is deliberately left out: streaks, points, badges, public rankings, and
any comparison between editors.

## 8. Screens

### 8.1 Dashboard

Six groups, shown per role in this order. A group the role does not use is not
shown.

| Group | Screens | Who |
|---|---|---|
| **Home** | The role's own screen (section 3): Meeting headline for the coordinator and admin, Group board for a group leader, Review queue for QA, Backup for the backup team, My day for an editor | All |
| **Meeting** | Group board, Editor board, Clip list, Exceptions, Close-out | Admin, team lead, group leader |
| **Review** | Review queue, Issue detail, Sample sets, Broadcast library (Phase 5) | Admin, team lead, group leader, QA lead, QA |
| **Storage** | Backup, Data protection (the local cleanup, the removal requests, the retention report), Forecast | Admin, team lead, backup lead, backup; Data protection: admin and team lead, and its tab *Retention* for the backup lead and backup too, since the masters leave the server by their hands |
| **People** | Users, Groups, Shifts, Approvals | Those who manage them. Users: the accounts for administrators, and an account waiting for approval says so there, with an Approve action of the Approvals page's own (since 31 December 2026); invitations and many at once for every manager, for the roles the server lets them give |
| **System** | Devices, Activity, Audit, Reports, Tag form, Settings | Admin; reports also team lead and group leader |

Page templates, so that a new screen is assembled rather than invented:

| Template | Made of |
|---|---|
| Board | Headline counts, then a grid of cards |
| List | Filters that fit on one row, the list, pagination |
| Detail | Title with status, the facts, a timeline, actions at the end |
| Form | One column, grouped by meaning, primary action at the bottom right |
| Settings | Sections with an explanation each; saved on change, confirmed by toast |

### 8.2 Desktop agent

| Screen | Purpose | Primary action |
|---|---|---|
| **First run** | The five-step wizard of 04 section 3 | Next |
| **Today** | Card popup, copy progress, clear prompt, my numbers, "Start tagging" | The one thing due now |
| **Tagging** | Player and form, clip n of m (04 section 7) | Save and next |
| **Sync** | The queue with a position, a speed and a *Retry* per failed clip | Retry failed |
| **Issues** | What needs the editor, with its fix | The fix |
| **Settings** | Server, folder, start at login, diagnostics, mascot | — |
| **Signed out** | Why, and the sign-in form | Sign in |

The mascot bubble follows rule 9 above.

As implemented (3.2). The tagging screen keeps rule 1 with a vengeance: the whole
window is one clip and one button, *Save and next*, and the same words are its
shortcuts (Enter in a field saves as the button does). Where the person is, is
said in the header (the card, *Clip n of m*, how many are left); the cursor
waits in the first field of each clip; the name the clip will be given is made
as the person types and stays in view under the form, so that the result of the
work is seen before it is saved; what is wrong is said in red only once Save was
tried, and the cursor is put where the mistake is. Two short fields share a row
so that the form fits a clip's height. A clip the window cannot play is opened
in the system's player, and a small form that stays above it carries the same
fields and shortcuts (04 section 7.3): the person never leaves the clip to name
it. Today's *Start tagging* is the one filled button when no card asks for
anything, and the second thing when a card does. A file renamed in the folder by the person
is not put right behind their back (3.5): the box under the form says which name the file has
and which it should have, with *Give it its name*.

As implemented (3.6). A pass over the agent's words (04 section 7 and the rest of the window) found
three names for who to ask and two for the server: an *administrator* is asked about the set-up
and the server, a *group leader* about footage; the box is *the server* on every screen, the first
run's included. The kit's progress bar says *38%* as the agent's badge does, with no space, on both
surfaces.

As implemented (3.4). Sync keeps the same rule: there is nothing to do unless a
clip needs a look. A bar says how many named clips are on the server ("7 of 10
clips"), three counts what goes up, waits and needs a look, and each clip says
where it stands in one badge: its place in the server's queue, its percent, a
tick, or *Failed* with the server's reason in plain words and *Retry* beside it.
What needs the person comes first; what is on the server is behind a switch.
*Pause* and *Go on* are the person's word, one button, in the header. The tab
says how many clips need a look, and otherwise how many are still to go. The
server being away is said once, by the way around, on every section; the clips
simply say *Waiting*.

### 8.3 Shared

Sign-in, sign-out notice, forbidden, not found, server unreachable, maintenance.
Each says what happened and what to do, in the voice of section 6, and keeps
the product's header so the person knows where they are.

Outside the dashboard there is one page more, the server's own: the welcome
page at the server's address, in plain HTML and CSS that Caddy serves as files,
since nothing is installed and no internet is reached before it. It is the door
for a first visit: who this server is and whether it is ready; its address and
its fingerprint, each with a Copy button; the way to the dashboard and to
asking for an account; the app for Windows, macOS and Linux with the steps for
opening it the first time; the steps to trust the server on each kind of
device; and the manuals. It wears the same tokens as the dashboard, and each
part says in words when something is not there yet rather than showing nothing
(no installer published, no manual in the release, the server still starting).

## 9. States every screen designs

A screen is not finished until all of these exist for it.

| State | Rule |
|---|---|
| Loading | Skeleton in the shape of the content. Text if the wait may be long: "Reading the card… 4 of 10". |
| First use | EmptyState with the action that fills it. |
| No results | "No clips match these filters" with *Clear filters*. |
| Error | What happened, what to do, *Try again*. The rest of the screen stays usable. |
| Offline or stale | A banner at the top: "Showing the situation as of 14:02. Reconnecting…". Nothing pretends to be current. |
| Not allowed | The control is not shown. If a person lands on a screen they may not use: "This page is for group leaders" and a way back. |
| Partial | Done and not-done are shown side by side: "7 of 10 synced". |
| Long content | Names truncate with the full value in a tooltip; numbers never truncate. |
| Many rows | 50 a page, with search and filters that can be shared as a link. |

## 10. Accessibility and speed

- WCAG 2.1 AA: contrast (checked in CI), full keyboard use, a visible focus
  ring, no information by colour or position alone.
- Icon-only controls have a name. Every dialog takes focus and returns it.
- Reduced motion is respected everywhere, including the "clean ending" moments.
- Text can be enlarged to 200 % on the dashboard without loss.
- The dashboard shows its shape within 1 s and its data within 3 s on the
  venue's network; a list of 50 rows responds within 100 ms.
- The agent window opens within 1 s and reacts within 100 ms.

## 11. How it is built and in which order

**Built**

- `web-dashboard/tailwind.config.js` reads the tokens; `desktop-agent/renderer/src/ui/tokens.css`
  uses the same values as CSS variables. One source: `design/tokens.json`. The agent's window has
  one stylesheet beside them, `kit.css`: Tailwind's reset and the page's base, as the dashboard's
  `index.css` gives them, so that what the kit renders outside a screen (its dialog) is the kit's
  too (2.9).
- Components in `src/ui` on each surface, one rendering test each, plus a
  contrast test and, from Phase 4, a Playwright screenshot comparison of the
  five most used screens.
- Copy in message files (`en`), never inside components.
- The pages built before the kit keep the colour names they were written
  with (gray, blue, green, red, amber and their kin). Each name is filled from
  a scale made of the tokens, so a page takes on the new look before it is
  rebuilt on the kit, and shows no colour the design does not have. The kit
  itself names only tokens; a test holds both, and every step used for words
  to at least the contrast Tailwind's own step had.
- A developer-only **Gallery** page on the dashboard shows every component in
  every state, so a change is seen before it reaches a screen.
- The **Tag form** page (3.1; System, administrators) is the first page of the
  dashboard built on the kit. It is a Form, not a Settings screen saved on
  change: the server keeps the form's five settings together and checks them
  together, so one Save saves them as a whole and a mistake in one leaves every
  one as it was. Sections with an explanation each; the one filled button, with
  Undo beside it, stays in reach while the form is long and is not shown at all
  while there is nothing to save. What is wrong is said in passing while the
  person types and in red once Save is tried, and the cursor is put where the
  mistake is. The option lists are made of `OptionList`: each option is what
  the editor sees and the short name it is saved as, made from the name until
  written by hand and never changed on its own once kept (or clips saved with
  it would lose their value); Enter goes down the list and adds a row at its
  end; on a phone's width each option is a block with its own labels, so that
  nothing scrolls sideways. The file name's template shows, while it is typed,
  the name it makes for an example clip. Pages built on the kit confirm with the
  kit's toast, and its provider is mounted beside the toast of the pages built
  before the kit, which keep theirs until they are rebuilt. **Since 31 December
  2026 the form has a sixth setting, *What the fields are called, and how the
  two with lists are filled***: each field's name on the form, and for
  *Condition* and *Region* a choice between *Typed into, with the list as
  suggestions* (the default: any value can be saved, and one the list has is
  spelled as the list spells it) and *Chosen from the list alone*. Until then
  both were chosen from the list alone, and an editor with a condition nobody
  had listed could not save the clip. Under each list, *Typed by editors, and on
  no list* shows what has been saved on clips that the list does not offer, each
  with how many clips carry it, and *Add … to the list* makes it an option with
  one click, to be saved like any other change; the server reads it from the
  clips in one grouped ask (03, `GET /settings/tag-form/in-use`). Seen on a real
  server built from the branch with a meeting of 20,000 clips: *Flu · 3 clips*
  offered under *Conditions*, added as the seventh option and saved.
- The agent's **tagging** screen and its **small form** (3.2) are built on the kit
  from the first line: `Field`, `TextInput`, `Select`, `RadioGroup`, `Dialog`,
  `InlineNotice`, `EmptyState`, `Skeleton` and `Button` in its busy state. The
  window imports the form's rules from the main process's own file
  (`src/core/tagging/template.ts`), so that the name shown is made by the code
  that names the file. A 24 KB clip made by ffmpeg and a stand-in for the main
  process's work (`renderer/src/dev/previewTagging.ts`) show the screen, its
  questions and the small form in a browser while they are built; neither is in
  what is built.

- The dashboard's **Oversight** page (4.2; Meeting, administrators, the
  coordinator and group leaders) is built on the kit: the meeting headline, the
  group board, the editor board, the clips behind a number, what to do now, a
  nudge, the export and a presentation mode, each a section with its heading
  (05-oversight, section 3). The order of a board is the server's, who needs
  help first (a board that helps, never one that ranks, section 7); a column
  sorts while its header is asked for and the order of help returns when the
  page is opened again. Every number that has a list behind it is a button
  named for what it opens ("21 clips to name"); a zero is plain text. What is
  wrong is said with a word and a colour: an overdue card is an amber or red
  `!` after its minutes, a computer without a lock says so in red, and the
  alerts of a row are pills. The board is read again every ten seconds while
  the page is on screen and not at all in a background tab; the time it was
  true is always shown ("Updated 4 s ago"), and a refresh that did not arrive
  keeps the board and says so. The editor board fits a 1440 px window without
  scrolling sideways by keeping the nudge in the editor's own cell and the
  numbers in narrow columns; below that it scrolls inside its own box, with the
  people and their numbers first. Presentation mode shows the headline and
  five columns of the group board a third larger and no person's name. Two
  additions to the kit came with it: a `DataTable` header can be a sort button
  (`sortable`, `sort`, `onSort`; the page keeps the order, so a board can keep
  its own rule as the order nothing was asked for), a column can carry a width
  and less padding (`width`, `compact`); and `formatBytes`, `percent` and
  `parseDate` joined `formatCount` in `format.js`. `parseDate` reads the
  server's timestamps, written with microseconds, in Safari too, which reads
  only three digits; `Timestamp`, `relativeTime` and `absoluteTime` use it.

- **Home is the role's own screen** (section 3; 4.4): an administrator, the
  coordinator and a group leader land on the Oversight page; everyone else keeps
  the home they had. The dashboard's `LiveOperations` page, the live tab of the
  Operations page, `EditorStatus` and `LiveActivityFeed` are removed with it: the
  board is read every ten seconds from the server's own counts, so the server
  answers one poller per open screen instead of three.

- **The Broadcast library** (the Review group of section 8.1; 5.3): the
  flagged queue stands first, as a row of pictures with its count and *Download
  all flagged*; while nothing is flagged it is one quiet line, so the clips
  stay above the fold. The search is one card: find, condition and region, an
  age and a recorded day each as *From* and *To*, and *Flagged only*. A clip is
  a card of three lines over the visible fields only and in the server's order
  (the name; the clip code with age, condition and region; the meeting, the day
  and the size), so three rows fit where a labelled list gave two. *Preview*
  opens the clip through the server's own file with every visible field
  labelled, one cell each; for the staff *Flag for Broadcast* is the primary
  action there, where the decision is made, and Broadcast has none. The
  download bar comes only while clips are selected, so it never covers the
  clips while it can do nothing. `calendarDay` joined `format.js`: a day the
  server names as `YYYY-MM-DD` in the meeting's own time is written as the kit
  writes days and never moved across midnight by the viewer's clock.

- **The players speak with the server's voice** (5.5): a player never
  decides for itself whether a clip can be watched. It asks, and shows what it
  is told: *Preview from the server* when there is one; otherwise the server's
  reason as the title (*The preview is being made*) and one sentence on what to
  do (*Come back in a few minutes.*), with no *Play* that cannot and no
  *Download* that would open nothing. A person who may not watch a clip is told
  so in the server's own sentence. The same reading serves the Search player,
  the Issues player and the Broadcast preview, so one state reads the same on
  every screen.

- **Close-out is a stepper with one thing to do** (the Meeting group of
  section 8.1; 5, section 6; 6.1b): the five steps of a meeting's close-out on
  the kit's `Stepper`, the numbers of the moment, and a box that says what to
  do next and who may: *Start the close-out* (with the sentence that starting
  uploads nothing, because that is the first thing everyone asks), *Sign off
  the ready editors*, *Close the meeting*. A step that cannot be taken yet
  says why (*The meeting cannot close while a sign-off is open*), and a step
  that is someone else's says whose (*An administrator closes the meeting*).
  Closing and exempting are asked for in a dialog, since the first has no way
  back from here and the second keeps a reason. The moments of a close-out are
  written as dates, never as *just now*, since they are read the next day.
- **A kept clip says what it is, in both of the agent's windows** (6.2b): the
  naming screen shows a clip an administrator kept without a name without a
  form and without *Save*, and says why in one sentence, since a form that
  cannot be sent is a small cruelty; *Set aside* stays, because the footage
  is the editor's. The Sync screen calls it *Kept without a name* over the
  camera's file name, never showing `FILE0001.MP4` as if it were a name.
- **The backup team's dashboard is a worksheet, and it is where they land** (the
  Storage group of section 8.1; 6.3d; 05, section 7): a backup lead and a backup
  member sign in to *Where the team stands*, one share for the whole meeting and
  *To do now* under it, what is waiting, worst first, each in one sentence, and
  three or more editors in the same trouble as one sentence with their names, so
  that a team of thirty reads like a team of five. The rounds of the day follow as
  the sheet the team works through, the round open now first with the hour it
  closes; then one row per editor and one per disk, each row one line, and every
  table fits 1440 and 1366 px without scrolling sideways by saying a disk's
  standing and keeping under its name and *the disk to bring* under the editor's.
  The disk to bring to an editor is chosen in a dialog that shows each disk in
  service with the clips on it and its room, and not from a select that acts as it
  changes: the choice is made on a disk's room, and a slip would send someone to a
  desk with the wrong disk. Registering a disk ends with the code to write on it
  as a step of its own with one way out, *Done*, since the code is the one thing
  of the page that must not be lost by a key. The earlier Backups page, on a
  table nothing writes any more, is gone; its address leads here.
- **The second copy is on the leaders' boards, in the places they already read**
  (6.3f; 05, section 7): not a page of its own for leaders, but one line under the
  headline numbers (*On a backup disk: 197 of 282 · 70%*, who is overdue, the next
  round, and the way to the team's page for those who may open it), and one column
  on each board they scan, a group's share and an editor's, *102 · 55%*, with a bar
  under an editor's and the number green when all of it is on a disk. A group leader
  sees their own editors only, and the close-out board says the same on an editor's
  row, since a leader signs knowing whether the second copy is made. The editor board
  keeps its width at 1440 by tightening what was already there (8 px in a compact
  number column, the computer's lock on its own line), not by a column fewer or by
  an affordance hidden until hovered: a sort that cannot be seen is a sort nobody
  uses.
- **Keeping a clip without a name is a choice per clip, with a reason** (6.2c): the
  action sits on an administrator's row of the Close-out board, and the dialog
  lists that editor's clips still to name with nothing chosen for them, since a
  clip sent up nameless is the one decision here that cannot be taken back from
  the page. The reason is asked for in the same breath, the meeting's switch is
  a first step said in full while it is off (what it allows, that turning it on is
  recorded, that it can be turned off again), and the answer is counted and
  named: *2 clips are on their way to the server*, then each clip that was not
  kept and why. The count on the board lives in the editor's own cell, so the
  board keeps fitting its window without scrolling sideways.
- **Data protection says the rule first, then what an administrator may decide** (6.4):
  the page opens with *The rule that never bends* as a notice, so that nobody reads
  the days as a licence; the policy card says under each box what off means and what
  the days mean for a meeting closed today, and keeps what was typed when the server
  refuses a value; the meetings table carries the standing as a word with a tone (*In
  progress, Policy off, Held, Waiting, Cleaning now, Done, Nothing to clean*), the
  held reason under it in one line, and a button at the end that says how many
  computers and opens them. The row keeps its width at 1440 by folding the closing
  under the meeting's name and the two days into one cell of two lines.
- **Data protection has two parts chosen by a tab, kept in the address** (6.5): the kit's
  `Tabs` says the chosen part by its place and by the reader's tools, the arrow keys move,
  and the tab is in the address so that a note leads to the right part. On *Removal
  requests* the rule comes first (*Two administrators, and a reason*); what may be approved
  by this administrator stands above their own; the code itself opens a request, so that
  the actions at the end of a row are only decisions; asking for a removal reads the typed
  clips back first, each with whether it may be asked for and, if not, why in a word, and
  only what can is sent; approving and refusing are asked for in a dialog that says what
  happens for good, the button naming the outcome.
- **Data protection has three parts chosen by a tab, kept in the address** (6.6): on *Retention*
  what archiving means comes first, then the days with what they mean for a meeting closed
  today, the numbers (what the closed meetings keep, what may leave now, what is still on
  computers or on no disk), and one row per meeting with its standing and every reason it may
  not be archived written under it, never hidden behind a colour; archiving is asked for in a
  dialog that says that the disks become the only copy and that nothing moves now.
- **After Phase 7 the pages still in the earlier style are rebuilt on the kit one at a
  time, each with its tests and a picture taken of the real page** (section 11's rule).
  *Profile*: who the person is, their roles and since when; their details, with the
  change offered back before it is sent and the shell saying the new name at once; their
  password, each rule said before the server is asked. *Help*: thirty-six answers in
  nine topics, written from what the server does, a search that keeps what matches every
  word typed, and the manuals by role. *Users* has three parts chosen by a tab. An
  administrator has all three: *Accounts* (every account, found by a name, an address, a
  role or its standing; a change made in a dialog that ticks every role the person has,
  so that a person with two keeps both; switching off, switching on and removing asked
  for first in a dialog that says what it means; nobody switches their own account off
  or removes it), *Invitations* (a link with the role, the group, the uses and the days,
  shown once to be copied since the server does not send it, then listed with how many
  uses are left; a link is stopped in a dialog) and *Many at once* (a line a person,
  pasted or chosen as a file, all brought in with one role and one group; each password
  to start with shown once, with a way to copy them all). A manager who is not an
  administrator has the last two only, for the roles the server lets them give: the page
  before asked every manager for the list of accounts, which the server keeps to
  administrators, so a group leader opened it to an empty page. A link leads to the
  dashboard of the server's own address (03, accounts), never to a developer's machine.
  An account's groups are changed in *Groups*, by an administrator (D-25). Found later
  (31 December 2026) with every role's pages on a real server built from the branch: a QA
  lead and a backup lead opened *Users* to *The accounts could not be read.*, and no tab
  worked, because the page read the groups for every manager and the server keeps them to
  administrators, the coordinator and group leaders. A refusal of the groups now means there
  is no group to choose: the two parts open without one, and their leads do not speak of a
  group; a real failure is said in the page's own words, with the way to read again.
  *Events*: the meeting in progress first, as its own headline, with how its
  close-out stands and the way to Close-out; then every meeting in one list, its
  standing as a word with a tone and its close-out under it. A meeting is made
  or changed in a dialog of days (the server keeps days, not hours) that says
  what is wrong before the server is asked; starting is asked for first, and
  while another meeting is in progress the refusal names it and how its
  close-out stands, the switch being a second, named decision; completing is
  asked for first, with a warning when its close-out is not finished. An
  archived meeting is a record: the page offers neither start nor change. The
  page it replaces promised that media would be deleted from editors'
  computers so many days after a meeting, which the server no longer does (the
  cleanup policy is on Data protection), and the coordinator it was shown to
  was refused by the server at every change (03, the meetings).
  *Groups*: the meeting chosen above (the one in progress by default), its
  groups on the left and the chosen one on the right with its leader, the
  phone it can be reached on and its members (clips today, open issues, whether
  they are at their computer); made and changed in a dialog, a member added
  from the accounts not in the group and removed after being asked. Only an
  administrator is offered any of that (D-25): the page before offered it to a
  group leader and the coordinator and filled the lists from the accounts,
  which the server keeps to administrators, so every button failed in silence.
  Three defects of the server were found with the page and closed: a group
  leader could read any group by its id, which the manual promised refused; a
  change of leader did not give the leading role; and the group code, counted
  within a meeting, had to be unique over all of them, so the first group of
  every meeting after the first failed with a server error (03, groups).
  *Settings*: two parts chosen by a tab, for an administrator. *General*: the name
  in the server's mails, the dashboard's address (shown empty when none is kept,
  with the address in use said under it and the links in the server's mails
  leading there), and two switches, each with what on and off mean: whether people
  may ask for their own account, and whether a new account waits for approval.
  *Mail*: the account the server sends through, a kept password never shown and
  kept when the field is left empty, and a test mail to an address, asked for
  before anything is sent, with what the server says shown as it is. A third part,
  Security, is gone: it promised session management and a second factor and had
  nothing behind it. With the page came one rule for the dashboard's address,
  which until then defaulted, in the database itself, to a developer's machine
  (03, settings). **Since 31 December 2026 every setting the server keeps is set
  from this page**, in nine parts chosen by a tab that wraps: *General*, *Uploads
  and devices* (how many uploads at once on the server and from one computer, the
  size of a piece, the fastest upload, the endings counted as clips and brought
  along, how long a computer may be silent, whether a computer is let in at once,
  whether clearing a card is offered), *Previews*, *Oversight* (a card's time in a
  computer, before a warning is raised, before it is told again, the hour of the
  closing warning), *Broadcast and close-out* (what Broadcast may see, the code
  always shown and never taken away; whether an open sign-off keeps a meeting from
  closing), *Backup rounds*, *Computers and the server* (the cleanup policy and
  the retention days, the same policy as on Data protection), the *Tag form*
  within it, and *Mail*. Each part but the first two and the tag form is made from
  what the registry says its settings are (03, settings): a switch, a number with
  its range and what it is counted in, a line, a time, a list of words as a line,
  a choice, or a set of fields; a setting the server has no row for yet shows its
  default and says so (*Not set yet: 3 is used until you save it.*); the part is
  saved together, what the server refuses is said at its field in the page's own
  words from the rule and numbers the server names (*Out of touch after (seconds)
  is a whole number from 15 to 3 600.*), after a save the part is read again so
  that what is shown is what the server keeps, and when a setting the computers
  hear of changed the page says so (*The computers are told at their next
  check-in.*). Until that day a third of the settings could be set from a page and
  the rest nowhere.
  **The server's welcome page** (`deploy/nas/www/`), rebuilt on the same day in
  the dashboard's look (`gate1.css`, the tokens of section 4 in plain CSS): a
  bar with the mark, the name the administrator gave the server (`name` of
  `/api/health`; the app's own until one is set) and a pill that says the
  server is ready or to wait and load again; a line of what there is to do,
  each a way to its part; three facts at a glance (the server's address as the
  page was opened at, its fingerprint, the version), the first two with Copy,
  which selects the value where the browser will not let a page copy; then the
  parts as cards, numbered as the ways above: *Open the dashboard* (and, while
  the server takes asks, *Ask for one account*; closed, the words that say so),
  *Get the app for your computer* (a card for each system from the installers'
  list, with what a download is for by system, or *No installer is on this
  server yet*), *First time here? Trust this server* (the certificate to save,
  the fingerprint again, and the steps for Windows, macOS, iPhone and iPad,
  Android, Ubuntu), *Reaching this server from other computers*, and *Manuals*
  (only when the release brought them). The installers page wears the same
  look, with the steps per system opened one at a time. Since that day the
  script is a file (`gate1.js`) and Caddy sends the page a policy of its own
  as strict as the dashboard's, which no inline script would have passed; and
  the manuals (the six training manuals and the deployment guide) are made
  into pages of the welcome page when the bundle is made (`build-manuals.mjs`),
  each with its parts at the top and the other manuals at the end. The page's
  words were checked in a browser at 1440 and at a phone's width, with
  installers and manuals published and without.
  *Audit*: the record in numbers, then whether it is whole: a check asked for
  from the page, entry by entry, saying how many form an unbroken chain or
  naming the entry that does not, since an administrator is done when the audit
  verifies. Under them the entries, the newest first, each with when, what it
  is about in words and the record's own name for what was done, who and as
  what, about what and from where; found by a word, an action, a target type and
  the days; and one entry in full on request: what changed, before and after,
  and its hash. The list of target types the filter is made from had never
  worked on the server (03, the record).

  *Devices*: the computers that run the app, the newest first, each with its
  name, the account it joined under, its number and whether it is a backup
  station; the system and the app version it said of itself, and its folder;
  its standing, *Waiting*, *Let in* or *Withdrawn*, in a pill with the reason
  under a withdrawal; whether it is online now and when it was last seen; and
  the moment that brought it to its standing. Tabs count each standing and
  narrow the list without asking the server again. A waiting computer is let in
  or kept out, a let-in one withdrawn with an optional reason, a withdrawn one
  let back in, each in a dialog that says whose computer it is and what
  follows. The words are the agent's own, which waits "for an administrator to
  let this computer in" and is told that an administrator withdrew it. Above
  the list stands the switch that decides whether a computer waits at all
  (*Let it in at once*, `devices.auto_approve`): a change says what it means
  before anything is saved, is saved by its own button and read back, and a
  list read again after a decision never undoes a tick not saved yet. Until 31
  December 2026 the server served all of this, three routes and the setting,
  and no page read it: a computer that waited could be let in by a call alone.
  In the table of section 8.1 Devices stands first among the System pages; in
  the navigation it stands after Audit, because it is looked at when a computer
  asks to join or is lost, not day by day. Held by the page's test (13), read
  on a real server built from the branch: three computers enrolled through the
  API, the switch turned off and saved, the third kept waiting and refused as
  `device_pending` until it was let in from the page; one withdrawn from the
  page with a reason and refused on its next call as `device_revoked`, then
  let back in. Help gains an answer on how a computer joins.

  *Cameras*: the meeting chosen above (the one in progress by default), its
  cameras in numbers (how many, in use, set aside, under care, with cards seen
  and without), then the cameras by their number, each with its code, its
  number, its model and serial number and what is noted of it, its group, its
  standing as a word with a tone, and the cards seen in it during the meeting,
  each with how it stands; found by a word, a group and a standing. An
  administrator adds, changes and removes; the coordinator reads. One rule is
  the owner's, confirmed on 30 December 2026: a camera's code and number
  belong to one camera *in a meeting*, and the next meeting may use them again
  (until then they were unique over every meeting, so no meeting after the
  first could have a camera 1). The page it replaces offered to bind a card to
  its camera, which set a column nothing reads: a card knows its camera by the
  number it was given when first seen, and the page now shows the cards seen
  rather than a binding nobody used. Its filters were sent empty, which the
  server read as matching nothing, and its list was ordered by the code as
  text. A field's error goes away as soon as the field is corrected. With the
  page came a check over every page's words, after this page said "remove" in
  lower case on a button, for a word that named a group of words: the Backup
  page had said the same on four of its buttons since it was built. Help gains
  an answer on how a card knows its camera.
  *Approvals*: the people who asked for their own account and are waiting, the
  newest first, each with their name, address and phone, the groups they are
  in already, when they asked and why; approved into a group, chosen in a
  dialog with an optional note (the groups are read again each time the
  dialog opens, since 31 December 2026: read once a visit, a group made while
  the page was open never appeared, and the venue's administrator found no
  group of the new meeting to choose), or refused with a reason, asked for first,
  since the server mails the person either way. An administrator and the
  coordinator decide for everyone; a group leader for the people of their
  groups and those of no group, into their own groups, which is what the lead
  says to them. The page it replaces offered to send an invitation by mail, a
  route that could not succeed (the account would have no password, which the
  table refuses) and that the server no longer has (31 December 2026);
  invitations are the links made in Users, and the page sends nobody anywhere
  but there. While the server has no mail set the page says so before any
  decision, with the way to Settings for an administrator and *ask an
  administrator* for the others, and after a decision it says the person was not
  mailed: until 31 December 2026 it said *they are mailed* whatever the server had
  done, and a server without mail dropped the letter with nothing in its log. Two
  defects of the server were found with the
  page and closed with tests, the first these routes have had: a group leader
  could refuse, by the id, a person of another group whom the list hid from
  them; and the list answered every column of an account. Help gains an answer
  on what becomes of an account someone asked for.
  *Shifts*: who is on when, a day of the meeting at a time, the meeting chosen above
  and the day stepped or picked, the day in progress by default; first who is on
  now, with their group, their hours and whether they are at their computer, and
  who comes next; then the day in numbers and every shift by the hour it begins,
  each with who, their group, what is noted, the hours with how the shift stands
  under them, and presence. A shift is made or changed in a dialog (who, the
  group, the day, the hours, a note) that says what is wrong before the server
  is asked and names, as the server does, the person already on at those hours;
  removed after being asked; an administrator and the coordinator mark a person
  arrived, and left after being asked. A group leader sees and gives the shifts
  of their own groups, to their own editors. The page it replaces was a grid of
  hours in which a shift could be made but never changed or removed; with the
  page came three rules of the server, each closed with tests, the first these
  routes have had: a person is never in two places at once, a shift still to come
  can be changed and removed, and a leader gives shifts within their own people
  only. Help gains an answer on how a shift is made.
  *The Operations center*: the meeting chosen above (the one in progress by
  default) and four parts behind tabs. *Attention*: what the server found in
  the last day that needs a person, the serious first, each with what it is in
  words, the server's sentence, who and when, read again every half minute
  while the part is on screen, and said when the queue shows its fifty and
  more remain. *Cards*: every card seen in the meeting with its camera, how it
  stands and who had it last; a card taken out early too often is said so
  under its standing and counted as one to look at. *The second copy*: the
  share of the meeting's clips on disks as numbers and a bar, the disks
  themselves for the backup team and an administrator, and a word for everyone
  else that the numbers are theirs. *Productivity*: the day's averages (which
  keep their decimal), clips by the hour, who brings them in with their
  presence, the busiest hours of the week and the copies that are slow. A part
  that cannot be read says so and leaves the others whole. The page it
  replaces stacked four older components on one long page, asked every route at
  once and, for the coordinator to whom the manuals send it, was refused three
  of the four; with the page came the routes' fixes, each closed with tests:
  the coordinator and a group leader read the queue, the cards and the
  productivity, the last of which answered a server error on this database;
  the cards answered a server error for everyone, and are now the meeting's
  and scored from their own copies; the deletions in the queue are the
  meeting's; a group leader's queue and cards are their own editors', as the
  rule says a leader's rows are everywhere. One addition to the kit came with
  it: `Count` keeps the decimal of an average (`decimals`). Help gains an
  answer on where to see what needs a person now. Later the same day *The
  second copy* was put on the Backup page's own count: it had read the earlier
  dashboard's, in which any copy on any disk covered and a lost disk's still
  did, so a leader's numbers never fell when a disk was lost. It now says
  *Clips*, *On a disk* and *Not on a disk* with a bar, a leader's over their
  own editors, and lists the disks as the Backup page says them, a lost disk
  as lost; the earlier dashboard's other backup answers are gone (03, section
  10).
  *Activity*: what happened in the meeting, one meeting and one day at a
  time (the meeting in progress and today by default), the newest first:
  every card's movements, every shift, every issue and the meeting's own
  steps, each said in words after the name of who did it (*Jane Doe cleared
  SD-014, camera 14: 40 clips*; *The server switched the clearing of cards
  off*), with its kind as a pill; what to show is chosen with the day's
  counts beside each kind (*Issues (1)*), the day is stepped or picked, and
  *Show more* brings the next fifty after the last one shown. Today is read
  again every half minute while it is on screen, as the newest fifty. A
  group leader reads their own rows, their editors' and the meeting's own
  steps. The page it replaces was a list of icons that had always said that
  nothing happened, because the table it read is written by no one, and
  that asked a second route whose counts answered a server error on
  PostgreSQL, taking the page down with it; with the page the feed is read
  from the server's own records, the custody events and the record, as 05
  section 4 said it would be, and a leader's rows are scoped by what a row
  is about. One addition to the kit came with it: `timeOfDay` in
  `format.js`, the time of day of a server timestamp. Help gains an answer
  on where to see what happened.
  *Reports*: the meeting chosen above (the one in progress by default) and
  the day (today by default); the day in numbers (copies, copies finished,
  clips brought in, clips with an error, what was brought in, the second
  copy made, the issues), each editor who brought in a clip with their
  numbers; the meeting in numbers (clips, on a disk and read back, copies,
  issues) with the share on disks as a bar and the quality line, and clips
  by group and by editor; then the lists to take away, each made when asked
  for as a file a spreadsheet opens, and only those the server says this
  person may take. The page it replaces offered every download to everyone
  and was refused at the click; its two numbers answered a server error on
  PostgreSQL, and three of its downloads had never been made. With the page
  came the routes' fixes, each closed with tests: the day and the meeting
  answer on this database and scope a leader to their own; the clips, the
  issues and the cases are whoever reads their pages'; the issues download
  is the meeting's; the files' columns are the columns there are. Help
  gains an answer on taking a list away.
  *Analytics*: the meeting chosen above (the one in progress by default) and
  five parts behind tabs. *By day*: the last seven days as two lists of bars,
  the clips brought in and the second copies made, with today against
  yesterday in numbers. *Groups*: each group's clips today, yesterday and
  this week, its editors, and its share on disks as a bar; a group leader
  sees their own groups. *Editors*: each editor's clips over the same days,
  listed by name, with a line saying the numbers are there to see who has
  much on their plate, not to rank people. *Incidents*: over the last seven
  days, the clips deleted on a computer, the cards taken out early and the
  naming issues, in numbers and in three lists. *Planning*: the work waiting,
  the pace of the last four hours, how the day stands in a word and a
  sentence (*Quiet*, *Standing still*, *Few hands*, *Evenly staffed*,
  *Many hands*), at this pace when the waiting copies and the waiting disks
  are done, who is at their computer, and what is on each editor's plate.
  The page it replaces had six tabs, two of them the Operations center's
  parts, and ranked people under *Leaderboard* and *Repeat offenders*,
  against section 7; and the server refused the coordinator three of its
  routes. With the page came the routes' fixes, each closed with tests: the
  coordinator reads all three; nothing is ranked, the editors by name and
  the groups by code; a day's second copies are those made that day; the
  incidents are the meeting's and name nobody; a day without a pace is
  called quiet or standing still, not overstaffed. Help gains an answer on
  where to see how the day is going.

  *My day* (an editor's Home, section 3): the meeting in progress, and the
  person's own row of the board as the agent's Today shows it. *Your
  numbers*: Loaded, Named, Still to name, On server, with a bar of how many
  brought in are named or set aside. *What asks for you*: the row's alerts,
  the most serious first, each in words with what to do about it (a card in
  the computer too long, clips waiting for the server, a clip that could not
  be copied, the app away with clips to name, a disk not locked, nearly full,
  or a hard disk); or *Nothing asks for you now*. Beside them: *Your card*
  and when it may be cleared; *Your shift*, with *I have arrived* and
  *I have left* (the first page to offer them); *Your computer*, when the app
  was last heard from and its disk. Below: *Issues on your clips* that are
  open, and *The close-out* as it stands for the person, with what a sign-off
  stands for. Without a meeting in progress the page says so. It reads itself
  again every half minute while on screen and says when its numbers were
  true; nothing on it compares one person with another, and its one button
  sits on the left of the footer because the kit's toasts land at the bottom
  right. The page it replaces was the old Home page's role dashboard, which
  counted the day's clips as *indexed*, asked a card of every copy, showed
  the meeting's workflow and a queue of the whole meeting's alerts to the
  person they were not for; a QA reviewer's Home was its issue workbench, and
  QA now lands on the Quality control page. With the page came the route
  `GET /dashboard/my-day`, the board's own row counted once, and the old
  role dashboards' routes are gone. Help gains two answers.
  *Quality control* (QA's Home, section 3: the review queue): the meeting chosen
  above (the one in progress by default) and what the server can truly say of
  how its clips are named. *The meeting in numbers*: Named, Complete, To look
  at and Brought in, with a bar of the named clips that lack nothing and a
  line for the rest (still to name, set aside, kept without a name; those
  whose person said no to filming). *To look at*: the named clips that lack
  something the form asks for, the newest first, each with what it lacks,
  with *Open Search and playback*. *What is missing*: the same by field,
  against the form as it stands. *Open issues*: what is still open on these
  clips by type. *By editor*, by name, and *By group*, by code, each with the
  share complete as a bar and a line saying the numbers are there so that
  help can be offered, not to rank. *The last seven days*: two lists of bars,
  the clips named and those to look at. A group leader reads their own
  editors; nothing is asked until the meetings are known; it reads itself
  again every half minute and says when its numbers were true. The page it
  replaces counted every clip, named or not, as *valid* (so it said 100% valid
  of a meeting in which nothing had been named), checked names against a
  date-and-camera convention nobody names by, ranked its editors by an error
  rate under *Needs training* and *Quality score*, and refused the coordinator
  its route. What *lacking* means is decided here: the form's required fields
  as they stand, on the records' own columns, since the old review of a file's
  name was written for a shape the form no longer writes. Not built, because
  the server has none: sample sets. With the page `GET /quality-control` was
  rebuilt, `needs-training` and `editor/{id}` went, and the four `/analytics`
  routes nobody read. Found while the page was looked at, and fixed in the
  kit: every table's headers stood centred over their cells, by the browser's
  own default for a header; they stand as their cells do, and the table's test
  holds it. Help gains an answer on where to see how the clips are named.

*Issues* (rebuilt 30 December 2026) is the review queue, one meeting at a time
(the one in progress by default): a tab for each standing — *Still standing*,
*Escalated*, *Resolved*, *Closed*, *All* — with what there is of each, counted
by the server whole; and the queue under it, the escalated first, then what is
waiting, then what is in hand, the most severe first among them and the newest
first among equals, each row saying the issue's code, the file, what is wrong
in words with its severity as a pill, its standing as a pill, whose clip it is
(the editor and the group's code) and who reported it and when, with *Open*.
*Severity* and *Type* narrow the list. *Open* brings one issue's facts: the
clip, the camera, the editor, the group, who reported it and when, what was
said, who has it in hand, who escalated it and why, who resolved it and what
was done; *Watch the clip* plays it through the shared player, which says the
server's own words when there is nothing to play yet. What is asked of the
reader follows the standing: an open issue offers *Acknowledge* (the primary
step), *Resolve…* and *Escalate…*; one seen or in hand *Resolve…* and
*Escalate…*; one escalated *Resolve…* only; one resolved or closed nothing,
and says so. *Resolve…* asks what was done and *Escalate…* asks why, each in
the same dialog; a step is answered by a toast, the queue is read again, and a
refusal is said in the server's own words. The page reads itself again every
half minute. The page it replaces read every meeting's issues at once and
never said which, was refused its steps for the coordinator, never showed QA a
resolved issue, and let a leader open another group's issue by its id. With
the page the server's list was rebuilt (`GET /issues` with the meeting, the
standing, the filters and the counts by standing), a report now tells the
editor whose clip it is and, when serious, their leaders, and an escalation is
kept on the issue (who, when, why) where before it lived only in a
notification and an audit row. The kit gains the shared player
(`ClipPlayer`, `src/pages/players/ClipPlayer.jsx`), which Search's own player
gives way to with the Search page. Found while the page was looked at, and
fixed: the dialog had two buttons named *Close*, the kit's own and the page's;
the kit's is enough. Help gains two answers (where to see the issues and what
to do about them; what to do when an issue is reported on your clip) and the
one on escalation says where the reason is kept.

*Search and playback* (rebuilt 30 December 2026) is one card — *Meeting*, *Find* (a
code, a file or a name), *Condition*, *Region* and *Issue*, with the rest behind
*More filters* (the age, the camera, the card, the editor, the group, the type
of issue, the days brought in from and to) — and the clips found as a table,
the best matches first and the newest among equals. **Since 31 December 2026**
*Find* asks as the person types: a quarter of a second after the typing stops,
from two letters (one letter is *Type at least two letters.* under the field, and
nothing is asked); the address is replaced rather than added to, so the way back
is not a letter at a time; what was found stays on screen while the next answer
is on its way; the words are marked where they are found, in the file and in the
person's name; the down arrow goes from the words to the clips and on through
them, and Escape comes back to the words; and when no clip has every word, the
people whose names come closest are listed under *No clip has every word. These
are the people whose names come closest.* A whole clip's code goes straight to
its clip. Until then nothing was asked until *Search* was pressed, two words
found nothing, and a misspelt name found nobody. On the server (03, section 7)
the words are indexed, so that finding a clip among 20,000 is a lookup: measured
at 24–47 ms a search, where the same searches took 49–107 ms before: the clip with its code and whose it is, who it is about, the
camera and the card, when it came in, and where it stands as pills (only on
the editor's computer, a preview being made, none could be made, removed;
open issues; flagged; still to name), with *Open*. The address carries the
search, so a search can be kept and shared and survives a reload; `?clip=`
opens one clip, which is how Quality control's rows and a notice come here;
and *Next* and *Previous* turn the page. *Open* brings the clip in the shared
player with its facts under it — whose it is, who it is about (for whoever
runs the meeting and QA; a group leader reads no value of a person), where it
stands (named, on the server, a copy on a disk, flagged) and the issues on it
with *Open in Issues*, which opens that issue — and what may be done: *Report
an issue…* (what is wrong, how serious, what was seen), *Flag for Broadcast*
(or taken off), *Copy the link* to the preview when the server gave one, and
*Download* for whoever runs the meeting, through the link the server signs.
The page it replaces sent a group leader's search into a server error, said
*No Backup* and showed an offline mark on every row (its answer never carried
either), never turned a page, ignored the age asked for, offered no way to
report an issue, and asked for its download a route that answered a path on
the server's disk as a link. With the page `GET /media/search` was rebuilt
(every filter honoured, a leader's scope in the query, rows that say what the
page shows), `GET /media/{id}` came for one clip by its code, and the two old
download routes went. Found while the page was looked at, and fixed: the
table was wider than its card at 1440, its *Open* out of view (the editor is
said under the clip now, six columns); the clip dialog ran past the screen,
its buttons below the fold — the kit's dialog now scrolls its body and keeps
its actions in view; and opening a clip asked the search again behind it.
Help gains an answer on finding a clip, and the one on reporting says where.

*The Media library* (rebuilt 30 December 2026) is the meeting's clips by where they
stand, for an administrator and the coordinator: the library in numbers (Clips, Named, On the
server, On a disk, Open issue, Flagged, Still to name, Removed), each counted by the server
whole, before anything is narrowed; a tab for each standing with its count, the removed a list
of their own with a line saying they are kept as a record alone; *Find within* the list; and
the same six-column table as Search and playback, with *Open* bringing the same clip: watched,
reported, flagged, copied or taken out. The address carries the meeting, the standing and the
page; it reads itself again every half minute. The page it replaces was a second search over
the same route under another name (*Media Search*), narrowing by a status of the first agent's
making that this server never writes (indexed, synced, backed up), and it read the old answer
whole — so, once the search was rebuilt the same day, it showed nothing. With the page
`GET /media/search` learned where a clip stands as a filter, and counts each standing. Found
while the page was looked at, and fixed: the numbers sat in a card within a card, and the eight
tabs ran past their row on a screen of 1280 (the words are shorter now). Help gains an answer on
where to see how the clips stand. Later the same day, with the rebuilt pages on a real server built
from the branch, the library's two standings were put on the rule the rest of the dashboard counts
by: *On a disk* is a copy on a disk in service (it had said 7 where the Backup page said 5, a
copy on a lost and on a retired disk included), and *Still to name* is a clip nobody has decided
on (it had counted a clip kept without a name and one set aside); a row now says its naming in
the design's four words, so that neither of those two is said to be still to name.

*The Storage forecast* (rebuilt 30 December 2026) is for whoever runs the meeting with the
storage team: the meeting's storage in numbers (brought in, copied at, the server's room, still to
copy, room on the disks, the disks in service), each with a line saying what it means; *Room for the
meeting*, the server and the disks in service as two bars with their sentences (how long the server
lasts at the rate of the last hour, by the board's own rule; how much room the disks hold against
what is left to copy, and whether it is enough or about how many more disks are needed); each disk
with its standing, what is on it, its room and when it is full at its own pace; the footage brought
in by day as bars; and by group by code and by editor by name, with the share on a disk, never to
rank. It reads itself again every half minute. The page it replaces read a route that had been a
server error since the registry of Phase 6 replaced the columns it counted, so it showed nothing;
its words ranked editors by a share; and the server refused the coordinator the menu sends there.
With the page `GET /storage` was rebuilt on the real columns (03, section 7), its disk detail and
alert check (read by nothing) are gone, and the Backup page's bytes-still-to-copy count a copy on a
lost disk as still to copy. Found while the page was looked at, and fixed: the hours were said as
bare numbers, and the six numbers wrapped on a screen of 1280 (three by two until the widest
screens). Help gains an answer on where to see whether there is room.

*Healing cases* (rebuilt 30 December 2026) is a person's testimony with the clips that show it and
the steps from recording to publication: the cases in numbers (cases, to confirm, confirmed,
published) counted whole; a tab for each standing; a meeting chosen, a code or a name found, a group
narrowed, all carried in the address; a six-column table with *Open*; and one dialog per case with
who, what happened, when, the group, the clips before and after to watch, the finding with who gave
it and what they saw, and the steps the standing and the role allow: a leader records and edits, a
group leader takes a case out, the administrator confirms with a finding (confirmed, partly, not
confirmed) and what was seen, and publishes. Testimony is personal data, read by leaders alone, as
the server's own rule says; the confirming step is therefore the administrator's, the only one who
may read a case and confirm it. The page it replaces showed *Verify* and *Publish* to a group leader
and the coordinator, whom the server refuses; read the active meeting alone; asked a search on every
keystroke; never turned a page; carried whole clip rows with their paths; and offered no finding, no
notes and no way to record the clips. With the page `GET /healing-cases` counts each standing whole
and says a case as the page needs it, the clips are given by their codes, and the statistics route is
gone (03, section 7). Found while the page was looked at, and fixed: the person's name and their line
ran together in the dialog, and so did the finding and who gave it; the page's test found that an
edited case could not be saved (the age came back a number and the form read it as text). Help gains
an answer on recording a testimony.

*The pages outside the navigation* (rebuilt 30 December 2026): *Ask for an account*, *Forgot
password* and *Choose a new password*, laid out as the Sign-in page is, through one shared layout
(the product's header, a narrow column, the title, a card with the question): each says before its
form what will come of it, names a refusal in the kit's voice under the field it is about or above
the form, and ends with a banner that says what happened and where to go, never a jump of its own.
*Ask for an account* asks the server first whether asking is open and whether the account will
wait, so that nobody fills a form that cannot succeed, and reads an invitation link before the
form, so that an old link is said to be one at once and the page says what the link invites to.
The pages they replace were the first agent's: hand-styled, showing their form whether or not
asking was open, saying "Request failed with status code 422" for a taken address, and jumping to
the sign-in page three seconds after a password was changed. Found with the pages: the server kept
an address as typed while sign-in compares without regard to case, so one address could be two
accounts (fixed in the server, with a test); and, in the kit, a notice with an action squeezed its
sentence to a word a line in a narrow column (the notice now wraps its action under its words).
Found later (31 December 2026) with these pages on a real server built from the branch: the
letters these pages count on had never left a server built from this branch. Every test stood in
for the mail service; in it the letters were built all together, so the first key another letter
wanted threw, and under that it was written against a library the project never had, so that with
a post named every letter was an error too. *Ask for an account* wrote the person's row and then
showed them an error; an approval or a refusal stood and the administrator saw an error; a
forgotten password failed. The letters are built one at a time from what each caller passes, they
go by the mailer Laravel brings, a letter that cannot be built or sent never fails the ask it
follows, and each carries its words alone beside its page (03, *Settings*). The invitation by
mail, which the page that *Approvals* replaces offered, is gone from the server. The letters
wear the design's own look, read from the tokens file as the dashboard and the agent window
read it (section 4): the kit's mark and the server's name, ink, the one action in primary,
the note in primary soft, a card as the kit draws one; in tables, which a mail program that
draws nothing else still shows. Seen in a browser at 1280 and at 390. Found
next (31 December 2026), reading the install's defaults: every install keeps
`LOG_LEVEL=error`, and the line for a server with no mail set was a warning, so
such a server dropped every letter with nothing in its log while *Approvals*
said *they are mailed* and the forgotten-password page said *look for a message*.
The line is an error now, and the answers say whether mail is set and whether the
letter left; *Approvals* says so before a decision and after it, and the
forgotten-password page says that the server has no mail and to ask an
administrator. The letters' words are the pages' own too since that day, saying
only what the server knows, in the roles the dashboard names (*Choose a new
password*, *We have your ask for an account*, *Your account is ready*, *About
your ask for an account*, *A test letter*), and each subject is its title and
the server's name from Settings, where until then every subject said *Gate 1
System* whatever the administrator had named the server.

**Order** (a page is rebuilt when its phase touches it; no page is restyled twice)

| Phase | What becomes visible |
|---|---|
| 1 | Tokens, base components, the dashboard's layout and navigation per role, sign-in and the error pages. The whole dashboard takes on the new look. |
| 2 | The agent: first run, Today, Sync, Settings, signed out. |
| 3 | Tagging. |
| 4 | Meeting headline, boards, exceptions, close-out; Users, Groups, Shifts and Approvals on the base components. |
| 5 | Broadcast library. |
| 6 | Storage and coverage. |
| 7 | Remaining administration pages; screenshot checks for all key screens. |

## 12. Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| D-13 | Languages. | **Decided on 27 December 2026: English only.** No second language is planned. |
| D-14 | The mascot. | Keep it as the quiet companion of rule 9, off by default on shared computers and switchable in Settings. |
| D-15 | Does an editor see their group's board? | No. An editor sees their own numbers. Group comparison is for leaders. |
| D-16 | Thanks between leaders and editors. | Build it in Phase 4. It is small and it is the one social feature that carries no pressure. |
| D-17 | Dark mode. | Not before Phase 7, and only if a pilot user asks for it. |
| D-18 | The days before a closed meeting may be archived (6.6). | 30 by default, as the policy stands now; an administrator changes it on Data protection. A meeting may be archived only when every kept clip is on a disk in service and no copy is left on a computer, whatever the days. |
| D-19 | The clips nobody kept (6.4). | Cleaned from the editors' computers by default (`cleanup.unkept`, on), since they have no copy anywhere by design and the meeting is closed; an administrator switches it off on Data protection. |
| D-20 | Where a cleaned copy waits (6.4). | In a managed folder, *Gate 1 Trash* under the working folder, not the system's trash: the move is instant, a purge is provable to the server, and a copy can be put back when a disk is lost. |
| D-21 | The server's framework is past its security fixes (06, section 7.2). | Laravel 10 stopped receiving fixes in February 2025; on 29 December 2026 it carries 41 advisories, of which four name a path Gate 1 uses and are closed by controls of Gate 1's own. **Taken while implementing:** stay on Laravel 10 for this release, with every dependency at the latest within its major, the advisories listed by id so anything new fails CI, and the four paths closed here. **The owner decides when:** the move to Laravel 12 or 13 is a release of its own (the kernel and the exception handler move into `bootstrap/app.php`; new migrations), to be made before the first real footage if the owner prefers that. |
| D-22 | The agent's Electron (06, section 7.2). | Electron 35.7.5 has advisories fixed only in 45.8.2. **Taken while implementing:** not moved now; the agent talks to the pinned server only and renders no page of the internet. **The owner decides when:** the move is ten majors and cannot be verified without the three systems of AT-03. |
| D-24 | Who sees the list of accounts. | The server keeps it to administrators (`GET /users`). A group leader, a QA lead and a backup lead make invitations and add many at once for the roles they may give, and see no list; until 29 December 2026 the page asked them for it and failed. **Waiting for the owner:** whether a group leader sees the accounts of their own groups (a route of its own is needed; the list carries every account's standing and roles). |
| D-25 | Who adds and removes a group's members. | The server lets only an administrator, in *Groups*. The group leaders' manual said it was the leader's, with the *Users* page, which was never so; the manual and Help now say what the server does. **Waiting for the owner:** whether a group leader may add and remove the members of their own groups. The reading side was closed on 29 December 2026: a leader reads their own groups only, and a change of leader gives the leading role. |
| D-23 | Whether the repository is public (06, S-7). | The plan said private; it is public on 29 December 2026. Its whole history was checked and holds no secret, no key and no database copy. **Waiting for the owner:** make it private, or keep it public knowing that the architecture and the security controls are readable by anyone. |
| D-27 | A person refused. | The address stays taken, so the person cannot ask again with it; the server's way back is an administrator's `reactivate`, which no page offers. **Waiting for the owner:** whether a refusal may be taken back in *Users* (the account becomes an approved editor again), and whether a refused address is set free after so many days. |
| D-26 | Correcting a card's camera. | A card is given its camera's number when a computer first reports it (what the app sent, else the digits at the end of the card's name), and nobody can change it after: an editor whose card shows the wrong camera cannot fix it. The coordinator's manual said it was done in *Cameras*, by a binding that nothing on the server reads; the manual and Help now say what is true, to name each card for its camera. **Waiting for the owner:** whether an administrator may correct a card's number in *Cameras* before its clips are named, the clips already named keeping the number they were given. |
| D-28 | Who confirms a testimony. | The server's reading rule says testimony is personal data and leaders alone read it (`PersonalDataAccessTest`); its verify route lets QA and the QA lead confirm a case by its id all the same, though they may read none. No page ever offered QA that step. Since 30 December 2026 the Healing cases page gives confirming to the administrator, the only one who may both read and confirm, as the old page did in practice. **Waiting for the owner:** whether confirming is QA's (then QA must be allowed to read a case, which the reading rule forbids today) or the administrator's alone (then the verify route should refuse QA, and the two rules agree). |
| D-29 | Sample sets. | The navigation's Review group names a screen *Sample sets*, and nothing else in the design, the server, the API or a manual says what a sample set is: there is no table, no route and no rule to build on, so no page was made for it. **Waiting for the owner:** what a sample set is for (a set of clips drawn for QA to look at? a set offered to Broadcast?), and then it is built as its own slice with the server first. |
| D-30 | Addresses in upper case. | An address asked for before 30 December 2026 is kept in the table as it was typed, some with capital letters; since then the server keeps an address in lower case, and one address is one account whatever its case. Nothing is broken: the sign-in and the check for a taken address compare without regard to case, so an address kept in upper case is found and cannot be asked for twice. **Waiting for the owner:** whether the addresses already in the table are put in lower case once, by a migration that changes rows of the owners' data as the release is brought (it would stop if two rows differed only in case, rather than merge them). Until then they stay as typed. |
| D-31 | The earlier agent's routes. | Eleven routes are named by no page and no agent now (every route against every path the dashboard and the agent name, 31 December 2026): the earlier agent's (`/agent/register`, `/agent/heartbeat`, `/agent/config`, `/agent/sd-card`, `/agent/sd-card/bind`), the earlier shift session's (`/session`, `/session/start`, `/session/{id}`, `/session/{id}/end`, `/session/{id}/progress`), and the mobile app's `/auth/fcm-token` (the frozen app's notifications). Nothing is broken by their staying; they are the last of the earlier agent on the server, and its comment already says they stay until it is retired. **Waiting for the owner:** say when the earlier app is off every computer, and the ten go in one slice with their tests; `/auth/fcm-token` stays as long as the mobile app is in use. |
| D-32 | The NAS against the plan's requirements (06, section 2). | The venue's NAS, looked at read-only on 31 December 2026, is a Synology DS723+: 2 cores (4 threads), 16 GB, one 1 GbE link, one volume of 5.7 TB, no NVMe fitted. The plan asks 4 cores, 10GbE or two bonded ports, and a separate volume for the database and the landing folder. **Taken while implementing:** the install kit is made for it (Container Manager, SSH, ports 8080 and 8443 beside DSM's, every folder on `/volume1`, the rehearsal through the image's tools), so it can be installed and the load drill (AT-19) can measure it. **The owner decides:** whether the DS723+ is the server of the first meeting with fewer upload slots and a meeting's footage of a few terabytes, or whether a four-core model, a second network link or an NVMe volume is bought for it; the drill's numbers on this machine are what the decision should rest on. |

## 13. Acceptance criteria

| # | Criterion | Checked by |
|---|---|---|
| UX-1 | Every screen has one filled button and it is the next action | Review checklist per screen |
| UX-2 | Every screen has all nine states of section 9 | Component tests and review |
| UX-3 | Contrast of every text and status pair reaches 4.5 : 1 | Automated test in CI |
| UX-4 | Every task in a role's row of section 3 can be completed with the keyboard alone | Manual test in each phase's review |
| UX-5 | Each role lands on its own home screen and sees only its groups | Test on sign-in per role |
| UX-6 | A number on a screen always says when it was true | Review checklist |
| UX-7 | No screen shows a score, streak or ranking between people | Review checklist |
| UX-8 | Sign-in to first useful screen within 3 s on the venue network | Measured in Phase 7 |
| UX-9 | The Gallery page shows every component in every state | Test that fails when a component is missing |
| UX-10 | Five pilot users per role complete the tasks of section 3 without help | UAT in Phase 7 |
