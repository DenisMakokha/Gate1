// Analytics: the meeting over the last days (03, the analytics): what came in day by day, by group and by editor,
// what went wrong, and how the day is going. Read by the administrators, the coordinator and group leaders,
// their own groups and editors. Nothing here ranks people: the lists are by name and by code.
export default {
  title: 'Analytics',
  lead: 'The meeting over the last days: what came in, day by day, by group and by editor; what went wrong; and how the day is going.',
  refresh: 'Read again',
  loadFailed: 'This part could not be read.',
  noMeeting: { title: 'Make a meeting first', text: 'Analytics shows one meeting. Make the meeting in Events, or start one.', toEvents: 'Go to Events' },
  meetingsFailed: 'The meetings could not be read.',
  meeting: { label: 'Meeting' },
  tabs: { label: 'Parts of Analytics', day: 'By day', groups: 'Groups', editors: 'Editors', incidents: 'Incidents', planning: 'Planning' },
  untold: '—',

  day: {
    heading: 'The last seven days',
    lead: 'Clips brought in each day, and the second copies made each day.',
    counts: { label: 'Today and yesterday', today: 'Clips today', yesterday: 'Clips yesterday', week: 'Clips this week', disks: 'Second copies today' },
    clips: { heading: 'Clips brought in' },
    copies: { heading: 'Second copies made' },
  },

  groups: {
    heading: 'By group',
    lead: 'Each group’s clips over the last days and how much of it is on a disk and read back. A group leader sees their own groups.',
    columns: { group: 'Group', members: 'Editors', today: 'Today', yesterday: 'Yesterday', week: 'This week', disks: 'On a disk and read back' },
    none: 'No group has brought in a clip yet.',
  },

  editors: {
    heading: 'By editor',
    lead: 'Listed by name. The numbers say who has much on their plate, so that work can be moved; they are not a ranking.',
    columns: { who: 'Editor', today: 'Today', yesterday: 'Yesterday', week: 'This week' },
    none: 'No editor has brought in a clip yet.',
  },

  incidents: {
    heading: 'What went wrong',
    lead: 'Over the last seven days of the meeting.',
    counts: { label: 'Incidents in numbers', deletions: 'Clips deleted on a computer', early: 'Cards taken out early', naming: 'Naming issues', all: 'In all' },
    deletions: { heading: 'Clips deleted on a computer', lead: 'The record’s rows, the newest first.', columns: { who: 'Who', file: 'File', when: 'When' } },
    early: { heading: 'Cards taken out early', lead: 'A copy ended with clips still on the card.', columns: { who: 'Who', card: 'Card', pending: 'Clips left on it', when: 'When' } },
    naming: { heading: 'Naming issues', lead: 'Issues of a wrong file name, on the editors’ clips.', columns: { code: 'Issue', who: 'Reported by', file: 'File', standing: 'Standing', when: 'When' } },
    standing: { open: 'Open', acknowledged: 'Acknowledged', in_progress: 'In hand', resolved: 'Resolved', escalated: 'Escalated', closed: 'Closed' },
    none: 'Nothing of this kind in the last seven days.',
  },

  planning: {
    heading: 'How the day is going',
    lead: 'The work waiting, the pace of the last four hours, and who is at their computer.',
    counts: { label: 'Waiting in numbers', copies: 'Clips to copy', disks: 'Clips waiting for a disk', readBack: 'Copies to read back', pace: 'Clips an hour' },
    pace: '{n} clips came in over the last four hours.',
    eta: { heading: 'At this pace', copies: 'The copies waiting are done in about {when}.', copiesNone: 'Nothing is waiting to be copied.', disks: 'The clips waiting for a disk are on one in about {when}.', disksNone: 'No clip is waiting for a disk.', noPace: 'Nothing has come in for four hours, so there is no pace to reckon by.' },
    people: { heading: 'People', atWork: '{n} editors at their computer now.', recommended: 'About {n} would finish the waiting work in two hours.', workload: '{n} clips to copy for each editor at their computer.' },
    standing: { quiet: 'Quiet', stalled: 'Standing still', understaffed: 'Few hands', optimal: 'Evenly staffed', overstaffed: 'Many hands' },
    presence: { online: 'At their computer', offline: 'Away' },
    standingText: {
      quiet: 'Nothing is waiting and nothing has come in for four hours.',
      stalled: 'Work is waiting and nothing has come in for four hours: something has stopped.',
      understaffed: 'Fewer editors are at their computers than the waiting work calls for.',
      optimal: 'As many editors are at their computers as the waiting work calls for.',
      overstaffed: 'More editors are at their computers than the waiting work calls for.',
    },
    workload: { heading: 'What is on each editor’s plate', lead: 'The clips waiting to be copied, the most loaded first, so that work can be moved.', columns: { who: 'Editor', presence: 'Presence', pending: 'Clips to copy', standing: 'Standing' }, none: 'No editor to show.' },
    editorStanding: { offline: 'Away', overloaded: 'Much on their plate', busy: 'Copying', available: 'Free' },
  },
};
