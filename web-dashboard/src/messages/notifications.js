// Everything the Notifications page says (docs/upgrade/08-design-system-and-ux.md, section 6):
// what the server told this person, unread first. A notification's own title and body are the server's.
export default {
  title: 'Notifications',
  lead: 'What the server has told you, what you have not read first.',
  unread: '{count} unread',
  none: 'Nothing unread',
  markAll: 'Mark all as read',
  markRead: 'Mark as read',
  read: 'Read',
  filters: { all: 'All', unread: 'Unread', read: 'Read' },
  filterLabel: 'Show',
  empty: 'Nothing has been told yet.',
  emptyFilter: 'Nothing here.',
  open: 'Open Oversight',
  openCloseout: 'Open Close-out',
  loadFailed: 'The notifications could not be read.',
  retry: 'Try again',
  saved: 'Marked as read.',
};
