# The hardware matrix — how to run it

Plan slice 2.7 (`docs/upgrade/07-delivery-plan.md`, section 9): **three systems × three card
types × two readers**; speed measurements; the camera accepts a cleared card. Until this has
been run on real machines, the agent's card work is proven only on folders of its own and on
one real FAT volume on a Mac. The table at the end is filled in as cells are run.

Everything here touches real footage only as the checklist says. **Do not run it on a card
with footage that is not backed up elsewhere.** Use cards recorded for the purpose.

## What to gather

| | What | Why |
|---|---|---|
| Machines | Windows 10 or 11 (64-bit), macOS on Apple Silicon or Intel, Ubuntu 22.04 or 24.04 | The three systems the agent is built for (04, section 13) |
| Cards | An SD card UHS-I in FAT32 with a `DCIM` folder; an SD card UHS-II in exFAT with `AVCHD`/`PRIVATE`; a CFexpress Type B in exFAT with an `MXF` or `BPAV` folder, all with real recordings of a few GB each | The three ways cameras lay out a card (04, section 4) |
| Readers | A USB 2.0 reader (or a front-panel port) and a USB 3.x / UHS-II reader | The reader is the usual cause of slow copies (04, section 5.1) |
| A camera | One that takes each kind of card | A card the agent cleared must still work in the camera (A-5) |
| The server | A Gate 1 server the agent can reach, with an active meeting and an administrator account | Nothing can be copied without the server naming the clips |

## Before each machine

1. Install the agent from the server's installers page (`https://<server>/installers/`), or
   run it from a checkout (`npm run dev`). Note the version.
2. Complete the first run. The folder for copies should be on the machine's own SSD.
3. Record what the machine says of its drives, with **no card** in the reader, then **with
   each card** in each reader:

   ```bash
   node scripts/record-drives.mjs --label SD-014
   ```

   The recording goes to `recorded/` (not committed) and prints what the agent would make of
   it. Each recording that shows a card is turned into a fixture of `drives.test.ts`
   (`src/core/__tests__/fixtures/`): copy the file there under a name that says what it is
   (`windows-sd-uhsi-usb2.json`), and add a test that reads it as the others do. The
   recordings replace the fixtures written from documented shapes, which say so in `$note`.

## Each cell (machine × card × reader)

Put the card in the reader and go down the list. Write the measured numbers in the table.

| # | Step | What should happen | Criterion |
|---|---|---|---|
| 1 | Insert the card | The agent names it as a camera card and asks the server about it; an unknown card is offered a name | 04, section 4 |
| 2 | The popup | It shows how many clips, how many bytes, and an estimate (none the first time on a card) | 04, section 5.3 |
| 3 | Copy all | The copy runs; the window stays responsive throughout (menus, switching pages) | A-2 |
| 4 | The speed | Note `rateBytesPerSecond` from `ingest:status` (or `copy-rates.json` in the user data folder) and the total time | see the rates below |
| 5 | Take the card out after about a third | The session pauses within two seconds; no `.part` file is left; the server shows the session paused | A-3 |
| 6 | Put it back in | The session resumes by itself with the files that remain, and nothing is copied twice: the count of files on the computer equals the count on the card | A-3 |
| 7 | The end | Every clip is verified; the server shows the session completed and the card `copied` | 03, section 4 |
| 8 | The clear prompt | It appears only when every check passes; a card with one failed file is never offered (try a card with a file made unreadable with `chmod 000`) | A-4 |
| 9 | Clear | The files are deleted one by one, with their sidecars; folders stay; the report lists every file | 04, section 6 |
| 10 | Back in the camera | The card opens in the camera, its folder structure is intact, and it records a new clip that the agent then copies as a new clip (not as one brought in before) | A-5 |
| 11 | The server off (once per machine) | Copy, verify and clear are refused or wait as the agent says; with the server back, the reports arrive in order and nothing is duplicated | A-9 |

The rates to expect (04, section 5.1), for a 58 GB card:

| Reader and card | Expected | Time |
|---|---|---|
| USB 2.0 reader, any card | about 30–35 MB/s | about 28 minutes |
| USB 3.x reader, UHS-I card | 40–100 MB/s, the card's own limit | 10–12 minutes |
| USB 3.x reader, UHS-II card | 200–280 MB/s | about 4 minutes |
| Any reader, CFexpress Type B | the reader's limit | 4 minutes or less |

A rate far below the expected one names the reader, not the agent: note which port was used.

## Results

Fill one row per cell. "—" until run.

| Machine | Card | Reader | Card seen as a card | Rate (MB/s) | Time | Pull and resume | Clear | Camera accepts | Recording made a fixture |
|---|---|---|---|---|---|---|---|---|---|
| Windows 11 | SD UHS-I | USB 2.0 | — | — | — | — | — | — | — |
| Windows 11 | SD UHS-I | USB 3.x | — | — | — | — | — | — | — |
| Windows 11 | SD UHS-II | USB 3.x / UHS-II | — | — | — | — | — | — | — |
| Windows 11 | CFexpress B | its reader | — | — | — | — | — | — | — |
| macOS (Apple Silicon) | SD UHS-I | built-in slot | — | — | — | — | — | — | — |
| macOS (Apple Silicon) | SD UHS-II | USB 3.x / UHS-II | — | — | — | — | — | — | — |
| macOS (Apple Silicon) | CFexpress B | its reader | — | — | — | — | — | — | — |
| Ubuntu 24.04 | SD UHS-I | USB 2.0 | — | — | — | — | — | — | — |
| Ubuntu 24.04 | SD UHS-I | USB 3.x | — | — | — | — | — | — | — |
| Ubuntu 24.04 | SD UHS-II | USB 3.x / UHS-II | — | — | — | — | — | — | — |

What has been run so far: one real FAT32 volume made with `hdiutil` on a Mac, read by the
macOS reader and recorded as a fixture. No card has been in a reader during development.
