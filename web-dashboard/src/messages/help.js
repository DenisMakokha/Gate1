// The Help page: how Gate 1 works, in the questions people ask. Every answer says what the server
// does, not what it would be nice if it did; the manuals in docs/ say the same at length (7.3).
export default {
  title: 'Help',
  lead: 'How Gate 1 works, in the questions people ask. The rules here are the server’s: each one is enforced, and the page you are on says when it refuses.',

  search: {
    label: 'Find an answer',
    placeholder: 'Type a word: card, disk, clear, archive, sign-off…',
  },
  countOne: '1 answer',
  count: '{n} answers',
  nothing: {
    title: 'No answer has that word',
    text: 'Try another word, or ask your group leader.',
  },

  categories: [
    {
      name: 'Starting',
      questions: [
        { q: 'How do I start the app for computers?', a: 'Install it from the server’s welcome page (Get the app for your computer). The first start shows a fingerprint: compare it, letter by letter, with the one on the welcome page. If it differs, stop and tell your group leader. Then sign in with your account.' },
        { q: 'How does a computer join, and who lets it in?', a: 'Someone signs in to the app on the computer, and it asks the server to join under their account. While the switch on the Devices page, Let it in at once, is on, it is in from that moment; turned off, it waits on that page until an administrator lets it in, and until then it can touch nothing. A withdrawn computer is refused everywhere until an administrator lets it back in. Each decision is in Audit.' },
        { q: 'What screens does the app have?', a: 'Today: your numbers for the meeting and what the server told you. Sync: your uploads, and the backup disk when the backup team’s round is at your desk. Tagging: naming the clips, in its own window. Issues: what could not be copied, and what you reported. Settings: the server’s address and where the working folder is.' },
        { q: 'Where do I see my own numbers?', a: 'On the app’s Today, and on the dashboard’s Home page, My day: Loaded, Named, Still to name and On server, counted by the server exactly as your group leader’s board counts them, so what you see and what they say agree. The page also says what asks for you, in words with what to do about it; your card; your shift; your computer; the issues open on your clips; and the close-out as it stands for you. It reads itself again every half minute while it is open, and it never compares you with anyone.' },
        { q: 'What are the roles?', a: 'Editor: brings footage in and names it. Group leader: sees their own groups, nudges, signs off. Team lead (the coordinator): runs the meeting, closes it. QA and QA lead: review and issues. Backup lead and backup: the second copy on disks. Broadcast: takes clips out. Administrator: accounts, the naming form, and every switch on Data protection.' },
        { q: 'How do I join a group?', a: 'An administrator adds you in Groups, on the group’s page. An invitation, or many at once, can put you in a group from the start. You cannot join one yourself.' },
        { q: 'How does a meeting start?', a: 'An administrator or the coordinator makes it in Events ahead of the day and starts it on the day. One meeting is in progress at a time: the editors’ apps name clips for it. Starting a second while another is in progress marks that one completed; the page says which one, and how its close-out stands, before you decide.' },
        { q: 'How do I say who is on when?', a: 'In Shifts, a day at a time: add a shift with who, their group, the day and the hours. A person is never put in two places at once, and the page says who is already on. A shift still to come can be changed or removed; one that has begun stays. Everyone marks themselves arrived or left from their own Home page; an administrator and the coordinator can mark a person too, and a group leader does all of it for their own groups.' },
        { q: 'How do I say I have arrived or left?', a: 'On the dashboard’s Home page, under Your shift: I have arrived when you start and I have left when you finish. The server records both, with the time, and your group leader and the coordinator see them on Shifts; they can mark you too. Until 30 December 2026 no page offered it.' },
        { q: 'Where do I see what needs a person now?', a: 'In the Operations center, on Attention: what the server found in the last day, the serious first, read again every half minute. Cards shows every card of the meeting and how it stands; The second copy, how much is on disks; Productivity, how the day goes. An administrator, the coordinator and a group leader have the page, and a group leader sees their own editors’ rows. Open Oversight at the top goes to the board, where the people are.' },
        { q: 'Where do I see what happened today?', a: 'In Activity: one day of the meeting in words, the newest first, with every card’s movements, every shift, every issue and the meeting’s own steps, each with who did it. Choose the day and what to show. Nothing is written for the page: it is read from the server’s own records. A group leader sees their own groups’ rows; every change in detail is in Audit, for administrators.' },
        { q: 'How do I take a list away as a file?', a: 'In Reports, under Take a list away: each is made when you ask for it, as a CSV file a spreadsheet opens, for the meeting chosen above. You are offered the lists of the pages you read: an administrator takes everything, the coordinator the clips, the issues, the cases and the editors, a group leader the issues and cases of their groups and their editors. The same page shows the day and the meeting in numbers.' },
        { q: 'Where do I see how the day is going?', a: 'In Analytics, on Planning: the clips waiting to be copied, those waiting for a disk, the pace of the last four hours, whether there are few or many hands, and, at this pace, when the waiting work is done. The other parts show the last seven days, each group and editor, and what went wrong. Editors are listed by name: the numbers say who has much on their plate, so that work can be moved; they are not a ranking.' },
        { q: 'What becomes of an account someone asked for?', a: 'While the switch in Settings is on, it waits in Approvals: an administrator or the coordinator approves it into a group, as an editor, or refuses it with a reason; a group leader does so for the people of their own groups. The server mails the person either way. While the switch is off, they can sign in at once.' },
        { q: 'When is a meeting completed, and when archived?', a: 'Mark it completed in Events once its close-out is done in Close-out; it can be started again. An administrator archives it from Data protection, when every kept clip is on a disk in service and no copy is left on a computer. An archived meeting is a record and is never started again.' },
      ],
    },
    {
      name: 'Cards and clearing',
      questions: [
        { q: 'When may a card be cleared?', a: 'Only when every clip on it is safe on your computer and the server agrees: no copy under way on the card, the card known to the server, every clip with a verified copy that may be cleared from there. The app checks its side too, and asks everything again just before the first file goes.' },
        { q: 'Why is the app refusing to clear a card?', a: 'The app says which reason stands. “Clearing cards is switched off” means an administrator switched it off for everyone; nothing you can do changes that, and you keep the card until it is on again. Other reasons: a copy is under way, a clip is not held here, the server cannot be reached.' },
        { q: 'May I delete files from a card myself?', a: 'No. Clear it only through the app. A card cleared by hand is asked for by name at the close, and the server will not know what became of it.' },
        { q: 'I pulled a card out during the copy.', a: 'Put it back in. The copy goes on from where it was; nothing is copied twice.' },
        { q: 'How does a card know its camera?', a: 'By its number. The app sends the number with a card the first time it sees it, or reads it from the card’s name: SD-014 is camera 14’s card. The number cannot be corrected afterwards, so name each card for its camera. Cameras shows each camera of the meeting with the cards seen in it.' },
      ],
    },
    {
      name: 'Naming clips',
      questions: [
        { q: 'How is a clip named?', a: 'In Tagging, through the form an administrator set: by default the full name, the age, the condition, the region, and whether the person agreed to be filmed. The file is renamed from the form by a template; you never type the file name.' },
        { q: 'I made a mistake in a saved clip.', a: 'Go Back to it and save again. The second save is a revision; the first stays in the record. After the meeting closes a clip is no longer yours to change.' },
        { q: 'What if a clip cannot be used?', a: 'Set it aside, with a reason from the list. It is not uploaded, and it counts as decided.' },
        { q: 'Where are the person’s details kept?', a: 'In the record and in the file’s name, and nowhere else: not in the server’s logs, not in a notification. That is tested.' },
      ],
    },
    {
      name: 'Uploads',
      questions: [
        { q: 'Which clips are uploaded?', a: 'Only clips with a name, and only after they are named. The app uploads by itself, two at a time.' },
        { q: 'The server restarted during an upload.', a: 'Nothing is lost and nothing is sent twice: the upload continues from the bytes the server has. When the server is busy it gives the app a place in its queue and a time, and the clip waits there.' },
        { q: 'What does “Waiting for the server” mean on Today?', a: 'Reports that have not reached the server yet. They go when it answers.' },
      ],
    },
    {
      name: 'The second copy',
      questions: [
        { q: 'How are backups made?', a: 'The first copy of a clip is the server, as soon as it is named. The second is made at your desk by the app, onto the backup team’s registered disks, a round at a time.' },
        { q: 'Why does Today ask me to mark a disk?', a: 'A backup disk is plugged in that the server has not seen at your desk. Mark it on Sync with the code the backup team gave, so the server knows which disk is where and sends the round’s clips to it.' },
        { q: 'What does it mean that a copy is verified?', a: 'The app read the copy back from the disk and compared it with the server’s own fingerprint of the clip. A copy counts only when the two match.' },
        { q: 'A backup disk was lost.', a: 'The backup team marks it lost: its copies count for nothing until it is found and read back, and the editors concerned are given another disk. Until then those clips wait on their computers; nothing is cleaned.' },
      ],
    },
    {
      name: 'The close of the meeting',
      questions: [
        { q: 'What is a sign-off?', a: 'A group leader’s word that every clip of their editors is named or set aside, every named clip is on the server, and every kept clip is on a backup disk with the server’s hash. The coordinator signs off what a leader did not.' },
        { q: 'An editor cannot finish before the close.', a: 'An administrator exempts them, with a reason, and the exemption is recorded. The close is refused while any reason stands, and the page says which.' },
        { q: 'What happens to the clips on my computer after the meeting?', a: 'The server’s plan, set by the administrators on Data protection, cleans them: a clip somebody kept leaves your computer only when it is on the server and on a backup disk in service. It goes to Gate 1 Trash first and is purged some days later; do not empty that folder by hand.' },
        { q: 'What is archiving a meeting?', a: 'A record, taken by an administrator when every kept clip is on a disk in service and no copy is left on a computer: the masters then leave the server by the backup team’s hands, and the disks are the only copy. Nothing moves from the page.' },
      ],
    },
    {
      name: 'Data protection',
      questions: [
        { q: 'Who switches clearing off, and why?', a: 'An administrator, on Data protection. From then on no card is cleared at any computer, and every device is told. It is for when something is wrong with the footage or the cards and nothing should go on until it is understood.' },
        { q: 'How does footage leave the server?', a: 'Only by a removal request: an administrator asks with a reason for clips by id or tag, the server reads them back first, and a second administrator approves, never the same person. Its copies on computers go at once; its copies on disks are erased when each disk is next plugged in at a desk.' },
        { q: 'Can I change the cleanup policy or the retention days?', a: 'Only an administrator. A coordinator and the backup team read them.' },
        { q: 'Can the record be changed?', a: 'No. Each entry carries the hash of the one before it, and the database refuses any change to a row. An administrator can check the whole record from Audit at any time; the check itself is written to the record.' },
      ],
    },
    {
      name: 'Broadcast',
      questions: [
        { q: 'Where do I find the clips I may broadcast?', a: 'In the Broadcast library: the meeting’s named clips that are on the server, showing only the fields a broadcast may see. Search by a name, a clip code, a condition or a region.' },
        { q: 'How do I take clips?', a: 'Tick Select on the clips and choose Download selected, or take the whole flagged queue with Download all flagged. Each comes from the server as a file, with a list of what was taken and its checksum.' },
        { q: 'What does Flagged mean?', a: 'A member of the staff flagged the clip for you: one they think should go out. Flagged clips are listed first. Only the staff can flag or unflag; tell them what you need.' },
        { q: 'Why is a clip missing from the library?', a: 'The library shows only clips that have a name, have reached the server, and whose person agreed to be filmed. A clip whose person said no is never there.' },
      ],
    },
    {
      name: 'Review and issues',
      questions: [
        { q: 'Where do I see how the meeting’s clips are named?', a: 'In Quality control, which is also QA’s Home page: how many clips are named, complete and to look at, counted by the server against the form the administrators set; the clips to look at, the newest first, each with what it lacks; what is missing by field; the editors by name and the groups by code, never ranked; the last seven days; and the open issues by type. A clip named before a field became required is counted until the editor saves it again. A group leader reads their own editors only.' },
        { q: 'Where do I see the issues on the clips, and what do I do about them?', a: 'In Issues: one meeting at a time, by standing (Still standing, Escalated, Resolved, Closed, All), with how many there are of each, the escalated first. Open an issue to read whose clip it is, what was said, and who escalated it and why; watch the clip; then Acknowledge it (you have seen it), Resolve it with what was done, or Escalate it with your reason. A group leader reads their own editors’ issues only.' },
        { q: 'How do I get an account?', a: 'An administrator or your group leader sends you an invitation link, which makes your account ready at once. Or, where asking is open, choose Ask for one on the sign-in page: your ask waits for an administrator’s approval, and you get an email when it is ready.' },
        { q: 'I forgot my password. What do I do?', a: 'Choose Forgot password? on the sign-in page and give your email. If the account exists, an email brings a link to choose a new password; the link works once, for an hour. Nothing came? Check the spam folder, then ask your administrator whether email is set up on the server.' },
        { q: 'How do I record a person’s testimony?', a: 'In Healing cases (an administrator, the coordinator and group leaders): Record a case… under the meeting and the group, with the person, what happened, when, and the clips before and after by their codes. An administrator then confirms it with a finding and publishes it. Testimony is personal data: leaders alone read this page.' },
        { q: 'Where do I see whether the server and the disks have room for the meeting’s footage?', a: 'In Storage forecast (an administrator, the coordinator and the backup team): what the meeting has brought in and how fast it is being copied, the server’s room and how long it lasts, each disk’s room and when it is full, whether the disks in service can hold what is still to copy and about how many more are needed, and whose footage it is by group and by editor. It reads itself again every half minute.' },
        { q: 'Where do I see how the meeting’s clips stand?', a: 'In the Media library (an administrator and the coordinator): the clips by where they stand, counted (named, on the server, on a backup disk, with an open issue, flagged, still to name, removed), a tab for each, and each clip opened as in Search and playback. It reads itself again every half minute.' },
        { q: 'How do I find a clip?', a: 'In Search and playback: type a code, a file or a name in Find, or narrow by condition, region or an issue; More filters adds the age, the camera, the card, the editor, the group and the days brought in. Open a clip to watch it and to report, flag or take it out. The address carries your search, so you can keep it or share it. A group leader finds their own editors’ clips only.' },
        { q: 'How do I report an issue with a clip?', a: 'In Search and playback, open the clip and choose Report an issue…: say what is wrong, how serious it is and what you saw. It goes to the Issues page, and the editor whose clip it is is told (their group leader too when it is serious). You can also report from the editor’s app.' },
        { q: 'I was told that an issue was reported on my clip. What do I do?', a: 'Your Home page lists the issues still open on your clips. Put the clip right in the editor’s app, and the issue is resolved on the reviewer’s Issues page.' },
        { q: 'What happens when an issue is escalated?', a: 'Its status becomes escalated, your reason stays on the issue for whoever opens it, and the coordinator and the administrators are told at once in their notifications: once, while the issue stays escalated. QA, group leaders, the coordinator and administrators may escalate.' },
        { q: 'How long does a stream link last?', a: 'Ten minutes. It is signed by the server and stops working after that, by design. Ask for the clip again when you need it.' },
      ],
    },
  ],

  guides: {
    title: 'The manuals',
    text: 'Each role has a manual that says the same at length, with the quick reference card at the end. Ask an administrator for the one that is yours.',
    items: [
      { title: 'Editors', text: 'The app, the card, naming, uploads, the disk at your desk, the close.' },
      { title: 'Group leaders', text: 'Your groups’ board, nudges, alerts, the sign-off.' },
      { title: 'The coordinator', text: 'Running the meeting, the close, what needs an administrator.' },
      { title: 'The backup team', text: 'The disks, the rounds, marking at a desk, lost and found, archiving.' },
      { title: 'QA', text: 'Quality control, issues, search and playback, flagging.' },
      { title: 'Administrators', text: 'Accounts, the naming form, Data protection, the record.' },
    ],
  },

  support: {
    title: 'Still stuck?',
    text: 'Your group leader first, then the coordinator. For the server itself — installing, upgrading, copies of the database — the operator’s book is DEPLOYMENT_GUIDE.md in the repository.',
  },
};
