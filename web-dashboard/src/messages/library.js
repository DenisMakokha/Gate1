// Everything the Media library says (docs/upgrade/08-design-system-and-ux.md, section 11): the
// meeting's clips by where they stand. The rows and the clip opened are said in search.js, which
// Search and playback and the library share.
export default {
  title: 'Media library',
  lead: 'The meeting’s clips by where they stand: named, on the server, on a backup disk, with an open issue, flagged, still to name or removed. Open one to watch it and to say what is wrong with it.',
  numbers: 'The library in numbers',
  count: { all: 'Clips', named: 'Named', toName: 'Still to name', onServer: 'On the server', backedUp: 'On a disk', openIssue: 'Open issue', flagged: 'Flagged', removed: 'Removed' },
  // Short, so that the eight fit one row on a screen of 1280
  tabs: { label: 'Standing', all: 'All', named: 'Named', toName: 'To name', onServer: 'On server', backedUp: 'On disk', openIssue: 'Open issue', flagged: 'Flagged', removed: 'Removed' },
  find: { label: 'Find within', placeholder: 'A code, a file or a name' },
  clear: 'Clear',
  readAgain: 'Read again',
  trueAt: 'True at {when}',
  live: 'Read again every half minute while this page is on screen.',
  empty: 'No clip stands here.',
  page: 'Page {page} of {pages}',
  previous: 'Previous',
  next: 'Next',
  removedNote: 'A clip removed from the server by a removal request is kept here as a record alone: it cannot be watched, flagged or taken out.',
};
