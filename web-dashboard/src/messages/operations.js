// The Operations center: what needs a person now, the cards of the meeting, the share on disks
// and the productivity of the day (03, the operations center). Read by the administrators, the
// coordinator and group leaders; the disks themselves are the backup team's and an administrator's.
export default {
  title: 'Operations center',
  lead: 'What needs a person now, the cards of the meeting, the share of its clips on disks, and the productivity of the day. The board of every group is in Oversight.',
  toOversight: 'Open Oversight',
  refresh: 'Read again',
  loadFailed: 'The page could not be read.',
  noMeeting: { title: 'Make a meeting first', text: 'The Operations center shows one meeting. Make the meeting in Events, or start one.', toEvents: 'Go to Events' },
  meetingsFailed: 'The meetings could not be read.',
  meeting: { label: 'Meeting' },
  tabs: { label: 'Parts of the Operations center', attention: 'Attention', cards: 'Cards', backup: 'The second copy', productivity: 'Productivity' },
  readAt: 'Read {when}',

  attention: {
    heading: 'What needs a person now',
    lead: 'What the server found in the last day, the most serious first.',
    counts: { label: 'The queue in numbers', total: 'In all', critical: 'Serious', warning: 'To look at', info: 'For information' },
    columns: { what: 'What', who: 'Who', when: 'When' },
    severity: { critical: 'Serious', warning: 'To look at', info: 'For information' },
    kinds: { deletion: 'A file deleted', early_removal: 'A card taken out early', stalled_session: 'A copy that stopped', offline_editor: 'Away with a copy under way', critical_issue: 'An issue, serious and open' },
    empty: { title: 'Nothing needs a person now', text: 'The queue is read again every half minute.' },
    more: 'The {shown} most serious are shown, of {n} in the last day.',
  },

  cards: {
    heading: 'The cards of the meeting',
    lead: 'Every card seen in the meeting, with how it stands and who had it last.',
    counts: { label: 'The cards in numbers', total: 'Cards', inUse: 'Being copied from', problematic: 'To look at' },
    columns: { card: 'Card', camera: 'Camera', standing: 'Standing', seen: 'Last seen', editor: 'Had it last', sessions: 'Copies from it', files: 'Files copied' },
    lookAt: 'Taken out early in {n} of {total} copies',
    standing: {
      registered: 'Registered',
      received: 'Received',
      copying: 'Copying',
      copied: 'Copied',
      clear_ready: 'Ready for the camera',
      cleared: 'Cleared',
      removed: 'Removed',
      quarantined: 'Quarantined',
      lost: 'Lost',
      relinked: 'Relinked',
    },
    none: { title: 'No card has been seen in this meeting', text: 'When a computer first sees a card, it is shown here.' },
  },

  backup: {
    heading: 'The share of the meeting on disks',
    lead: 'Of the meeting’s clips: how many are on a disk, how many of those read back, how many wait.',
    counts: { label: 'The clips in numbers', total: 'Clips', verified: 'On a disk and read back', pending: 'Waiting for a disk', unverified: 'On a disk, not read back' },
    coverage: 'Read back: {percent}',
    coverageLabel: 'How much is read back',
    disks: { heading: 'The disks', lead: 'The backup team’s disks, as the Backup page shows them.', none: 'No disk is registered yet.', columns: { name: 'Disk', purpose: 'Purpose', use: 'In use', copies: 'Copies', verified: 'Read back', status: 'Standing' } },
    purpose: { primary: 'First copy', secondary: 'Second copy', offsite: 'Away from the hall' },
    diskStatus: { active: 'In service', retired: 'Retired' },
    notYours: 'The disks are the backup team’s to read; the numbers above are yours.',
  },

  productivity: {
    heading: 'The productivity of the day',
    lead: 'Clips brought in over the last day, hour by hour, and who is bringing them in.',
    counts: { label: 'The day in numbers', perHour: 'Clips an hour', total: 'Clips in 24 hours', session: 'Minutes a copy', files: 'Clips a copy' },
    editors: { heading: 'Who is bringing them in', lead: 'The last eight hours.', columns: { who: 'Who', files: 'Clips', sessions: 'Copies', perHour: 'An hour', presence: 'Presence' } },
    presence: { online: 'At their computer', offline: 'Away' },
    hours: { heading: 'Clips by the hour', lead: 'The last twelve hours.' },
    peaks: { heading: 'When the day is busiest', lead: 'The hours with the most clips this week, an average for the week.' },
    bottlenecks: { heading: 'Copies that are slow', lead: 'Under way for half an hour with less than everything copied.', columns: { who: 'Who', camera: 'Camera', progress: 'Copied', minutes: 'Minutes' }, none: 'No copy is slow.' },
    minutes: '{n} min',
  },

  untold: '—',
};
