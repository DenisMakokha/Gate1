// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackupDiskCard, backupNotice } from '../BackupDiskCard';
import type { Backup } from '../useBackup';
import type { BackupView, BindAnswer } from '../types';

afterEach(cleanup);

const GB = 1024 ** 3;

const none: BackupView = { state: 'none', disk: { id: null, label: null }, message: null, online: true, askToStart: false, plan: null, run: null, last: null, reading: null };
const there: BackupView = { ...none, state: 'in_service', disk: { id: 2, label: 'ARCHIVE-2' } };

/** The disk as the hook holds it, with the person's words as spies */
function desk(view: BackupView | null, over: Partial<Backup> = {}): Backup {
  return { view, bind: vi.fn(async (): Promise<BindAnswer | null> => null), start: vi.fn(async () => true), stop: vi.fn(async () => true), ...over };
}

const card = () => document.querySelector('section[aria-label]') as HTMLElement | null;

describe('the backup disk at the desk', () => {
  it('shows nothing while nothing is plugged in, and nothing for a disk nobody registered', () => {
    const { container, rerender } = render(<BackupDiskCard backup={desk(null)} />);

    expect(container).toBeEmptyDOMElement();
    rerender(<BackupDiskCard backup={desk(none)} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('a disk the server has not said which it is: waiting, in the window’s words', () => {
    render(<BackupDiskCard backup={desk({ ...none, state: 'offline', disk: { id: null, label: 'ARCHIVE-2' }, online: false })} />);

    expect(screen.getByRole('status')).toHaveTextContent('A backup disk is plugged in. The server has not said which it is');
  });

  it('a registered disk that was never marked asks for the code, six characters; a wrong one is refused in the server’s word, the right one marks it', async () => {
    const bind = vi.fn(async (code: string): Promise<BindAnswer> => (code === 'K7M2QX' ? { ok: true, state: 'in_service', disk: { id: 2, label: 'ARCHIVE-2' } } : { ok: false, error: 'code_unknown', message: 'code_unknown.' }));
    const { rerender } = render(<BackupDiskCard backup={desk({ ...there, state: 'unmarked', message: 'ARCHIVE-2 cannot be written to.' }, { bind })} />);

    expect(screen.getByText('Mark this backup disk')).toBeInTheDocument();
    expect(screen.getByText(/they mark it, once, as ARCHIVE-2/)).toBeInTheDocument();
    const input = screen.getByLabelText('The code');
    const button = screen.getByRole('button', { name: 'Mark this disk' });

    expect(button).toBeDisabled();

    // Small letters and a dash come out as the code's own characters
    fireEvent.change(input, { target: { value: 'k7m2-qx!' } });
    expect((input as HTMLInputElement).value).toBe('K7M2QX');

    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(bind).toHaveBeenCalledWith('K7M2QX'));

    // Marked: the field is cleared, and the view that follows says what goes on the disk
    expect((input as HTMLInputElement).value).toBe('');

    rerender(<BackupDiskCard backup={desk({ ...there, plan: { to_copy: 12, bytes: 38.4 * GB } }, { bind })} />);
    expect(screen.getByText(/ARCHIVE-2 is plugged in. 12 clips \(38\.4 GB\) are new to go on it\./)).toBeInTheDocument();
  });

  it('a wrong code is said so, under the field, in the server’s own reason', async () => {
    const bind = vi.fn(async (): Promise<BindAnswer> => ({ ok: false, error: 'code_unknown', message: 'code_unknown.' }));
    render(<BackupDiskCard backup={desk({ ...there, state: 'unmarked' }, { bind })} />);

    fireEvent.change(screen.getByLabelText('The code'), { target: { value: 'NOPE99' } });
    fireEvent.submit(screen.getByLabelText('The code').closest('form')!);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That code does not belong to a disk registered for backup.'));
    expect(screen.getByLabelText('The code')).toHaveAttribute('aria-invalid', 'true');
  });

  it('a run under way says how many of how many, and offers Stop', () => {
    const backup = desk({ ...there, run: { planned: 48, copied: 12, failed: 0, skipped: 0, bytes: 38.4 * GB, percent: 25 } });

    render(<BackupDiskCard backup={backup} />);

    expect(card()).toHaveAttribute('aria-label', 'Copying to ARCHIVE-2');
    expect(screen.getByText('12 of 48 clips')).toBeInTheDocument();
    expect(screen.getByText('38.4 GB so far. Keep the disk plugged in.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(backup.stop).toHaveBeenCalled();
  });

  it('a read-back under way says how many files of how many, and how many did not read right', () => {
    render(<BackupDiskCard backup={desk({ ...there, reading: { done: 1204, total: 5311, wrong: 2 } })} />);

    expect(card()).toHaveAttribute('aria-label', 'Reading ARCHIVE-2 back');
    expect(screen.getByText('1204 of 5311 files')).toBeInTheDocument();
    expect(screen.getByText('2 files do not read as they should. The backup team will see it.')).toBeInTheDocument();
  });

  it('done: the clips now on the disk, and that it can be unplugged', () => {
    render(<BackupDiskCard backup={desk({ ...there, last: { planned: 12, copied: 12, failed: 0, skipped: 0, bytes: 38.4 * GB, reason: 'finished', message: null } })} />);

    expect(screen.getByRole('status')).toHaveTextContent('Done. 12 clips are now on ARCHIVE-2, and everything new is on it. You can unplug it.');
  });

  it('nothing new: so, and still that it can be unplugged; one clip said its own way', () => {
    const { rerender } = render(<BackupDiskCard backup={desk({ ...there, last: { planned: 0, copied: 0, failed: 0, skipped: 0, bytes: 0, reason: 'finished', message: null } })} />);

    expect(screen.getByRole('status')).toHaveTextContent('Nothing was new. Everything is on ARCHIVE-2. You can unplug it.');

    rerender(<BackupDiskCard backup={desk({ ...there, last: { planned: 1, copied: 1, failed: 0, skipped: 0, bytes: 2 * GB, reason: 'finished', message: null } })} />);
    expect(screen.getByRole('status')).toHaveTextContent('1 clip is now on ARCHIVE-2');
  });

  it('what did not copy, what is not on this computer, a full disk, a stopped run, and a lost one: each in its own words', () => {
    const last = (over: Partial<NonNullable<BackupView['last']>>) => ({ planned: 12, copied: 11, failed: 1, skipped: 0, bytes: 35 * GB, reason: 'finished' as const, message: null, ...over });
    const { rerender } = render(<BackupDiskCard backup={desk({ ...there, last: last({}) })} />);

    expect(screen.getByRole('status')).toHaveTextContent('1 clip did not copy. The backup team will see it; nothing to do here.');

    rerender(<BackupDiskCard backup={desk({ ...there, last: last({ failed: 0, skipped: 3 }) })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Done. 11 clips are now on ARCHIVE-2, and everything new is on it. You can unplug it.3 clips are not on this computer, so nothing went for them.');

    rerender(<BackupDiskCard backup={desk({ ...there, last: last({ failed: 0, reason: 'disk_full' }) })} />);
    expect(screen.getByRole('status')).toHaveTextContent('ARCHIVE-2 is full. Tell the backup team; they will bring another disk.');

    rerender(<BackupDiskCard backup={desk({ ...there, last: last({ failed: 0, copied: 12, reason: 'stopped' }) })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Stopped. 12 of 12 clips were copied before; what is on the disk counts.');

    rerender(<BackupDiskCard backup={desk({ ...there, state: 'lost', message: 'ARCHIVE-2 was marked lost. A backup lead must mark it found before it is used.' })} />);
    expect(screen.getByRole('status')).toHaveTextContent('ARCHIVE-2 was marked lost. A backup lead must mark it found before it is used.');
  });

  it('a disk that is not the usual one asks before anything goes on it, and says what would', () => {
    const backup = desk({ ...there, disk: { id: 3, label: 'ARCHIVE-4' }, askToStart: true, plan: { to_copy: 36, bytes: 412 * GB } });

    render(<BackupDiskCard backup={backup} />);

    expect(screen.getByText('Start a backup on ARCHIVE-4?')).toBeInTheDocument();
    expect(screen.getByText(/Only what is new goes on it: 36 clips \(412\.0 GB\)\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(backup.start).toHaveBeenCalled();
  });

  it('plugged in with nothing to do yet: one quiet line', () => {
    render(<BackupDiskCard backup={desk({ ...there, plan: { to_copy: 0, bytes: 0 } })} />);

    expect(screen.getByRole('status')).toHaveTextContent('ARCHIVE-2 is plugged in. Nothing is new to go on it.');
  });
});

describe('what Today says of the disk', () => {
  it('nothing, unless the person has something to do or to know', () => {
    expect(backupNotice(null)).toBeNull();
    expect(backupNotice(none)).toBeNull();
    expect(backupNotice({ ...there, state: 'offline' })).toBeNull();
    expect(backupNotice({ ...there, plan: { to_copy: 3, bytes: 1 } })).toBeNull();
    expect(backupNotice({ ...there, run: { planned: 3, copied: 1, failed: 0, skipped: 0, bytes: 1, percent: 33 } })).toBeNull();
    expect(backupNotice({ ...there, last: { planned: 3, copied: 3, failed: 0, skipped: 0, bytes: 1, reason: 'finished', message: null } })).toBeNull();
  });

  it('the code on Sync, a disk that is not the usual one, a full one, one that failed, a lost one', () => {
    expect(backupNotice({ ...there, state: 'unmarked' })).toEqual({ tone: 'primary', text: 'A new backup disk is plugged in. Mark it on Sync.' });
    expect(backupNotice({ ...there, askToStart: true })).toEqual({ tone: 'primary', text: 'ARCHIVE-2 is plugged in, but it is not the disk the backup team brings to your desk.' });
    expect(backupNotice({ ...there, last: { planned: 3, copied: 2, failed: 0, skipped: 0, bytes: 1, reason: 'disk_full', message: null } })).toEqual({ tone: 'warning', text: 'ARCHIVE-2 is full. The backup team will see it.' });
    expect(backupNotice({ ...there, last: { planned: 3, copied: 2, failed: 1, skipped: 0, bytes: 1, reason: 'finished', message: null } })).toEqual({ tone: 'warning', text: '1 clip did not copy to ARCHIVE-2. The backup team will see it.' });
    expect(backupNotice({ ...there, state: 'lost', message: 'Lost.' })).toEqual({ tone: 'warning', text: 'Lost.' });
  });
});
