// Devices: the computers that run the Gate 1 app, each under the account signed in on it, and
// which of them may work (03, section 2: devices for the administrator). Only an administrator
// decides here; the server records each decision in Audit and tells the computer on its next call.
// The words are the agent's own: on its screen a computer waits "for an administrator to let this
// computer in", and is told "An administrator withdrew this computer. Ask them to let it in again."
export default {
  title: 'Devices',
  lead: 'The computers that run the Gate 1 app, each under the account signed in on it. A computer that asks to join is let in at once, or waits here until you let it in. A withdrawn computer is refused everywhere.',

  readAgain: 'Read again',
  loadFailed: 'The computers could not be read.',
  tabs: { label: 'Which computers', all: 'All', pending: 'Waiting', approved: 'Let in', revoked: 'Withdrawn' },
  countOne: '1 computer',
  countMany: '{n} computers',

  columns: { computer: 'Computer', system: 'System', standing: 'Standing', seen: 'Seen' },
  standing: { pending: 'Waiting', approved: 'Let in', revoked: 'Withdrawn' },
  whose: '{name}’s account',
  noAccount: 'No account',
  backupStation: 'Backup station',
  app: 'App {version}',
  online: 'Online now',
  lastSeen: 'Last seen {when}',
  asked: 'Asked to join {when}',
  letIn: 'Let in {when}',
  withdrawn: 'Withdrawn {when}',
  noReason: 'No reason was written.',

  actions: { letIn: 'Let in…', withdraw: 'Withdraw…', letBack: 'Let back in…' },

  // The switch that decides whether a computer waits: devices.auto_approve, saved from here
  joining: {
    title: 'When a computer asks to join',
    switch: 'Let it in at once',
    on: 'A computer that asks to join is let in at once, under the account signed in on it. Nothing waits here.',
    off: 'A computer that asks to join waits here, touching nothing, until you let it in.',
    note: 'Turning this off does not withdraw a computer that is already let in.',
    unsaved: 'Not saved yet.',
    save: 'Save',
    saving: 'Saving…',
    undo: 'Undo',
    savedOn: 'Saved: a computer that asks to join is let in at once.',
    savedOff: 'Saved: a computer that asks to join waits until you let it in.',
    saveFailed: 'The switch could not be saved: the server still has it as it was.',
  },

  empty: {
    title: 'No computer has asked to join',
    text: 'When someone signs in to the Gate 1 app on a computer, it asks to join and is shown here.',
    pending: 'Nothing is waiting.',
    approved: 'No computer is let in.',
    revoked: 'No computer is withdrawn.',
  },

  letInDialog: {
    title: 'Let in {name}?',
    titleBack: 'Let {name} back in?',
    lead: 'From its next call the computer works with this server under {owner}’s account.',
    leadNoOwner: 'From its next call the computer works with this server. The account it joined under is gone.',
    leadBack: 'From its next call the computer works with this server again under {owner}’s account. Why it was withdrawn stays in Audit.',
    recorded: 'This is recorded in Audit.',
    confirm: 'Let in',
    confirmBack: 'Let back in',
    busy: 'Letting it in…',
    done: '{name} is let in.',
    doneBack: '{name} is let back in.',
    refused: 'It could not be let in.',
  },

  withdrawDialog: {
    title: 'Withdraw {name}?',
    lead: 'From its next call the computer is refused by this server: it sends nothing and clears nothing, and its screen says so. Asking to join again changes nothing until you let it back in from here.',
    leadWaiting: 'The computer stays out: it can touch nothing, and asking to join again changes nothing until you let it in from here.',
    recorded: 'This is recorded in Audit.',
    reason: 'Why',
    reasonHelp: 'Optional. Kept with the record in Audit; the computer is not told it.',
    confirm: 'Withdraw',
    busy: 'Withdrawing…',
    done: '{name} is withdrawn.',
    refused: 'It could not be withdrawn.',
  },

  gone: 'This computer is no longer on the list: it was removed, or someone decided for it already.',
  cancel: 'Cancel',
};
