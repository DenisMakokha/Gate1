// Approvals: people who asked for their own account and are waiting. Each is given a group and
// approved, or refused with a reason; the server mails them either way (03, the accounts waiting).
// An administrator, the coordinator and a group leader decide, a leader for their own people only.
export default {
  title: 'Approvals',
  lead: {
    staff: 'People who asked for their own account and are waiting. Approve one into a group, or refuse with a reason: the server mails them either way.',
    leader: 'People of your groups, and those of no group yet, who asked for their own account and are waiting. Approve one into one of your groups, or refuse with a reason: the server mails them either way.',
  },

  refresh: 'Read again',
  loadFailed: 'The people waiting could not be read.',
  // Said when the server has no mail set (its answer says so): a decision stands, but nobody is told by mail
  mailNotSet: 'The server has no mail set, so nobody is told of a decision by mail. Set it in Settings, under Mail.',
  mailNotSetAsk: 'The server has no mail set, so nobody is told of a decision by mail. Ask an administrator to set it.',
  toSettings: 'Go to Settings',
  groupsFailed: 'The groups could not be read, so no group can be chosen.',
  countOne: '1 person waiting',
  countMany: '{n} people waiting',
  page: 'Page {page} of {pages}',
  previous: 'Previous',
  next: 'Next',

  columns: { who: 'Who', asked: 'Asked', why: 'Why they asked' },
  noGroups: 'No group yet',
  actions: { approve: 'Approve…', refuse: 'Refuse…' },

  empty: {
    title: 'Nobody is waiting',
    text: 'When someone asks for their own account, they are shown here until someone decides.',
    invite: 'To bring someone in without waiting for them to ask, make an invitation in Users.',
    toUsers: 'Go to Users',
  },

  approve: {
    title: 'Approve {name}',
    lead: 'They can sign in from then on, as an editor in the group chosen here. The server mails them.',
    group: 'Group',
    chooseGroup: 'Choose a group…',
    groupHelp: 'They are added to it as an editor.',
    note: 'A note',
    noteHelp: 'Optional. Kept on their account; it is not sent to them.',
    confirm: 'Approve',
    busy: 'Approving…',
    done: '{name} is approved into {group}. They are mailed.',
    doneNotMailed: '{name} is approved into {group}. They were not mailed.',
    refused: 'They could not be approved.',
    needGroup: 'Choose the group they join.',
    noGroups: 'There is no group to put them in yet. Make the group in Groups first.',
  },

  refuse: {
    title: 'Refuse {name}?',
    lead: 'They cannot sign in. The server mails them with the reason, so write it for them to read.',
    reason: 'The reason',
    reasonHelp: 'Sent to them by mail. Left empty, the mail says only that the account was not given.',
    confirm: 'Refuse',
    busy: 'Refusing…',
    done: '{name} is refused. They are mailed.',
    doneNotMailed: '{name} is refused. They were not mailed.',
    refused: 'They could not be refused.',
  },

  gone: 'They are no longer waiting: someone has already decided.',
  cancel: 'Cancel',
};
