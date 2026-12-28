import { describe, expect, it } from 'vitest';
import { cleanupNotice, dayOf, type CleanupStatus } from '../cleanupNotice';

const quiet: CleanupStatus = { inTrash: 0, inTrashBytes: 0, purged: 0, purgedBytes: 0, nextPurgeIso: null, nextTrashIso: null, failed: 0, lastError: null };

describe('what Today says of this computer’s cleanup (04, section 17)', () => {
  it('says nothing until there is something to say', () => {
    expect(cleanupNotice(null)).toBeNull();
    expect(cleanupNotice(undefined)).toBeNull();
    expect(cleanupNotice(quiet)).toBeNull();
  });

  it('what is to come: the day the clips of the closed meeting go to the trash', () => {
    expect(cleanupNotice({ ...quiet, nextTrashIso: '2026-12-31T18:00:00.000Z' })).toEqual({
      tone: 'primary',
      text: 'From 31 Dec, the clips of the closed meeting that are on the server and on a backup disk go to this computer’s trash. Nothing else is touched.',
    });
  });

  it('what is in the trash: how many, how much, and the day each goes for good', () => {
    expect(cleanupNotice({ ...quiet, inTrash: 3, inTrashBytes: 3 * 851_968, purged: 2, nextPurgeIso: '2027-01-07T19:00:00.000Z' })).toEqual({
      tone: 'primary',
      text: '3 clips are in this computer’s trash (2.4 MB) and will be removed for good on 7 Jan. Each is on the server and on a backup disk.',
    });
    expect(cleanupNotice({ ...quiet, inTrash: 1, inTrashBytes: 851_968, nextPurgeIso: null })).toMatchObject({ text: expect.stringContaining('1 clip is in this computer’s trash (832 KB) and will be removed for good on a later day.') });
  });

  it('what was removed, once the trash is empty', () => {
    expect(cleanupNotice({ ...quiet, purged: 40, purgedBytes: 62_616_964_910 })).toEqual({ tone: 'primary', text: '40 clips were removed from this computer after the meeting closed (58.3 GB). Each is on the server and on a backup disk.' });
    expect(cleanupNotice({ ...quiet, purged: 1, purgedBytes: 851_968 })).toMatchObject({ text: expect.stringContaining('1 clip was removed from this computer') });
  });

  it('what went wrong comes first, with why', () => {
    expect(cleanupNotice({ ...quiet, failed: 2, lastError: 'EACCES: permission denied', inTrash: 5 })).toEqual({
      tone: 'warning',
      text: '2 clips could not be cleaned: EACCES: permission denied. They stay as they are and are tried again.',
    });
  });

  it('a day as a person reads it', () => {
    expect(dayOf('2026-12-31T18:00:00.000Z')).toMatch(/^(31 Dec|Dec 31)$/);
  });
});
