import { describe, expect, it } from 'vitest';
import { kindOf, targetOf } from '../notifications';

// Where the server's notes lead and how they are named (05, section 5; 07, 6.3e)
describe('where a note leads', () => {
  it('a round of the backup leads the team to the Backup page, and a group leader, told of it through their own editors, to their board', () => {
    expect(targetOf({ type: 'backup_round', data: { backup: true, event_id: 7 } })).toBe('/backup');
    expect(targetOf({ type: 'backup_round', data: { backup: true, leaders: true, event_id: 7 } })).toBe('/oversight');
  });

  it('the rest as before: the close-out to its page, an editor’s matter to Oversight', () => {
    expect(targetOf({ type: 'signoff_ready', data: { closeout: true, event_id: 7 } })).toBe('/closeout');
    expect(targetOf({ type: 'card_overdue', data: { event_id: 7, editor_id: 1 } })).toBe('/oversight');
    expect(targetOf({ type: 'nudge' })).toBe('/oversight');
    expect(targetOf({ type: 'other' })).toBeNull();
  });
});

describe('how a note is named', () => {
  it('a round of the backup is a round, a warning when one is not done and good news otherwise', () => {
    expect(kindOf({ type: 'backup_round', severity: 'warning' })).toEqual({ label: 'Backup round', tone: 'warning' });
    expect(kindOf({ type: 'backup_round', severity: 'info' })).toEqual({ label: 'Backup round', tone: 'primary' });
  });
});
