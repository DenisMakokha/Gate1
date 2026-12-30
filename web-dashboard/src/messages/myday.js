// Everything the editor's Home page says (docs/upgrade/08-design-system-and-ux.md, section 3:
// *My day*): their own numbers as the board counts them, what asks for them, their card, their
// shift, the issues open on their clips and the close-out. Nothing here compares one person with
// another, and every number is the server's own.
export default {
  title: 'My day',
  lead: 'Your numbers in {name}, counted by the server from the records, and what asks for you.',
  noMeeting: {
    title: 'No meeting is in progress',
    text: 'Your numbers appear here when a meeting is started; the app for computers counts the same ones. Until then there is nothing to do here.',
  },
  loadFailed: 'Your day could not be read.',
  shiftsFailed: 'Your shift could not be read.',
  retry: 'Try again',
  readAgain: 'Read again',
  trueAt: 'True at {when}',
  live: 'Read again every half minute while this page is on screen.',

  numbers: 'Your numbers',
  numbersLead: 'Everything you have brought in since the meeting began.',
  loaded: 'Loaded',
  renamed: 'Named',
  undecided: 'Still to name',
  onNas: 'On server',
  decided: '{named} of {decided} named or set aside',
  decidedDone: 'Every clip you brought in is named or set aside.',
  decidedNone: 'Nothing has been brought in yet.',

  computer: {
    title: 'Your computer',
    online: 'The app is open and was heard from just now.',
    stale: 'The app was last heard from {when}.',
    off: 'The app has not been heard from today.',
    never: 'No computer has reported for you in this meeting.',
    free: '{free} free',
    lockOn: 'locked',
    lockOff: 'not locked',
    ssd: 'Solid-state disk',
    hdd: 'Hard disk',
    other: 'Disk',
  },

  act: {
    title: 'What asks for you',
    now: 'Needs attention now',
    look: 'To look at',
    one: 'One thing to look at.',
    many: '{count} things to look at, the most serious first.',
    none: 'Nothing asks for you now. Keep going as you are.',
  },
  alerts: {
    deleted_locally: {
      name: 'A clip was deleted on your computer',
      sentenceOne: 'A copy of one of your clips was deleted on your computer before the clip reached the server. It is counted as waiting until it is on the server; never empty Gate 1 Trash by hand.',
      sentenceMany: 'Copies of {count} of your clips were deleted on your computer before the clips reached the server. They are counted as waiting until each one is on the server; never empty Gate 1 Trash by hand.',
    },
    card_overdue: {
      name: 'Your card has been in the computer a long time',
      sentenceOne: '{card} has been in your computer for {minutes} minutes; a camera may be waiting for it. Clear it in the app when every clip on it is safe.',
    },
    sync_stuck: {
      name: 'Clips have waited long for the server',
      sentenceOne: 'One of your named clips has waited more than a quarter of an hour for the server. Check that the app is open and the server can be reached.',
      sentenceMany: '{count} of your named clips have waited more than a quarter of an hour for the server. Check that the app is open and the server can be reached.',
    },
    sync_failed: {
      name: 'A clip did not reach the server',
      sentenceOne: 'One of your named clips did not reach the server. The app tries again by itself; its Sync screen says where it stands.',
      sentenceMany: '{count} of your named clips did not reach the server. The app tries again by itself; its Sync screen says where each one stands.',
    },
    copy_failed: {
      name: 'A clip could not be copied from its card',
      sentenceOne: 'One of your clips could not be copied from its card. Look at it on the app’s Issues screen and report what you see.',
      sentenceMany: '{count} of your clips could not be copied from their cards. Look at them on the app’s Issues screen and report what you see.',
    },
    offline_with_undecided: {
      name: 'The app is not open, and clips are waiting for a name',
      sentenceOne: 'One of your clips is waiting for a name and the app has not been heard from. Open it on your computer to name it.',
      sentenceMany: '{count} of your clips are waiting for a name and the app has not been heard from. Open it on your computer to name them.',
    },
    no_encryption: {
      name: 'Your computer’s disk is not locked',
      sentenceOne: 'Tell your group leader: the footage on your computer should be on a locked disk.',
    },
    hard_disk: {
      name: 'Your computer works on a hard disk',
      sentenceOne: 'Copies are slower on a hard disk. Tell your group leader if a computer with a solid-state disk is free.',
    },
    low_disk: {
      name: 'Your computer’s disk is nearly full',
      sentenceOne: 'About {free} GB is left on your computer. Clear the cards you are done with, through the app; never delete files by hand.',
    },
  },

  card: {
    title: 'Your card',
    inHand: '{label} is in your computer, for {minutes} minutes.',
    overdue: 'Past its time',
    overdueSentence: 'It has been in longer than the time set for a card.',
    clearWhen: 'Clear it in the app when every clip on it is safe; the app offers that only when the server agrees.',
    none: 'No card is in your computer.',
  },

  shift: {
    title: 'Your shift',
    today: 'Today, {hours}',
    with: ', with {group}',
    onNow: 'You are on now, until {end}{with}.',
    startingSoon: 'Your shift starts at {start}{with}.',
    laterToday: 'Your shift is today, {hours}{with}.',
    next: 'Your next shift is {day}, {hours}{with}.',
    other: 'Another shift: {day}, {hours}{with}',
    doneToday: 'You were on today, {hours}{with}.',
    missed: 'Today’s shift, {hours}, was missed.',
    cancelled: 'Today’s shift, {hours}, was cancelled.',
    none: 'No shift is set for you. Your group leader or the coordinator sets them in Shifts.',
    arrive: 'I have arrived',
    leave: 'I have left',
    marking: 'Writing it down…',
    arrived: 'You are marked as arrived.',
    left: 'You are marked as left.',
    refused: 'That did not reach the server, or the server refused it. Read again and try once more.',
  },

  issues: {
    title: 'Issues on your clips',
    lead: 'Open issues on your clips of this meeting, raised by the people who review them.',
    none: 'No issue is open on your clips.',
    raisedAt: 'raised {when}',
    types: {
      no_audio: 'No sound', low_audio: 'Low sound', blurry: 'Blurry', shaky: 'Shaky', cut_interview: 'Interview cut short',
      filename_error: 'File name wrong', duplicate: 'A duplicate', other: 'Something else',
    },
    severity: { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' },
    status: { open: 'Open', acknowledged: 'Seen', in_progress: 'Being looked at' },
  },

  closeout: {
    title: 'The close-out',
    not_started: 'The close-out has not begun. When the meeting ends, your group leader signs off your group.',
    open: 'The close-out has begun.',
    in_progress: 'The close-out is under way.',
    ready: 'Everything of yours is ready for the sign-off.',
    closed: 'The meeting is closed.',
    signoff: {
      none: 'You are not signed off yet.',
      open: 'You are not signed off yet.',
      ready: 'You are ready to be signed off.',
      signed_off: 'You are signed off.',
      exempt: 'You are exempted, with the reason recorded.',
    },
    oneToName: '1 of your clips still needs a name.',
    manyToName: '{count} of your clips still need a name.',
    oneSync: '1 of your named clips is waiting for the server.',
    manySync: '{count} of your named clips are waiting for the server.',
    waitingClean: 'Every clip of yours is named or set aside and on the server.',
    waitingNothing: 'Nothing of yours is waiting for the close-out.',
    standing: 'A sign-off stands for: every clip named or set aside, every named clip on the server, every kept clip on a backup disk with the server’s hash.',
  },
};
