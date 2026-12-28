import { api } from './api';
import { saveBlob, stampOf } from './oversight';

// The close-out of a meeting (docs/upgrade/05-oversight.md, section 6; 03-api.md, "Close-out"): who
// has not finished and whether the meeting may close. Every number is the server's, counted as the
// oversight board counts it; the page only shows it and asks for the next step.

/** The board is read again this often while it is on screen */
export const REFRESH_MS = 10_000;

/** The five steps of a meeting's close-out, in order (02, section 4.6) */
export const STEPS = ['not_started', 'open', 'in_progress', 'ready', 'closed'];

export const closeoutService = {
  board: (eventId) => api.get('/closeout', { params: eventId != null ? { event_id: eventId } : {} }),
  start: (eventId) => api.post('/closeout/start', { event_id: eventId }),
  signOff: (signoffId) => api.post(`/closeout/signoffs/${signoffId}/sign-off`),
  bulkSign: (eventId, groupId = null) => api.post('/closeout/signoffs/bulk-sign', { event_id: eventId, ...(groupId != null ? { group_id: groupId } : {}) }),
  exempt: (signoffId, reason) => api.post(`/closeout/signoffs/${signoffId}/exempt`, { reason }),
  finish: (eventId) => api.post('/closeout/finish', { event_id: eventId }),

  /** An administrator keeps clips without a name (05, section 6): the answer is the board, with the clips queued and those refused, each with why. */
  keep: (eventId, mediaIds, reason) => api.post('/closeout/upload-untagged', { event_id: eventId, media_ids: mediaIds, reason }),
  /** The meeting's one switch for keeping clips without a name; kept with the meeting and recorded. */
  allowKeeping: (eventId, allowed) => api.post('/closeout/untagged-allowed', { event_id: eventId, allowed }),

  /** The record kept with the meeting, saved as a file named for the meeting and the moment. */
  exportCsv: async (eventId, code) => {
    const file = await api.get('/closeout/export', { params: { event_id: eventId }, responseType: 'blob' });
    saveBlob(file, `closeout-${code || 'meeting'}-${stampOf()}.csv`);
  },
};

/** Where the close-out stands on its five steps: 0 before it starts, 4 when it is closed. */
export function stepOf(state) {
  const at = STEPS.indexOf(state);

  return at === -1 ? 0 : at;
}

/** Whether an editor's row offers to keep clips without a name: an administrator's, while the meeting is not closed, for clips still to name. The meeting's flag is the dialog's first step. */
export function mayKeep(row, board, administrator) {
  if (!administrator || !board) return false;

  return board.event?.closeout_state !== 'closed' && (row?.undecided ?? 0) > 0;
}

/** What went wrong on an editor's side and is shown although it does not keep a sign-off from being ready. */
export function problemsOf(row) {
  return ['sync_failed', 'copy_failed', 'deleted_locally'].filter((key) => (row?.[key] ?? 0) > 0);
}

/** The rows of one group, when a group was chosen; all of them otherwise. */
export function rowsOfGroup(rows, groupId) {
  if (groupId == null) return rows ?? [];

  return (rows ?? []).filter((row) => (row.group_ids ?? []).map(Number).includes(Number(groupId)));
}

/** The groups a row names, as one line. */
export const groupsOf = (row) => (row?.groups ?? []).join(', ');
