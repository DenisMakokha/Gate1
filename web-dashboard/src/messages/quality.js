// Everything the Quality control page says (docs/upgrade/08-design-system-and-ux.md, section 11):
// how completely the meeting's clips are named against the form the administrators set, the clips
// for QA to look at, what is missing, the editors by name and the groups by code, the last days and
// the open issues. Nothing here ranks anybody.
export default {
  title: 'Quality control',
  lead: 'How completely {name}’s clips are named, against the form the administrators set, and the clips for you to look at.',
  leadNone: 'How completely the meeting’s clips are named, against the form the administrators set, and the clips for you to look at.',
  noMeeting: {
    title: 'No meeting yet',
    text: 'Choose a meeting above to read how its clips were named, or wait until one is started.',
  },
  meetingsFailed: 'The meetings could not be read.',
  loadFailed: 'Quality control could not be read.',
  retry: 'Try again',
  readAgain: 'Read again',
  trueAt: 'True at {when}',
  live: 'Read again every half minute while this page is on screen.',
  meeting: { label: 'Meeting' },

  counts: 'The meeting in numbers',
  broughtIn: 'Brought in',
  named: 'Named',
  complete: 'Complete',
  toLookAt: 'To look at',
  share: '{complete} of {named} named clips lack nothing',
  shareNone: 'No clip has been named yet.',
  rest: '{toName} still to name · {setAside} set aside · {keptUnnamed} kept without a name',
  consentNo: '{count} whose person said no to filming; they are never in the Broadcast library, by design.',
  consentNoOne: 'One whose person said no to filming; it is never in the Broadcast library, by design.',

  review: {
    heading: 'To look at',
    lead: 'The named clips that lack something the form asks for, the newest first. The editor opens the clip in Tagging and saves it again: the second save is a revision, and the first stays in the record.',
    leadNone: 'Every named clip has what the form asks for.',
    leadCleanForm: 'The form asks for nothing, so no named clip lacks anything.',
    more: 'The newest {shown} of {total}.',
    empty: 'Nothing to look at.',
    search: 'Open Search and playback',
    columns: { clip: 'Clip', editor: 'Editor', missing: 'What it lacks', at: 'Named', open: 'Open' },
  },

  // The fields of the form, as a sentence says them and as a list names them
  fields: {
    full_name: 'the person’s name',
    age: 'the age',
    condition: 'the condition',
    region: 'the region',
    consent_status: 'whether the person agreed to be filmed',
  },
  fieldLabels: {
    full_name: 'The person’s name',
    age: 'The age',
    condition: 'The condition',
    region: 'The region',
    consent_status: 'Whether the person agreed to be filmed',
  },
  missing: {
    heading: 'What is missing',
    lead: 'Counted over the named clips, against the form as it stands. It asks for {fields}. A clip named before a field was required is counted until it is saved again.',
    leadNothing: 'The form as it stands asks for nothing, so no named clip lacks anything.',
    none: 'No named clip lacks anything.',
    one: '1 clip',
    many: '{count} clips',
  },

  people: {
    editors: { heading: 'By editor', lead: 'Listed by name. The numbers say whose clips need a word, so that help can be offered; they are not a ranking.' },
    groups: { heading: 'By group', lead: 'A clip is counted under each group its editor belongs to.' },
    editor: 'Editor',
    group: 'Group',
    named: 'Named',
    problems: 'To look at',
    complete: 'Complete',
    none: 'Nothing named yet.',
  },

  days: {
    heading: 'The last seven days',
    lead: 'The clips named each day, and of them those that lack something.',
    named: 'Named by day',
    problems: 'To look at by day',
    empty: 'Nothing was named in these days.',
  },

  issues: {
    heading: 'Open issues',
    lead: 'The issues still open on these clips, by type.',
    open: 'Open Issues',
    none: 'No issue is open.',
    totalOne: '1 open',
    total: '{count} open',
    types: {
      no_audio: 'No sound', low_audio: 'Low sound', blurry: 'Blurry', shaky: 'Shaky', cut_interview: 'Interview cut short',
      filename_error: 'File name wrong', duplicate: 'A duplicate', other: 'Something else',
    },
  },
};
