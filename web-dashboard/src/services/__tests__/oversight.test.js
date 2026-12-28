import { describe, expect, it } from 'vitest';
import {
  EDITOR_SORTS, clipStates, failedOf, fillHours, groupUrgency, queuedOf, searchEditors, sortEditors, stampOf, toggleSort, urgencyOf,
} from '../oversight';

const counts = (over = {}) => ({ loaded: 0, copying: 0, verified: 0, copy_failed: 0, renamed: 0, corrected: 0, discarded: 0, undecided: 0, sync_queued: 0, syncing: 0, on_nas: 0, sync_failed: 0, sync_stuck: 0, deleted_locally: 0, backlog_bytes: 0, ...over });

const jane = { user_id: 1, name: 'Jane W.', agent_id: 'EDT-042', phone: '+254 700 1', presence: 'online', last_seen_at: null, card: { label: 'SD-014', minutes: 25, overdue: true }, counts: counts({ loaded: 7, renamed: 3, undecided: 2, sync_queued: 1, sync_failed: 1, copy_failed: 1, deleted_locally: 1 }), alerts: ['card_overdue', 'deleted_locally'], disk: { type: 'ssd', free_mb: 389_120, encryption: true } };
const peter = { user_id: 2, name: 'Peter K.', agent_id: 'EDT-017', phone: null, presence: 'stale', last_seen_at: '2026-12-28T10:58:00Z', card: { label: 'SD-007', minutes: 5, overdue: false }, counts: counts({ loaded: 3, renamed: 2, undecided: 1, on_nas: 1, sync_failed: 1 }), alerts: ['sync_failed', 'offline_with_undecided', 'low_disk'], disk: { type: 'hdd', free_mb: 10_240, encryption: false } };
const mary = { user_id: 3, name: 'Mary N.', agent_id: 'EDT-023', phone: null, presence: 'off', last_seen_at: null, card: null, counts: counts({ loaded: 5, renamed: 5, on_nas: 5 }), alerts: [], disk: null };

describe('the order of the editor board', () => {
  it('is the server\'s order, who needs help first, until a column is asked for', () => {
    const rows = [jane, peter, mary];

    expect(sortEditors(rows, { key: null, dir: 'asc' })).toBe(rows);
    expect(sortEditors(rows, { key: 'nonsense', dir: 'asc' })).toBe(rows);
    expect(sortEditors(rows, null)).toBe(rows);
    expect(EDITOR_SORTS).toEqual(['name', 'card', 'loaded', 'renamed', 'undecided', 'queued', 'on_nas', 'backup', 'failed']);
  });

  it('sorts by the share on a backup disk, an editor the summary does not list last, with the name as the tie-break', () => {
    const rows = [{ ...jane, backup: { percent: 50 } }, { ...peter, backup: { percent: 100 } }, { ...mary, backup: { percent: 50 } }];

    expect(sortEditors(rows, { key: 'backup', dir: 'asc' }).map((row) => row.name)).toEqual(['Jane W.', 'Mary N.', 'Peter K.']);
    expect(sortEditors(rows, { key: 'backup', dir: 'desc' }).map((row) => row.name)).toEqual(['Peter K.', 'Jane W.', 'Mary N.']);
    expect(sortEditors([{ ...jane, backup: null }, mary], { key: 'backup', dir: 'asc' }).map((row) => row.name)).toEqual(['Jane W.', 'Mary N.']);
  });

  it('sorts by a number either way, with the name as the tie-break', () => {
    expect(sortEditors([jane, peter, mary], { key: 'undecided', dir: 'asc' }).map((row) => row.name)).toEqual(['Mary N.', 'Peter K.', 'Jane W.']);
    expect(sortEditors([jane, peter, mary], { key: 'undecided', dir: 'desc' }).map((row) => row.name)).toEqual(['Jane W.', 'Peter K.', 'Mary N.']);
    expect(sortEditors([jane, peter, mary], { key: 'failed', dir: 'desc' }).map((row) => row.name)).toEqual(['Jane W.', 'Peter K.', 'Mary N.']);
    expect(sortEditors([peter, jane], { key: 'card', dir: 'desc' }).map((row) => row.name)).toEqual(['Jane W.', 'Peter K.']);
    expect(sortEditors([peter, jane, mary], { key: 'name', dir: 'desc' }).map((row) => row.name)).toEqual(['Peter K.', 'Mary N.', 'Jane W.']);
  });

  it('never changes the rows it was given', () => {
    const rows = [jane, peter, mary];

    sortEditors(rows, { key: 'name', dir: 'asc' });

    expect(rows[0]).toBe(jane);
  });

  it('turns over when the same header is pressed again', () => {
    expect(toggleSort({ key: null, dir: 'asc' }, 'loaded')).toEqual({ key: 'loaded', dir: 'asc' });
    expect(toggleSort({ key: 'loaded', dir: 'asc' }, 'loaded')).toEqual({ key: 'loaded', dir: 'desc' });
    expect(toggleSort({ key: 'loaded', dir: 'desc' }, 'loaded')).toEqual({ key: 'loaded', dir: 'asc' });
    expect(toggleSort({ key: 'loaded', dir: 'desc' }, 'failed')).toEqual({ key: 'failed', dir: 'asc' });
  });

  it('finds a person by name, device or number, and ignores case and spare spaces', () => {
    const rows = [jane, peter, mary];

    expect(searchEditors(rows, 'peter').map((row) => row.name)).toEqual(['Peter K.']);
    expect(searchEditors(rows, '  EDT-042 ').map((row) => row.name)).toEqual(['Jane W.']);
    expect(searchEditors(rows, '700').map((row) => row.name)).toEqual(['Jane W.']);
    expect(searchEditors(rows, '')).toBe(rows);
    expect(searchEditors(rows, 'nobody')).toEqual([]);
  });
});

describe('how much help a row needs', () => {
  it('is red when footage may be lost or a camera has long been kept waiting, amber for the rest, nothing at peace', () => {
    expect(urgencyOf(jane)).toBe('danger');
    expect(urgencyOf({ ...jane, counts: counts({ deleted_locally: 0 }), card: { label: 'SD-014', minutes: 25, overdue: true } })).toBe('warning');
    expect(urgencyOf({ ...jane, counts: counts(), card: { label: 'SD-014', minutes: 41, overdue: true } })).toBe('danger');
    expect(urgencyOf(peter)).toBe('warning');
    expect(urgencyOf(mary)).toBe('neutral');
  });

  it('a group is red while a camera waits, amber while anything is to act on', () => {
    expect(groupUrgency({ cards_overdue: 1, needs_action: 0 })).toBe('danger');
    expect(groupUrgency({ cards_overdue: 0, needs_action: 3 })).toBe('warning');
    expect(groupUrgency({ cards_overdue: 0, needs_action: 0 })).toBe('neutral');
  });

  it('the one Failed and the one Queued of the board', () => {
    expect(failedOf(jane.counts)).toBe(2);
    expect(queuedOf(jane.counts)).toBe(1);
    expect(queuedOf(counts({ sync_queued: 2, syncing: 1 }))).toBe(3);
  });
});

describe('the shape of the day', () => {
  it('fills the hours between the first and the latest with zeros, in order, and gives nothing for nothing', () => {
    const filled = fillHours([
      { hour: '2026-12-28T11:00:00Z', loaded: 6, renamed: 5 },
      { hour: '2026-12-28T09:00:00Z', loaded: 9, renamed: 5 },
    ]);

    expect(filled.map((bucket) => bucket.loaded)).toEqual([9, 0, 6]);
    expect(filled.map((bucket) => bucket.renamed)).toEqual([5, 0, 5]);
    expect(filled[1].at - filled[0].at).toBe(3_600_000);
    expect(fillHours([])).toEqual([]);
    expect(fillHours(null)).toEqual([]);
    expect(fillHours([{ hour: 'nonsense' }])).toEqual([]);
  });
});

describe('what a clip is doing', () => {
  it('is where it is going, and how it was taken in when that went wrong', () => {
    expect(clipStates({ ingest_state: 'local_verified', storage_state: 'queued', tag_status: 'tagged' })).toEqual([{ group: 'storage', value: 'queued' }]);
    expect(clipStates({ ingest_state: 'copy_failed', storage_state: 'not_queued', tag_status: 'pending' })).toEqual([{ group: 'ingest', value: 'copy_failed' }, { group: 'storage', value: 'not_queued' }]);
  });
});

describe('the moment of an export', () => {
  it('is written as the server writes it: the day, then the hour and minute, in UTC', () => {
    expect(stampOf(new Date('2026-12-28T10:42:05Z'))).toBe('20261228-1042');
  });
});
