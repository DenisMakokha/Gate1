import { api } from './api';
import { formatBytes } from '../ui/format';
import { saveBlob, stampOf } from './oversight';

// The backup team's dashboard (docs/upgrade/05-oversight.md, section 7; 03-api, "Backup disks"):
// the second copy of every renamed clip on the team's disks, made at each editor's desk. Every
// number is the server's; the page shows it and asks for the next step about a disk or a round.

/** The report is read again this often while it is on screen */
export const REFRESH_MS = 10_000;

/** A disk's standings, in the order of worst last (02, section 4.8) */
export const DISK_STATES = ['in_service', 'unmarked', 'needs_check', 'lost', 'retired'];

/** A round line's standings, in the order the team works through them (02, section 4.9) */
export const LINE_STATES = ['backing_up', 'pending', 'partial', 'done', 'skipped', 'missed'];

export const backupService = {
  report: (eventId) => api.get('/backup', { params: eventId != null ? { event_id: eventId } : {} }),
  /** What leaders need (05, section 7): the numbers of the editors the server lets them see, one line per editor */
  summary: (eventId) => api.get('/backup/summary', { params: eventId != null ? { event_id: eventId } : {} }),
  /** One editor's clips: those not yet on any disk, or those on one */
  clips: (userId, status) => api.get(`/backup/editors/${userId}/clips`, { params: { status } }),
  register: (disk) => api.post('/backup/disks', disk),
  update: (driveId, facts) => api.patch(`/backup/disks/${driveId}`, facts),
  assign: (driveId, userId) => api.post(`/backup/disks/${driveId}/assign`, { user_id: userId }),
  lost: (driveId, note) => api.post(`/backup/disks/${driveId}/lost`, { note }),
  found: (driveId) => api.post(`/backup/disks/${driveId}/found`),
  retire: (driveId) => api.post(`/backup/disks/${driveId}/retire`),
  skip: (eventId, at, userId, reason) => api.post('/backup/rounds/skip', { event_id: eventId, at, user_id: userId, reason }),
  saveSettings: (eventId, settings) => api.put('/backup/settings', { event_id: eventId, ...settings }),
  /** The report as a file, named for the meeting and the moment. */
  exportCsv: async (eventId, code) => {
    const file = await api.get('/backup/export', { params: { event_id: eventId }, responseType: 'blob' });

    saveBlob(file, `backup-${code || 'meeting'}-${stampOf()}.csv`);
  },
};

/** Who decides what a disk is: a backup lead or an administrator. The rest of the team reads, and skips a round line. */
export const mayDecide = (user) => Boolean(user?.roles?.some((role) => ['admin', 'backup-lead'].includes(role)));

/** A disk's size as a person reads it: terabytes from 1024 GB on, otherwise as the kit says it */
export function sizeOf(bytes) {
  const gb = 1024 ** 3;

  if (bytes == null || !Number.isFinite(Number(bytes))) return '—';
  if (bytes >= 1024 * gb) return `${(bytes / (1024 * gb)).toFixed(2)} TB`;

  return formatBytes(bytes);
}

/** Whole percent, 100 when there is nothing to do */
export const percentOf = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 100);

/** The summary's editors by id, for the rows of a leader's board */
export const backupByEditor = (summary) => new Map((summary?.editors ?? []).map((row) => [row.user_id, row]));

/** A group's share on a disk: the summary's numbers of the editors in it, added */
export function backupOfGroup(summary, groupId) {
  const rows = (summary?.editors ?? []).filter((row) => (row.group_ids ?? []).includes(groupId));
  const clips = rows.reduce((sum, row) => sum + (row.clips ?? 0), 0);
  const on_disk = rows.reduce((sum, row) => sum + (row.on_disk ?? 0), 0);

  return { clips, on_disk, percent: percentOf(on_disk, clips) };
}

/** The round of the day that is open now, if any */
export const currentRound = (rounds) => (rounds?.rounds ?? []).find((round) => round.state === 'open') ?? null;

/** An editor's line in the round that is open now: what may be skipped */
export const openLineOf = (rounds, userId) => (currentRound(rounds)?.lines ?? []).find((line) => line.user_id === userId && line.state === 'pending') ?? null;

/** The problems of the report as one short list of what to do, worst first */
export function toDoOf(problems) {
  const rank = { disk_full: 0, overdue: 1, no_disk: 2, copy_missing: 3, run_failed: 4, not_seen: 5, verification_due: 6, unmarked: 7, disk_nearly_full: 8 };

  return [...(problems ?? [])].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
}

/** When a round closes: at the next round's hour, or two hours on for the last one of the day (02, section 4.9) */
export function closesAt(hour, times) {
  const later = (times ?? []).filter((time) => time > hour);

  if (later.length > 0) return later[0];

  const [h, m] = hour.split(':').map(Number);

  return `${String((h + 2) % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The disks that may be brought to a desk now: in service */
export const usableDisks = (disks) => (disks ?? []).filter((disk) => disk.state === 'in_service');

/** How a run went, as the list of runs says it */
export const endReasons = ['finished', 'disk_full', 'disk_removed', 'stopped'];
