import { api } from './api';
import { parseDate } from '../ui/format';

// What the server has told a person (03-api, section 7): a leader's nudge, an alert, a notice.
// Kept until read; nothing deletes them.

/** Read again this often while the page is on screen */
export const REFRESH_MS = 30_000;

export const notificationService = {
  list: () => api.get('/notifications'),
  markRead: (id) => api.post(`/notifications/${id}/read`),
  markAllRead: () => api.post('/notifications/read-all'),
};

/** The page a notification leads to, from what it carries: the close-out for what it says about sign-offs, oversight for anything else about a meeting. */
export function targetOf(note) {
  const data = note?.data || {};

  if (data.closeout) return '/closeout';
  // The backup team, the coordinator and an administrator have the round on the Backup page; a group leader, to whom it is told through their own editors, on their board (07, 6.3e)
  if (data.backup) return data.leaders ? '/oversight' : '/backup';
  // The cleanup of a meeting's computers is seen and managed on Data protection (07, 6.4)
  if (data.cleanup) return '/data-protection';
  // A removal request is approved or refused on Data protection (07, 6.5)
  if (data.removal) return '/data-protection?tab=removals';
  // A meeting that may be archived is archived on Data protection (07, 6.6)
  if (data.retention) return '/data-protection?tab=retention';
  // An issue someone escalated is worked on Issues
  if (data.issue) return '/issues';
  // The server's own state: room on its volume is seen on Storage forecast; Redis has no page
  if (data.server) return data.free_share != null ? '/storage-forecast' : null;
  if (data.event_id || data.editor_id || note?.type === 'nudge') return '/oversight';

  return null;
}

/** Unread first, then newest first: the server's own order, kept. */
export const byRead = (notes) => [...notes].sort((a, b) => Boolean(a.read_at) - Boolean(b.read_at) || parseDate(b.created_at).getTime() - parseDate(a.created_at).getTime());

/** How a notification is said: a nudge by its own word, an alert by its title; the server's words otherwise. */
export function kindOf(note) {
  const kinds = {
    nudge: { label: 'Nudge', tone: 'primary' },
    card_overdue: { label: 'Card overdue', tone: 'warning' },
    card_very_overdue: { label: 'Card very overdue', tone: 'danger' },
    deleted_locally: { label: 'Deleted locally', tone: 'danger' },
    sync_stuck: { label: 'Sync stuck', tone: 'warning' },
    copy_problem: { label: 'Copy problem', tone: 'warning' },
    offline_with_undecided: { label: 'Editor away', tone: 'primary' },
    no_encryption: { label: 'No lock', tone: 'primary' },
    hard_disk: { label: 'Hard disk', tone: 'primary' },
    low_disk: { label: 'Low space', tone: 'warning' },
    nas_space: { label: 'Server space', tone: 'warning' },
    preview_backlog: { label: 'Preview backlog', tone: 'warning' },
    undecided_near_close: { label: 'Clips to name', tone: 'warning' },
    backup_round: { label: 'Backup round', tone: 'warning' },
    cleanup: { label: 'Local cleanup', tone: 'primary' },
    removal: { label: 'Removal request', tone: 'warning' },
    retention: { label: 'Retention', tone: 'primary' },
    // A report on an editor's clip: said to them, and to their leaders when it is serious
    issue_reported: { label: 'Issue reported', tone: 'warning' },
    issue_escalated: { label: 'Escalated issue', tone: 'danger' },
    redis_writes: { label: 'Redis', tone: 'danger' },
  };

  // A round in which every editor is backed up is good news: said in the primary colour, a round not done as a warning
  if (note?.type === 'backup_round') return { ...kinds.backup_round, tone: note?.severity === 'warning' ? 'warning' : 'primary' };

  return kinds[note?.type] || { label: note?.type || 'Notice', tone: note?.severity === 'critical' ? 'danger' : note?.severity === 'warning' ? 'warning' : 'primary' };
}
