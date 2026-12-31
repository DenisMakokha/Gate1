// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardWorkDue, ClearedPanel, TodayPage } from '../TodayPage';
import type { useToday } from '../useToday';
import type { Card, ClearCheck, ClearResult, Closeout, IngestView, OwnCounts, Plan, Seen } from '../types';

afterEach(cleanup);

type Today = ReturnType<typeof useToday>;

const MOUNT = '/Volumes/SD-014';
const drive = { id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: MOUNT, fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000, removable: true, bus: 'sd', device: 'disk4s1', serial: null };
const card: Card = { id: 31, label: 'SD-014', card_status: 'received', camera_number: 14, volume_id: drive.id, capacity_bytes: 63986471936, last_seen_at: null, last_editor: null, current_event_id: 7 };
const sighting = { volume_id: drive.id, label: 'SD-014', capacity_bytes: 63986471936, free_bytes: 12000000000, mount: MOUNT, filesystem: 'fat32' };
const plan: Plan = { files: 12, bytes: 62_616_964_910, unreadable: 0, skipped: [], estimateSeconds: 600 };

function seen(status: Card['card_status'] = 'received'): Seen {
  const known: Card = { ...card, card_status: status };

  return { drive, sighting, card: known, answer: { status: 'known', card: known, open_session: null } };
}

function view(state: IngestView['state'], over: Partial<IngestView> = {}): IngestView {
  return { sessionId: 88, cardId: 31, cardLabel: 'SD-014', volumeId: drive.id, mountPoint: MOUNT, eventName: 'Nairobi 2027', state, files: 12, bytesTotal: plan.bytes, bytesDone: plan.bytes, filesVerified: 12, filesFailed: 0, current: null, rateBytesPerSecond: 104_000_000, unsaid: 0, ...over };
}

const clean: Extract<NonNullable<IngestView['outcome']>, { kind: 'finished' }> = { kind: 'finished', state: 'completed', saidToServer: true, verified: 12, failed: [], seconds: 600 };
const finished = (over: Partial<IngestView> = {}) => view('done', { outcome: clean, ...over });
const files = Array.from({ length: 12 }, (_, at) => ({ mediaId: `MED-${at}`, path: `DCIM/100MEDIA/FILE00${at}.MP4`, size: 5_218_080_000 }));
const ok: ClearCheck = { ok: true, card: { id: 31, label: 'SD-014' }, files };
const copied = seen('copied');

/** Today's state as the hook would hold it, with the person's words as spies */
function today(over: Partial<Today> = {}): Today {
  return {
    cards: [], unreadable: null, notCard: null, ingest: null, plans: {}, clear: {}, clearing: null, cleared: null, busy: null, notice: null, held: 12, waiting: 0,
    start: vi.fn(async () => undefined), name: vi.fn(async () => undefined), relink: vi.fn(async () => undefined), pause: vi.fn(async () => undefined), resume: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined),
    checkClear: vi.fn(async () => undefined), clearCard: vi.fn(async () => undefined), askAgain: vi.fn(async () => null), dismissNotice: vi.fn(), dismissCleared: vi.fn(),
    copyAnyway: vi.fn(async () => undefined), dismissNotCard: vi.fn(),
    ...over,
  };
}

/** A card copied clean whose clear the server allows */
const clearable = (over: Partial<Today> = {}) => today({ cards: [copied], ingest: finished(), clear: { [MOUNT]: ok }, ...over });

describe('Today', () => {
  it('says the day is caught up when there is no card and nothing under way', () => {
    render(<TodayPage today={today()} meeting="Nairobi 2027" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Today');
    expect(screen.getByText('Meeting: Nairobi 2027')).toBeInTheDocument();
    expect(screen.getByText('All caught up.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy all' })).not.toBeInTheDocument();
  });

  it('shows a known card with what copying it would be, and Copy all starts it', async () => {
    const state = today({ cards: [seen()], plans: { [MOUNT]: plan } });

    render(<TodayPage today={state} meeting={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy all' }));

    expect(screen.getByText('12 clips · 58.3 GB')).toBeInTheDocument();
    expect(screen.getByText('Takes about 10 minutes')).toBeInTheDocument();
    await waitFor(() => expect(state.start).toHaveBeenCalledWith(MOUNT));
  });

  it('the person’s own numbers as the server counts them, and a nudge kept until dismissed', async () => {
    const own = { ok: true as const, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, updated_at: '2026-12-28T11:02:12.000000Z', counts: { loaded: 30, renamed: 21, undecided: 9, on_nas: 18, sync_queued: 3, syncing: 0, sync_failed: 0, copy_failed: 0, backlog_bytes: 0 }, card: null, alerts: [], presence: 'online' };
    const nudge = { id: 11, type: 'nudge', severity: 'info', title: 'A nudge from Leader East', body: 'Card SD-014 is needed at camera 4', created_at: '2026-12-28T11:00:00.000000Z', read_at: null };
    const alert = { id: 12, type: 'deleted_locally', severity: 'critical', title: 'Clip deleted locally', body: '1 clip(s) of Mary were deleted before reaching the server.', created_at: '2026-12-28T11:00:00.000000Z', read_at: null };
    const dismiss = vi.fn();
    const start = vi.fn();

    const { rerender } = render(<TodayPage today={today()} meeting="Nairobi 2027" own={null} />);

    // Nothing until the server has said
    expect(screen.queryByText('Yours in Nairobi 2027')).not.toBeInTheDocument();

    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={own} notes={[nudge, alert]} onNoteDismiss={dismiss} undecided={2} onStartTagging={start} />);

    const section = screen.getByRole('region', { name: 'Yours in Nairobi 2027' });

    expect(within(section).getByText('Loaded').nextElementSibling).toHaveTextContent('30');
    expect(within(section).getByText('Renamed').nextElementSibling).toHaveTextContent('21');
    expect(within(section).getByText('Still to name').nextElementSibling).toHaveTextContent('9');
    expect(within(section).getByText('Still to name').closest('div')).toHaveClass('border-warning');
    expect(within(section).getByText('On the server').nextElementSibling).toHaveTextContent('18');

    const nudgeNotice = screen.getByText('A nudge from your leader').closest('[role="status"]');

    expect(nudgeNotice).toHaveTextContent('A nudge from your leader — Card SD-014 is needed at camera 4');
    expect(screen.getByText('Needs attention now').closest('[role="status"]')).toHaveTextContent('Needs attention now — 1 clip(s) of Mary were deleted before reaching the server.');
    expect(screen.getAllByRole('button', { name: 'Name them now' })).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]);
    expect(dismiss).toHaveBeenCalledWith(11);
    fireEvent.click(screen.getAllByRole('button', { name: 'Name them now' })[0]);
    expect(start).toHaveBeenCalled();
  });

  it('at the close-out, says what is still asked of the person with the way to do it, and when nothing is', () => {
    const base = { ok: true as const, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, updated_at: '2026-12-28T11:02:12.000000Z', counts: { loaded: 30, renamed: 21, undecided: 9, on_nas: 18, sync_queued: 3, syncing: 0, sync_failed: 0, copy_failed: 0, backlog_bytes: 0 }, card: null, alerts: [], presence: 'online' };
    const started = '2026-12-28T10:30:00.000000Z';
    const at = (closeout: Partial<Closeout> = {}): OwnCounts => ({ ...base, closeout: { state: 'in_progress', started_at: started, signoff: 'open', undecided: 2, sync_pending: 1, ...closeout } });
    const start = vi.fn();

    const { rerender } = render(<TodayPage today={today()} meeting="Nairobi 2027" own={at({})} undecided={2} onStartTagging={start} />);

    // The meeting is closing: what is left, in the server's count, and the way to the next clip
    const banner = screen.getByText('The meeting is closing').closest('[role="status"]');

    expect(banner).toHaveTextContent('The meeting is closing — 2 clips still need a name · 1 is still on its way to the server.');
    fireEvent.click(within(banner as HTMLElement).getByRole('button', { name: 'Name the next clip' }));
    expect(start).toHaveBeenCalled();

    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={at({ undecided: 1, sync_pending: 0 })} undecided={1} onStartTagging={start} />);
    expect(screen.getByText('The meeting is closing').closest('[role="status"]')).toHaveTextContent('1 clip still needs a name.');

    // Nothing to name from here: said, without a way that cannot work
    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={at({ undecided: 0, sync_pending: 2 })} onStartTagging={start} />);
    expect(screen.getByText('The meeting is closing').closest('[role="status"]')).toHaveTextContent('0 clips still need a name · 2 are still on their way to the server.');
    expect(screen.queryByRole('button', { name: 'Name the next clip' })).not.toBeInTheDocument();

    // Nothing left on the person's side, then signed off, then the meeting closed
    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={at({ signoff: 'ready', undecided: 0, sync_pending: 0 })} />);
    expect(screen.getByText('Nothing left on your side').closest('[role="status"]')).toHaveTextContent('Nothing left on your side — Your leader signs you off when the close-out reaches you.');
    expect(screen.queryByText('The meeting is closing')).not.toBeInTheDocument();

    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={at({ state: 'ready', signoff: 'signed_off' })} />);
    expect(screen.getByText('You are signed off').closest('[role="status"]')).toHaveTextContent('You are signed off — Nothing more is asked of you for this meeting.');

    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={at({ state: 'closed', signoff: 'exempt' })} />);
    expect(screen.getByText('The meeting is closed').closest('[role="status"]')).toHaveTextContent('The meeting is closed — Clips can no longer be named or changed from this computer.');
    expect(screen.queryByText('You are exempt')).not.toBeInTheDocument();

    // Before the close-out starts, nothing of it is shown
    rerender(<TodayPage today={today()} meeting="Nairobi 2027" own={{ ...base, closeout: { state: 'not_started', started_at: null, signoff: null, undecided: 9, sync_pending: 3 } }} />);
    expect(screen.queryByText('The meeting is closing')).not.toBeInTheDocument();
  });

  it('says a card is being read, and that the server could not be asked, in the window’s words', () => {
    const unanswered: Seen = { drive, sighting, card: null, answer: { status: 'unanswered', message: 'connect ECONNREFUSED 10.0.0.5:443' } };

    render(<TodayPage today={today({ cards: [seen()], plans: { [MOUNT]: 'reading' } })} meeting={null} />);
    expect(screen.getByText('Reading the card…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy all' })).not.toBeInTheDocument();

    cleanup();
    render(<TodayPage today={today({ cards: [unanswered] })} meeting={null} />);
    expect(screen.getByText('The server cannot be reached. Try again when it answers.')).toBeInTheDocument();
    expect(screen.queryByText('connect ECONNREFUSED 10.0.0.5:443')).not.toBeInTheDocument();
  });

  it('names the clips that could not be read, on an empty card and on a full one', () => {
    const empty: Plan = { ...plan, files: 0, bytes: 0, unreadable: 2 };
    const full: Plan = { ...plan, files: 3, bytes: 400 * 1024 ** 3, unreadable: 1 };
    const { rerender } = render(<TodayPage today={today({ cards: [seen()], plans: { [MOUNT]: empty } })} meeting={null} />);

    expect(screen.getByText('There are no clips on this card. 2 could not be read.')).toBeInTheDocument();

    rerender(<TodayPage today={today({ cards: [seen()], plans: { [MOUNT]: full } })} meeting={null} />);
    expect(screen.getByText('3 clips · 400.0 GB')).toBeInTheDocument();
    expect(screen.getByText('1 could not be read', { selector: 'p' })).toHaveClass('text-warning');
  });

  it('under way: how far, how fast, how long, and the person’s two words', async () => {
    const half = 26_304_312_672;
    const state = today({ cards: [seen('copying')], ingest: view('copying', { bytesDone: half, filesVerified: 5, current: { path: 'DCIM/100MEDIA/FILE0006.MP4', bytesDone: 1_000_000_000, bytesTotal: 5_218_080_000 } }) });

    render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByText('Copying SD-014')).toBeInTheDocument();
    expect(screen.getByText('5 of 12 verified')).toBeInTheDocument();
    expect(screen.getByText('24.5 GB of 58.3 GB')).toBeInTheDocument();
    expect(screen.getByText('Copying FILE0006.MP4')).toBeInTheDocument();
    expect(screen.getByText('99 MB a second · about 6 minutes left')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '5 of 12 verified' })).toHaveAttribute('aria-valuetext', '24.5 GB of 58.3 GB');

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(state.pause).toHaveBeenCalledTimes(1));
    expect(state.cancel).toHaveBeenCalledTimes(1);
  });

  it('taken out: says to put it back, offers no way to go on, and still offers to stop', () => {
    const paused = view('paused', { pausedReason: 'card-removed', bytesDone: 26_304_312_672, filesVerified: 5, rateBytesPerSecond: null });

    render(<TodayPage today={today({ cards: [seen('copying')], ingest: paused })} meeting={null} />);

    expect(screen.getByText('SD-014 was taken out')).toBeInTheDocument();
    expect(screen.getByText('Put it back in and the copy goes on by itself. 5 of 12 clips are safe on this computer.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go on' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('paused for want of room, or by the person: the way on is offered', async () => {
    const state = today({ cards: [seen('copying')], ingest: view('paused', { pausedReason: 'no-room', bytesDone: 26_304_312_672, filesVerified: 5, rateBytesPerSecond: null }) });
    const { rerender } = render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByText('The disk has no room for the rest of this card. Make room, then go on.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go on' }));
    await waitFor(() => expect(state.resume).toHaveBeenCalledWith(MOUNT));

    rerender(<TodayPage today={today({ cards: [seen('copying')], ingest: view('paused', { pausedReason: 'person', bytesDone: 1, filesVerified: 1, rateBytesPerSecond: null }) })} meeting={null} />);
    expect(screen.getAllByText('Paused')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Go on' })).toBeInTheDocument();
  });

  it('finished clean, with the server’s word that the card may be cleared: that is what leads', () => {
    render(<TodayPage today={clearable()} meeting={null} />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('SD-014 can go back to the camera');
    expect(screen.getByText('Every clip on it is safe on this computer. Clearing removes them from the card.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Clear card' })).toHaveLength(1);
  });

  it('the clear is asked for, never done by one press', async () => {
    const state = clearable();

    render(<TodayPage today={state} meeting={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear card' }));

    const asking = screen.getByRole('dialog', { name: 'Clear SD-014?' });

    expect(within(asking).getByText('The 12 clips on SD-014 will be deleted from the card. They stay on this computer and go to the server as usual. Nothing else on the card is touched.')).toBeInTheDocument();
    expect(state.clearCard).not.toHaveBeenCalled();

    fireEvent.click(within(asking).getByRole('button', { name: 'Keep the clips' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(state.clearCard).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Clear card' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Clear SD-014?' })).getByRole('button', { name: 'Clear card' }));
    await waitFor(() => expect(state.clearCard).toHaveBeenCalledWith(MOUNT));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('what stands in the way of clearing is named, file by file, and may be asked again', async () => {
    const blocked: ClearCheck = { ok: false, reason: 'not-ready', message: 'Not every clip has a verified copy.', blocked: [{ media_id: 'MED-3', path: 'DCIM/100MEDIA/FILE0004.MP4', reason: 'copy_failed' }, { media_id: 'MED-7', path: null, reason: 'not_on_this_computer' }] };
    const state = clearable({ clear: { [MOUNT]: blocked } });

    render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('12 of 12 verified');
    expect(screen.getByText('2 clips are not ready: the copy failed, not on this computer.')).toBeInTheDocument();
    expect(screen.getByText('FILE0004.MP4 · the copy failed')).toBeInTheDocument();
    expect(screen.getByText('not on this computer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear card' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(state.checkClear).toHaveBeenCalledWith(MOUNT));
  });

  it('a card taken out before it could be cleared: put it back', () => {
    const gone: ClearCheck = { ok: false, reason: 'unknown-card', message: 'The card is not in.' };

    render(<TodayPage today={clearable({ clear: { [MOUNT]: gone } })} meeting={null} />);

    expect(screen.getByText('Put SD-014 back in to clear it.')).toBeInTheDocument();
  });

  it('a copy with files that failed: which, and never a clear', () => {
    const failed = [{ media_id: 'MED-3', path: 'DCIM/100MEDIA/FILE0004.MP4', reason: 'copy_failed', error: 'EIO' }, { media_id: 'MED-7', path: 'DCIM/100MEDIA/FILE0008.MP4', reason: 'copy_failed', error: 'EIO' }];
    const partial = view('done', { filesVerified: 10, filesFailed: 2, outcome: { kind: 'finished', state: 'partial', saidToServer: true, verified: 10, failed, seconds: 600 } });

    render(<TodayPage today={today({ cards: [copied], ingest: partial })} meeting={null} />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('10 of 12 verified');
    expect(screen.getByText('2 clips were not copied. Look at Issues, and do not clear the card.')).toBeInTheDocument();
    expect(screen.getByText('FILE0004.MP4 could not be copied')).toBeInTheDocument();
    expect(screen.getByText('FILE0008.MP4 could not be copied')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear card' })).not.toBeInTheDocument();
  });

  it('stopped: what is safe is said, and the card can be copied again from its own panel', async () => {
    const stopped = view('done', { filesVerified: 5, outcome: { kind: 'cancelled', saidToServer: true, verified: 5 } });
    const state = today({ cards: [seen()], plans: { [MOUNT]: plan }, ingest: stopped });

    render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByText('Stopped')).toBeInTheDocument();
    expect(screen.getByText('5 clips are on this computer. The card can be copied again any time.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy all' }));
    await waitFor(() => expect(state.start).toHaveBeenCalledWith(MOUNT));
  });

  it('cleared: the clean ending, the way to put it away, and a card that says it is empty', () => {
    const result: ClearResult = { ok: true, card: { id: 31, label: 'SD-014' }, deleted: files.map((file) => ({ mediaId: file.mediaId, path: file.path, sidecars: [] })), kept: [], saidToServer: true };
    const state = today({ cards: [seen('cleared')], cleared: result, ingest: finished() });

    render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByText('You can now take SD-014 out.')).toBeInTheDocument();
    expect(screen.getByText('12 clips cleared from the card. It can go back to the camera.')).toBeInTheDocument();
    expect(screen.getByText('SD-014 is empty and ready for the camera. Take it out when you like.')).toBeInTheDocument();
    expect(screen.queryByText('SD-014 can go back to the camera')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear card' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(state.dismissCleared).toHaveBeenCalled();
  });

  it('a clear that kept a file says what is still on the card, as the way back is not yet open', () => {
    const kept: ClearResult = { ok: true, card: { id: 31, label: 'SD-014' }, deleted: [], kept: [{ mediaId: 'MED-5', path: 'DCIM/100MEDIA/FILE0006.MP4', reason: 'EBUSY' }], saidToServer: true };

    render(<ClearedPanel result={kept} />);
    expect(screen.getByText('SD-014 still has 1 file on it')).toBeInTheDocument();
    expect(screen.getByText('The rest is cleared, and every clip is safe on this computer. Still on the card: FILE0006.MP4. Clear it again in a moment.')).toBeInTheDocument();

    cleanup();
    render(<TodayPage today={clearable({ clear: { [MOUNT]: { ok: true, card: { id: 31, label: 'SD-014' }, files: [files[5]] } } })} meeting={null} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('SD-014 has 1 clip left to clear');
  });

  it('while clearing: said so, with how far, and nothing to press', () => {
    render(<TodayPage today={clearable({ clearing: { cardId: 31, mountPoint: MOUNT, label: 'SD-014', done: 3, total: 12 } })} meeting={null} />);

    expect(screen.getByText('Clearing SD-014')).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '25%');
    expect(screen.queryByRole('button', { name: 'Clear card' })).not.toBeInTheDocument();
  });

  it('a card that cannot be read, and reports waiting for the server', () => {
    render(<TodayPage today={today({ unreadable: { drive, card: null, said: true }, waiting: 3 })} meeting={null} />);

    expect(screen.getByText('This card cannot be read')).toBeInTheDocument();
    expect(screen.getByText('Gate 1 could not read SD-014. Take it out and put it back in. If that does not help, keep it apart and tell your group leader.')).toBeInTheDocument();
    expect(screen.getByText('3 reports have not reached the server yet. They go when it answers.')).toBeInTheDocument();
  });

  it('a disk that does not look like a camera card: said so, with the way to copy it anyway and the way to leave it', async () => {
    const state = today({ notCard: { ...drive, label: 'CANON R5' } });

    const { rerender } = render(<TodayPage today={state} meeting={null} />);
    expect(screen.getByText('A disk is in')).toBeInTheDocument();
    expect(screen.getByText('A disk is in (CANON R5). It does not look like a camera card.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy anyway' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy anyway' }));
    expect(state.copyAnyway).toHaveBeenCalledWith(MOUNT);
    expect(state.dismissNotCard).not.toHaveBeenCalled();

    // A disk without a name of its own is spoken of by where it is
    rerender(<TodayPage today={{ ...state, notCard: { ...drive, label: '' } }} meeting={null} />);
    expect(screen.getByText('A disk is in (/Volumes/SD-014). It does not look like a camera card.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'It is not a card' }));
    expect(state.dismissNotCard).toHaveBeenCalledTimes(1);
    expect(state.copyAnyway).toHaveBeenCalledTimes(1);
  });

  it('a disk without a card in it is not spoken of', () => {
    render(<TodayPage today={today()} meeting={null} />);
    expect(screen.queryByText('A disk is in')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy anyway' })).not.toBeInTheDocument();
  });

  it('a refusal to start is said in the window’s words, and can be put away', () => {
    const state = today({ notice: { key: 1, tone: 'warning', text: 'The disk has no room for this card. 120 GB more is needed.' } });

    render(<TodayPage today={state} meeting={null} />);

    expect(screen.getByRole('status')).toHaveTextContent('The disk has no room for this card. 120 GB more is needed.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(state.dismissNotice).toHaveBeenCalled();
  });
});

describe('clips waiting for a name', () => {
  it('how many wait, and Start tagging is the one thing to do when no card asks for anything', () => {
    const onStartTagging = vi.fn();

    render(<TodayPage today={today()} meeting={null} undecided={3} onStartTagging={onStartTagging} />);

    expect(screen.getByText('3 clips are waiting for a name')).toBeInTheDocument();
    expect(screen.getByText('Name them and they are ready for the server.')).toBeInTheDocument();
    expect(screen.queryByText('All caught up.')).not.toBeInTheDocument();
    expect(screen.queryByText('Counted by this computer; the server will be asked again.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start tagging' }).className).toContain('bg-primary');
    fireEvent.click(screen.getByRole('button', { name: 'Start tagging' }));
    expect(onStartTagging).toHaveBeenCalledTimes(1);
  });

  it('one clip waiting is said as one; counted by this computer while the server is away, that is said too', () => {
    render(<TodayPage today={today()} meeting={null} undecided={1} undecidedKnownBy="this-computer" onStartTagging={vi.fn()} />);

    expect(screen.getByText('1 clip is waiting for a name')).toBeInTheDocument();
    expect(screen.getByText('Counted by this computer; the server will be asked again.')).toBeInTheDocument();
  });

  it('nothing waits: no panel, and the day is caught up', () => {
    render(<TodayPage today={today()} meeting={null} undecided={0} onStartTagging={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Start tagging' })).not.toBeInTheDocument();
    expect(screen.getByText('All caught up.')).toBeInTheDocument();
  });

  it('a card in the computer comes first: naming is the second thing to do, below what the card asks', () => {
    render(<TodayPage today={today({ cards: [seen()], plans: { [MOUNT]: plan } })} meeting={null} undecided={2} onStartTagging={vi.fn} />);

    const start = screen.getByRole('button', { name: 'Start tagging' });
    const copy = screen.getByRole('button', { name: 'Copy all' });

    expect(start.className).not.toContain('bg-primary');
    expect(copy.className).toContain('bg-primary');
    expect(copy.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('what a card asks for: its name, its copy, its way back to the camera; a card with nothing on it asks for nothing', () => {
    const blank: Plan = { ...plan, files: 0, bytes: 0 };

    expect(cardWorkDue(today({ ingest: view('copying') }))).toBe(true);
    expect(cardWorkDue(today({ cards: [seen()], plans: { [MOUNT]: plan } }))).toBe(true);
    expect(cardWorkDue(today({ cards: [{ ...seen(), card: null, answer: { status: 'unknown', card: null, relink_candidate: null, open_session: null } }] }))).toBe(true);
    expect(cardWorkDue(clearable())).toBe(true);
    expect(cardWorkDue(today({ cards: [seen()], plans: { [MOUNT]: blank } }))).toBe(false);
    expect(cardWorkDue(today({ cards: [seen('cleared')], plans: { [MOUNT]: blank } }))).toBe(false);
    expect(cardWorkDue(today({ cards: [seen()], plans: { [MOUNT]: 'reading' } }))).toBe(false);
    expect(cardWorkDue(today())).toBe(false);
  });
});

describe('the backup disk at the desk', () => {
  it('when it asks something of the person, Today says it with the way to Sync; otherwise nothing', () => {
    const { rerender } = render(<TodayPage today={today()} meeting="Nairobi 2027" />);

    expect(screen.queryByText(/backup disk/i)).not.toBeInTheDocument();

    const onGoSync = vi.fn();

    rerender(<TodayPage today={today()} meeting="Nairobi 2027" backupNotice={{ tone: 'primary', text: 'A new backup disk is plugged in. Mark it on Sync.' }} onGoSync={onGoSync} />);
    expect(screen.getByRole('status')).toHaveTextContent('A new backup disk is plugged in. Mark it on Sync.');
    fireEvent.click(screen.getByRole('button', { name: 'Go to Sync' }));
    expect(onGoSync).toHaveBeenCalled();

    // Something only to know: said, with no button
    rerender(<TodayPage today={today()} meeting="Nairobi 2027" backupNotice={{ tone: 'warning', text: 'ARCHIVE-2 is full. The backup team will see it.' }} onGoSync={onGoSync} />);
    expect(screen.getByRole('status')).toHaveTextContent('ARCHIVE-2 is full. The backup team will see it.');
    expect(screen.queryByRole('button', { name: 'Go to Sync' })).not.toBeInTheDocument();
  });
});
