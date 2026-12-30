// Reports: the day and the meeting in numbers, and the lists taken away as files (03, the reports).
// Read by the administrators, the coordinator and group leaders; what may be taken is the server's word.
export default {
  title: 'Reports',
  lead: 'The day and the meeting in numbers, and the lists to take away as files a spreadsheet opens.',
  refresh: 'Read again',
  loadFailed: 'The reports could not be read.',
  noMeeting: { title: 'Make a meeting first', text: 'Reports show one meeting. Make the meeting in Events, or start one.', toEvents: 'Go to Events' },
  meetingsFailed: 'The meetings could not be read.',
  meeting: { label: 'Meeting' },
  day: { label: 'Day' },

  dayReport: {
    heading: 'The day in numbers',
    lead: 'What the day brought: the copies, the clips, the second copy and the issues.',
    counts: { label: 'The day in numbers', copies: 'Copies', finished: 'Copies finished', clips: 'Clips brought in', withErrors: 'Clips with an error' },
    line: { size: '{size} brought in', second: '{n} second copies made, {v} read back', issues: '{n} issues reported, {c} serious, {r} resolved' },
    editors: { heading: 'By editor', lead: 'Each editor who brought in a clip on this day.', columns: { who: 'Who', copies: 'Copies finished', files: 'Files copied', clips: 'Clips', errors: 'Errors' }, none: 'No editor brought in a clip on this day.' },
  },

  meetingReport: {
    heading: 'The meeting in numbers',
    lead: 'The whole meeting so far.',
    counts: { label: 'The meeting in numbers', clips: 'Clips', onDisks: 'On a disk and read back', copies: 'Copies', issues: 'Issues' },
    coverage: 'Read back: {percent}',
    coverageLabel: 'The share of the meeting on disks',
    quality: '{v} clips valid, {w} with a warning, {e} with an error',
    onDisks: '{n} copies on disks, read back',
    byGroup: { heading: 'Clips by group', columns: { group: 'Group', clips: 'Clips' }, none: 'No group has brought in a clip yet.' },
    byEditor: { heading: 'Clips by editor', columns: { who: 'Editor', clips: 'Clips' }, none: 'No editor has brought in a clip yet.' },
  },

  downloads: {
    heading: 'Take a list away',
    lead: 'Each is made when you ask for it, as a file a spreadsheet opens.',
    columns: { name: 'List', holds: 'What it holds', format: 'Form' },
    format: 'CSV',
    take: 'Take {name}',
    taken: 'Taken: {name} (CSV).',
    takeFailed: '{name} could not be taken.',
    none: 'Nothing may be taken yet.',
    items: {
      clips: { name: 'The clips', holds: 'Every clip of the meeting: its file, size, naming, editor and meeting.' },
      issues: { name: 'The issues', holds: 'The issues of the meeting: type, seriousness, standing, who reported it, what became of it.' },
      cases: { name: 'The healing cases', holds: 'The cases with their person, condition, region and verification.' },
      record: { name: 'The record', holds: 'Every entry of the record: the action, who, from where, when.' },
      editors: { name: 'How the editors did', holds: 'Copies finished, clips and errors per editor over the last seven days.' },
      backups: { name: 'The second copy', holds: 'Every copy on a disk: the clip, the editor, the meeting, the disk, whether it was read back.' },
    },
  },
};
