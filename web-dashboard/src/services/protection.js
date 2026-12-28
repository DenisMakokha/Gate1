// Data protection (docs/upgrade/07-delivery-plan.md, 6.4 to 6.6; 05, section 7): what happens
// to the footage once a meeting closes. The server decides everything from its records; the page
// shows it and asks for the next step: the policy of the local cleanup, a hold or a start for
// one meeting, a removal request, the retention report.
import { api } from './api';
import { formatBytes } from '../ui/format';

/** The board is read again this often while it is on screen */
export const REFRESH_MS = 10_000;

export const protectionService = {
  board: () => api.get('/cleanup/board'),
  savePolicy: (settings) => api.put('/cleanup/policy', settings),
  hold: (eventId, reason) => api.post(`/cleanup/meetings/${eventId}/hold`, { reason }),
  release: (eventId) => api.post(`/cleanup/meetings/${eventId}/release`),
  start: (eventId) => api.post(`/cleanup/meetings/${eventId}/start`),
  // Removal requests (6.5): who asks, who approves, and what became of each clip
  removals: () => api.get('/removal-requests'),
  lookUp: (clips) => api.post('/removal-requests/lookup', { clips }),
  request: (reason, clips) => api.post('/removal-requests', { reason, clips }),
  approve: (id, note) => api.post(`/removal-requests/${id}/approve`, note ? { note } : {}),
  refuse: (id, note) => api.post(`/removal-requests/${id}/refuse`, { note }),
  takeBack: (id) => api.post(`/removal-requests/${id}/cancel`),
  retry: (id) => api.post(`/removal-requests/${id}/retry`),
  // The switch that stops the clearing of cards everywhere (06, S-11): an administrator's
  clearing: () => api.get('/settings/clear-card'),
  saveClearing: (enabled) => api.put('/settings/clear-card', { enabled }),
  // The retention report (6.6): what each closed meeting holds and whether it may be archived
  retention: () => api.get('/retention/board'),
  saveRetention: (archiveAfterDays) => api.put('/retention/policy', { archive_after_days: archiveAfterDays }),
  archive: (eventId, note) => api.post(`/retention/meetings/${eventId}/archive`, note ? { note } : {}),
};

/** The standing of a meeting in the retention report, what may be done first as a reader wants it */
export const RETENTION_STATES = ['may_archive', 'not_ready', 'waiting', 'archived'];

/** The tone of each standing: never colour alone, the word is beside it */
export const retentionTone = { may_archive: 'primary', not_ready: 'warning', waiting: 'neutral', archived: 'success' };

/** The meetings as the page shows them: what may be archived, then what is not ready, then what waits, then what is done */
export function orderRetention(meetings) {
  const rank = (meeting) => RETENTION_STATES.indexOf(meeting.state);

  return [...(meetings ?? [])].sort((a, b) => rank(a) - rank(b) || (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));
}

/** The day a meeting closed today may be archived from, as the policy says */
export function archiveFrom(policy, now = new Date()) {
  if (!policy) return null;

  return new Date(now.getTime() + Number(policy.archive_after_days) * 86_400_000);
}

/** The standing of a removal request, the open ones first as a reader wants them */
export const REMOVAL_STATES = ['requested', 'approved', 'failed', 'done', 'cancelled', 'refused'];

/** The tone of each standing: never colour alone, the word is beside it */
export const removalTone = { requested: 'primary', approved: 'primary', done: 'success', failed: 'danger', refused: 'neutral', cancelled: 'neutral' };

/** What a person typed as clips: ids or tags, one per line or separated by commas, semicolons or spaces, each once */
export function clipKeysOf(text) {
  const keys = String(text ?? '').split(/[\s,;]+/).map((key) => key.trim()).filter((key) => key !== '');

  return [...new Set(keys)];
}

/** What is still elsewhere for a request, in words: copies on computers and on disks */
export function leftOf(card) {
  const left = card?.left ?? { computers: 0, disks: 0 };
  const parts = [];

  if (left.computers > 0) parts.push(left.computers === 1 ? '1 on a computer' : `${formatCount(left.computers)} on computers`);
  if (left.disks > 0) parts.push(left.disks === 1 ? '1 on a disk' : `${formatCount(left.disks)} on disks`);

  return parts;
}

/** The numbers above the removal requests, as the board counts them */
export function removalTotalsOf(board) {
  return { open: board?.open ?? 0, waiting: board?.waiting ?? 0, carried_out: board?.carried_out ?? 0, failed: board?.failed ?? 0 };
}

/** How a meeting's cleanup stands, worst first as a reader wants it: what is held or cleaning now before what waits */
export const CLEANUP_STATES = ['cleaning', 'held', 'waiting', 'done', 'nothing', 'disabled', 'open'];

/** The tone of each standing: never colour alone, the word is beside it */
export const stateTone = { open: 'primary', disabled: 'neutral', held: 'warning', waiting: 'neutral', cleaning: 'primary', done: 'success', nothing: 'success' };

/** Only an administrator sets the policy or holds, releases or starts a meeting's cleanup */
export const mayDecide = (user) => Boolean(user?.roles?.includes('admin'));

/** What is on the computers of the closed meetings, added up: the numbers above the board */
export function totalsOf(board) {
  const totals = { meetings: 0, computers: 0, to_clean: 0, to_clean_bytes: 0, in_trash: 0, in_trash_bytes: 0, purged: 0, purged_bytes: 0, kept_back: 0 };

  for (const meeting of board?.meetings ?? []) {
    if (meeting.in_progress) continue;

    totals.meetings++;
    totals.computers += meeting.with_copies ?? 0;
    totals.to_clean += meeting.to_clean ?? 0;
    totals.to_clean_bytes += meeting.to_clean_bytes ?? 0;
    totals.in_trash += meeting.in_trash ?? 0;
    totals.in_trash_bytes += meeting.in_trash_bytes ?? 0;
    totals.purged += meeting.purged ?? 0;
    totals.purged_bytes += meeting.purged_bytes ?? 0;
    totals.kept_back += meeting.kept_back ?? 0;
  }

  return totals;
}

/** The board's meetings as it shows them: those still in progress, then the closed ones in the order of worst first */
export function orderOf(meetings) {
  const rank = (meeting) => CLEANUP_STATES.indexOf(meeting.state);

  return [...(meetings ?? [])].sort((a, b) => Number(b.in_progress) - Number(a.in_progress) || rank(a) - rank(b) || (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));
}

/** What the policy means for a meeting closed today: the day the copies go to the trash and the day the first is purged */
export function previewOf(policy, now = new Date()) {
  if (!policy?.enabled) return null;

  const day = 86_400_000;
  const trashOn = new Date(now.getTime() + Number(policy.trash_after_days) * day);
  const purgeOn = new Date(trashOn.getTime() + Number(policy.purge_after_days) * day);

  return { trashOn, purgeOn };
}

/** A number of clips with its size, as a table says it: "48 · 612 GB", or "—" for nothing */
export function clipsAndBytes(clips, bytes) {
  if (!clips) return null;

  return { clips, bytes: formatBytes(bytes ?? 0) };
}
