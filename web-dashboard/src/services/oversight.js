import { api } from './api';
import { parseDate } from '../ui/format';

// Live oversight (docs/upgrade/05-oversight.md): every number comes from the server, counted from
// the records; the page only chooses what to show and in what order.

/** The board is read again this often while it is on screen (05, section 4) */
export const REFRESH_MS = 10_000;

/** The lists a number opens: the status the server is asked for */
export const LIST_STATUS = { undecided: 'undecided', failed: 'failed', queued: 'unsynced', deleted: 'deleted_locally' };

// The client hands back the body of an answer, not the answer itself (services/api.js)
export const oversightService = {
  overview: (eventId) => api.get('/oversight/overview', { params: { event_id: eventId } }),
  groups: (eventId) => api.get('/oversight/groups', { params: { event_id: eventId } }),
  editors: (eventId, groupId = null) => api.get('/oversight/editors', { params: { event_id: eventId, ...(groupId != null ? { group_id: groupId } : {}) } }),
  clips: (eventId, userId, status) => api.get(`/oversight/editors/${userId}/clips`, { params: { event_id: eventId, status } }),
  exceptions: (eventId) => api.get('/oversight/exceptions', { params: { event_id: eventId } }),
  nudge: (eventId, userId, message) => api.post(`/oversight/editors/${userId}/nudge`, { message: message || null }, { params: { event_id: eventId } }),

  /** The editor board as the server sends it, saved as a file named for the meeting and the moment. */
  exportCsv: async (eventId, code) => {
    const file = await api.get('/oversight/export', { params: { event_id: eventId }, responseType: 'blob' });
    saveBlob(file, `oversight-${code || 'board'}-${stampOf()}.csv`);
  },
};

/** "20261228-1042": the moment of an export, in the server's way (UTC) */
export function stampOf(at = new Date()) {
  // The hyphen is written last in the class: written first, the whole class reads to Tailwind like a class name, and it made a broken rule
  return at.toISOString().slice(0, 16).replace(/[:T-]/g, '').replace(/^(\d{8})(\d{4})$/, '$1-$2');
}

/** A file the server sent, saved the way a browser saves one. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Failed copies and failed syncs together: the one "Failed" of the board */
export const failedOf = (counts) => counts.copy_failed + counts.sync_failed;

/** Named and waiting for the server, copying now included */
export const queuedOf = (counts) => counts.sync_queued + counts.syncing;

/** The columns of the editor board a person can sort by */
export const EDITOR_SORTS = ['name', 'card', 'loaded', 'renamed', 'undecided', 'queued', 'on_nas', 'backup', 'failed'];

const valueFor = {
  name: (row) => row.name.toLowerCase(),
  card: (row) => row.card?.minutes ?? -1,
  loaded: (row) => row.counts.loaded,
  renamed: (row) => row.counts.renamed,
  undecided: (row) => row.counts.undecided,
  queued: (row) => queuedOf(row.counts),
  on_nas: (row) => row.counts.on_nas,
  // The second copy (07, 6.3): the share of an editor's renamed clips on a backup disk; an editor the summary does not list sorts last
  backup: (row) => row.backup?.percent ?? -1,
  failed: (row) => failedOf(row.counts),
};

/**
 * The rows in the order asked for. With nothing asked for, the server's order stands: the people
 * who need help first (05, section 3.3), never a ranking of who did most.
 */
export function sortEditors(rows, sort) {
  if (!sort?.key || !EDITOR_SORTS.includes(sort.key)) return rows;
  const value = valueFor[sort.key];
  const sign = sort.dir === 'desc' ? -1 : 1;

  return [...rows].sort((a, b) => {
    const by = typeof value(a) === 'string' ? value(a).localeCompare(value(b)) : value(a) - value(b);

    return sign * by || a.name.localeCompare(b.name);
  });
}

/** The next sort after a header is pressed: the other way if it was already the one asked for. */
export function toggleSort(sort, key) {
  return sort?.key === key && sort.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' };
}

/** The editors whose name, device or number has the words typed. */
export function searchEditors(rows, query) {
  const words = String(query || '').trim().toLowerCase();

  if (!words) return rows;

  return rows.filter((row) => [row.name, row.agent_id, row.phone].some((field) => String(field || '').toLowerCase().includes(words)));
}

/** How much help a row needs: red for footage at risk or a camera long kept waiting, amber for the rest, nothing for a row at peace. */
export function urgencyOf(row) {
  const overdueLong = row.card?.overdue && row.card.minutes > 40;
  const urgent = row.counts.deleted_locally > 0 || overdueLong;

  if (urgent) return 'danger';
  if (row.alerts.length > 0) return 'warning';

  return 'neutral';
}

/** A group's card on the group board: red while a camera waits, amber while anything is to act on. */
export function groupUrgency(group) {
  if (group.cards_overdue > 0) return 'danger';
  if (group.needs_action > 0) return 'warning';

  return 'neutral';
}

/** A disk as the board shows it: { type, free, encryption } in words' pieces, or null without a computer. */
export function diskParts(disk) {
  if (!disk) return null;

  return { type: disk.type === 'ssd' ? 'ssd' : disk.type === 'hdd' ? 'hdd' : 'other', freeGb: disk.free_mb != null ? Math.round(disk.free_mb / 1024) : null, encryption: disk.encryption ?? null };
}

/** The hours of the day that have something, from the first to the latest, the gaps filled with zeros, in the viewer's time. */
export function fillHours(hourly) {
  const buckets = (hourly || []).map((bucket) => ({ ...bucket, at: parseDate(bucket.hour).getTime() })).filter((bucket) => Number.isFinite(bucket.at)).sort((a, b) => a.at - b.at);

  if (buckets.length === 0) return [];

  const filled = [];
  const hour = 3_600_000;
  let at = buckets[0].at;
  let index = 0;

  while (at <= buckets[buckets.length - 1].at && filled.length < 48) {
    const bucket = buckets[index];

    if (bucket && bucket.at === at) {
      filled.push(bucket);
      index += 1;
    } else {
      filled.push({ at, loaded: 0, renamed: 0 });
    }

    at += hour;
  }

  return filled;
}

/** What the clip is doing, as the list shows it: how it was taken in (when that went wrong), and where it is going. */
export function clipStates(clip) {
  const parts = [];

  if (clip.ingest_state !== 'local_verified') parts.push({ group: 'ingest', value: clip.ingest_state });
  parts.push({ group: 'storage', value: clip.storage_state });

  return parts;
}
