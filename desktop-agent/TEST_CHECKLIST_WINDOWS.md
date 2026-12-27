# Gate 1 Agent — checking an installer by hand

CI builds the installers on every push; none has been installed on a machine by hand yet. Each
cell of the hardware matrix is run with the checklist in `HARDWARE-MATRIX.md`. This is what that
checklist leaves out: the install itself, and the screens that come before any card.

Write down, for each line, what was seen. A line that cannot be checked is written as such.

## 1. Install

- [ ] The installer opens. It is unsigned: the installers page of the server says how, for this system.
- [ ] Gate 1 is in the start menu (Windows), in Applications (macOS) or in the applications menu (Linux).
- [ ] Gate 1 starts at sign-in (Settings shows the box ticked). Untick it, sign out and in: it does not start.
- [ ] With Gate 1 running, starting it again brings the window forward and starts nothing second.

## 2. The first run (a fresh install)

- [ ] "Welcome to Gate 1", with the version.
- [ ] *Server*: the address of the NAS. A wrong address is said so. One certified by Gate 1's own
      authority shows its fingerprint to compare; "Trust this server" goes on.
- [ ] *Sign in*: a wrong password is refused in the agent's own words; the right one goes on.
- [ ] *Folder*: the folder is looked at as the screen opens; what is the matter with it is said
      plainly; a folder that is not there can be made from the screen.
- [ ] *This computer*: its name, and *Join*. "Waiting for an administrator" until one lets it in;
      then Today, with the meeting's name.
- [ ] In the server's access log, the first request from this computer is the check of the address:
      nothing was sent before that.

## 3. Signed out, and no server

- [ ] Settings → *Sign out*: the window says why and shows the form; there is no way around until
      signed in again.
- [ ] With the server stopped: the header says "Waiting for the server", and Today says so once.
      A copy under way goes on. With the server back, what it had to hear arrives (Sync shows nothing waiting).

## 4. A card, end to end (the short form of the matrix checklist)

- [ ] A card nobody has named: "This card has no name yet". Name it as its label says; the camera
      number is read from the end of the name.
- [ ] "SD-xxx is in", with how many clips, how big, and how long. *Copy all*: how far, how fast,
      how long is left; *Pause* and *Stop* do what they say.
- [ ] The card taken out during the copy: "SD-xxx was taken out". Put back: the copy goes on by itself.
- [ ] Every clip verified: "SD-xxx can go back to the camera". *Clear card* asks first; "Keep the
      clips" changes nothing; *Clear card* again: "You can now remove SD-xxx."
- [ ] The card, back in the camera, opens and records as before.
