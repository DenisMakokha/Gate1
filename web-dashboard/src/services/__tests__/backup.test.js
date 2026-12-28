import { describe, expect, it } from 'vitest';
import { backupByEditor, backupOfGroup, toDoOf } from '../backup';

// The helpers behind the leaders' numbers (07, 6.3e) and the order of what there is to do
describe('the leaders’ numbers of the summary', () => {
  const summary = {
    team: { editors: 3, clips: 10, on_disk: 7, percent: 70 },
    editors: [
      { user_id: 1, group_ids: [1], clips: 4, on_disk: 2 },
      { user_id: 2, group_ids: [1], clips: 2, on_disk: 2 },
      { user_id: 3, group_ids: [2, 5], clips: 4, on_disk: 3 },
    ],
  };

  it('a group’s share is its editors’ numbers, added; a group with nothing has nothing', () => {
    expect(backupOfGroup(summary, 1)).toEqual({ clips: 6, on_disk: 4, percent: 67 });
    expect(backupOfGroup(summary, 2)).toEqual({ clips: 4, on_disk: 3, percent: 75 });
    expect(backupOfGroup(summary, 9)).toEqual({ clips: 0, on_disk: 0, percent: 100 });
  });

  it('the editors by id, and nothing from nothing', () => {
    expect(backupByEditor(summary).get(2).on_disk).toBe(2);
    expect(backupByEditor(null).size).toBe(0);
    expect(backupOfGroup(undefined, 1)).toEqual({ clips: 0, on_disk: 0, percent: 100 });
  });
});

describe('the order of what there is to do', () => {
  it('is worst first: a full disk, an editor overdue, an editor without a disk, a file gone at a read-back, a run that failed, a disk not seen', () => {
    const problems = [
      { kind: 'not_seen', severity: 'warning' }, { kind: 'no_disk', severity: 'warning' }, { kind: 'disk_full', severity: 'danger' }, { kind: 'run_failed', severity: 'warning' }, { kind: 'overdue', severity: 'warning' }, { kind: 'copy_missing', severity: 'warning' },
    ];

    expect(toDoOf(problems).map((problem) => problem.kind)).toEqual(['disk_full', 'overdue', 'no_disk', 'copy_missing', 'run_failed', 'not_seen']);
    expect(toDoOf(undefined)).toEqual([]);
  });
});
