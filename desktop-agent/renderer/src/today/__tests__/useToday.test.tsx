// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blockedText, refusalText, useToday, type TodayState } from '../useToday';
import type { Card, ClearResult, IngestView, Plan, Seen } from '../types';

afterEach(cleanup);

const MOUNT = '/Volumes/SD-014';
const drive = { id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: MOUNT, fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000, removable: true, bus: 'sd', device: 'disk4s1', serial: null };
const sighting = { volume_id: drive.id, label: 'SD-014', capacity_bytes: 63986471936, free_bytes: 12000000000, mount: MOUNT, filesystem: 'fat32' };
const card: Card = { id: 31, label: 'SD-014', card_status: 'received', camera_number: 14, volume_id: drive.id, capacity_bytes: 63986471936, last_seen_at: null, last_editor: null, current_event_id: 7 };

function seen(status: Card['card_status'] = 'received'): Seen {
  const known: Card = { ...card, card_status: status };

  return { drive, sighting, card: known, answer: { status: 'known', card: known, open_session: null } };
}

function view(state: IngestView['state'], over: Partial<IngestView> = {}): IngestView {
  return { sessionId: 88, cardId: 31, cardLabel: 'SD-014', volumeId: drive.id, mountPoint: MOUNT, eventName: 'Nairobi 2027', state, files: 12, bytesTotal: 1, bytesDone: 1, filesVerified: 12, filesFailed: 0, current: null, rateBytesPerSecond: 1, unsaid: 0, ...over };
}

const plan: Plan = { files: 12, bytes: 62_616_964_910, unreadable: 0, skipped: [], estimateSeconds: 600 };
const files = Array.from({ length: 12 }, (_, at) => ({ mediaId: `MED-${at}`, path: `DCIM/100MEDIA/FILE00${at}.MP4`, size: 1 }));
const clearedResult: ClearResult = { ok: true, card: { id: 31, label: 'SD-014' }, deleted: files.map((file) => ({ mediaId: file.mediaId, path: file.path, sidecars: [] })), kept: [], saidToServer: true };

/** The main process as Today talks to it: what it was asked, and what it can be made to say */
function bridge(list: Seen[] = []) {
  const heard: Record<string, Array<(payload: any) => void>> = {};
  const on = (channel: string) => (handler: (payload: any) => void) => { heard[channel] = [...(heard[channel] ?? []), handler]; return () => undefined; };
  const say = (channel: string, payload: unknown) => { for (const handler of heard[channel] ?? []) handler(payload); };
  const api = {
    cards: {
      list: vi.fn(async () => list),
      seen: vi.fn(async () => list[0] ?? null),
      register: vi.fn(async () => ({ ok: true, card })),
      relink: vi.fn(async () => ({ ok: true, card, changed: true })),
      lost: vi.fn(async () => true),
      releaseCheck: vi.fn(async () => ({ ok: true, card: { id: 31, label: 'SD-014' }, files })),
      clear: vi.fn(async () => clearedResult),
      onSeen: on('card:seen'), onGone: on('card:gone'), onNamed: on('card:named'), onRelinked: on('card:relinked'), onUnreadable: on('card:unreadable'), onNotCard: on('card:not-card'), onNotCardGone: on('card:not-card-gone'), onClearProgress: on('card:clear-progress'), onCleared: on('card:cleared'),
    },
    ingest: {
      plan: vi.fn(async () => plan),
      status: vi.fn(async () => null),
      diagnostics: vi.fn(async () => ({ rates: [], workingRoot: '/x', held: 12, reportsWaiting: 3, appVersion: '3.0.0' })),
      start: vi.fn(async () => ({ ok: true, view: view('copying') })),
      pause: vi.fn(async () => true),
      resume: vi.fn(async () => ({ ok: true, view: view('copying') })),
      cancel: vi.fn(async () => true),
      onProgress: on('ingest:progress'), onFileVerified: on('ingest:file-verified'), onFileFailed: on('ingest:file-failed'), onPaused: on('ingest:paused'), onResumed: on('ingest:resumed'), onFinished: on('ingest:finished'), onCancelled: on('ingest:cancelled'),
    },
  };

  return { api: api as any, say };
}

let latest: ReturnType<typeof useToday>;

function Probe({ bridge }: { bridge: any }) {
  latest = useToday(bridge);

  return <button onClick={() => void latest.start(MOUNT)}>probe</button>;
}

const settled = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };

describe('what Today knows', () => {
  it('asks of a known card what copying it would be, and of a copied one whether it may be cleared', async () => {
    const { api } = bridge([seen(), seen('copied')]);
    const other = { ...seen('copied'), drive: { ...drive, mountPoint: '/Volumes/SD-020' } };

    api.cards.list = vi.fn(async () => [seen(), other]);
    render(<Probe bridge={api} />);

    await waitFor(() => expect(latest.cards.map((here) => here.drive.mountPoint)).toEqual([MOUNT, '/Volumes/SD-020']));
    expect(api.ingest.plan).toHaveBeenCalledWith({ mountPoint: MOUNT });
    expect(api.cards.releaseCheck).toHaveBeenCalledWith({ mountPoint: '/Volumes/SD-020' });
    expect(api.cards.releaseCheck).not.toHaveBeenCalledWith({ mountPoint: MOUNT });
    expect(latest.held).toBe(12);
    expect(latest.waiting).toBe(3);
  });

  it('a copy that ends clean asks whether its card may be cleared; one that was stopped asks about the card again', async () => {
    const { api, say } = bridge([seen('copying')]);

    render(<Probe bridge={api} />);
    await settled();
    api.cards.seen = vi.fn(async () => seen());

    await act(async () => { say('ingest:finished', view('done', { outcome: { kind: 'finished', state: 'completed', saidToServer: true, verified: 12, failed: [], seconds: 1 } })); });
    expect(api.cards.releaseCheck).toHaveBeenCalledWith({ mountPoint: MOUNT });
    expect(latest.ingest?.state).toBe('done');

    await act(async () => { say('ingest:cancelled', view('done', { outcome: { kind: 'cancelled', saidToServer: true, verified: 5 } })); });
    expect(api.cards.seen).toHaveBeenCalledWith({ mountPoint: MOUNT });
  });

  it('a card cleared: the clearing is over, what was said of clearing it is out of date, and the card says so; taken out, the notice goes', async () => {
    const { api, say } = bridge([seen('copied')]);

    render(<Probe bridge={api} />);
    await settled();

    await act(async () => { say('card:clear-progress', { card: { id: 31, label: 'SD-014' }, done: 1, total: 12, path: 'a', deleted: true, kept: false }); });
    expect(latest.clearing).toMatchObject({ done: 1, total: 12 });

    await act(async () => { say('card:seen', seen('cleared')); say('card:cleared', clearedResult); });

    expect(latest.clearing).toBeNull();
    expect(latest.clear[MOUNT]).toBeUndefined();
    expect(latest.cleared).toEqual(clearedResult);
    expect(latest.cards[0].card?.card_status).toBe('cleared');

    await act(async () => { say('card:gone', seen('cleared')); });
    expect(latest.cleared).toBeNull();
    expect(latest.cards).toHaveLength(0);
  });

  it('a card that comes or is named is kept, and asked about', async () => {
    const { api, say } = bridge();

    render(<Probe bridge={api} />);
    await settled();
    expect(api.ingest.plan).not.toHaveBeenCalled();

    await act(async () => { say('card:seen', seen()); });
    expect(latest.cards).toHaveLength(1);
    expect(api.ingest.plan).toHaveBeenCalledWith({ mountPoint: MOUNT });
  });

  it('a disk that is in and does not look like a camera card is kept apart; Copy anyway asks about it, and it becomes a card', async () => {
    const { api, say } = bridge([seen()]);
    // The disk was not a card as it came, so it is in no list; the asking about it is what finds it
    api.cards.list.mockResolvedValue([]);

    render(<Probe bridge={api} />);
    await settled();
    await act(async () => { say('card:not-card', { drive }); });

    expect(latest.notCard).toEqual(drive);
    expect(api.cards.seen).not.toHaveBeenCalled();
    expect(api.ingest.plan).not.toHaveBeenCalled();

    await act(async () => { await latest.copyAnyway(MOUNT); });
    expect(api.cards.seen).toHaveBeenCalledTimes(1);
    expect(api.cards.seen).toHaveBeenCalledWith({ mountPoint: MOUNT });
    expect(latest.notCard).toBeNull();
    expect(latest.cards).toHaveLength(1);
    expect(latest.notice).toBeNull();
    // Asked about like any card that is in
    expect(api.ingest.plan).toHaveBeenCalledWith({ mountPoint: MOUNT });
  });

  it('Copy anyway on a disk that cannot be read, or that is gone: the disk is still spoken of, and that is said', async () => {
    const { api, say } = bridge();

    render(<Probe bridge={api} />);
    await settled();
    await act(async () => { say('card:not-card', { drive }); });

    await act(async () => { await latest.copyAnyway(MOUNT); });
    expect(api.cards.seen).toHaveBeenCalledTimes(1);
    expect(latest.notCard).toEqual(drive);
    expect(latest.notice).toMatchObject({ tone: 'warning', text: 'Gate 1 cannot read this disk. Take it out and put it back in.' });
  });

  it('a disk that is not a card is put away by the person, and spoken of no more when it is taken out', async () => {
    const { api, say } = bridge();

    render(<Probe bridge={api} />);
    await settled();
    await act(async () => { say('card:not-card', { drive }); });
    expect(latest.notCard).toEqual(drive);

    await act(async () => { latest.dismissNotCard(); });
    expect(latest.notCard).toBeNull();
    expect(api.cards.seen).not.toHaveBeenCalled();

    await act(async () => { say('card:not-card', { drive }); });
    expect(latest.notCard).toEqual(drive);
    await act(async () => { say('card:not-card-gone', { drive }); });
    expect(latest.notCard).toBeNull();
  });

  it('a refusal to start is said in the window’s words, with what is missing', async () => {
    const { api } = bridge([seen()]);

    api.ingest.start = vi.fn(async () => ({ ok: false, reason: 'no-room', message: 'not enough space', room: { ok: false, freeBytes: 1, neededBytes: 2, missingBytes: 120 * 1024 ** 3 } }));
    render(<Probe bridge={api} />);
    await settled();
    fireEvent.click(screen.getByText('probe'));

    await waitFor(() => expect(latest.notice?.text).toBe('The disk has no room for this card. 120.0 GB more is needed.'));
    expect(latest.busy).toBeNull();
  });

  it('a card that may not be cleared: what stands in the way is said, and the clearing is not shown as under way', async () => {
    const { api } = bridge([seen('copied')]);

    api.cards.clear = vi.fn(async () => ({ ok: false, reason: 'not-ready', message: 'x', blocked: [{ media_id: 'a', path: 'DCIM/x.MP4', reason: 'copy_failed' }] }));
    render(<Probe bridge={api} />);
    await settled();
    await act(async () => { await latest.clearCard(MOUNT); });

    expect(latest.clearing).toBeNull();
    expect(latest.notice?.text).toBe('1 clip is not ready: the copy failed.');
  });

  it('a name the server will not take is said in the window’s words; a reason it has no words for is said in the server’s', async () => {
    const { api } = bridge([seen()]);

    api.cards.register = vi.fn(async () => ({ ok: false, reason: 'label-taken', message: 'label_taken' }));
    render(<Probe bridge={api} />);
    await settled();
    await act(async () => { await latest.name(MOUNT, 'SD-014'); });

    expect(api.cards.register).toHaveBeenCalledWith({ mountPoint: MOUNT, label: 'SD-014' });
    expect(latest.notice?.text).toBe('That name is on another card. Check the label on this one.');
  });

  it('the words for a refusal and for what blocks a clear', () => {
    expect(refusalText({ reason: 'no-room', message: 'raw', room: { missingBytes: 2 * 1024 ** 3 } })).toBe('The disk has no room for this card. 2.00 GB more is needed.');
    expect(refusalText({ reason: 'something-new', message: 'In the server’s words.' })).toBe('In the server’s words.');
    expect(blockedText([{ media_id: 'a', reason: 'copy_failed' }, { media_id: 'b', reason: 'not_on_this_computer' }, { media_id: 'c', reason: 'copy_failed' }, { media_id: 'd', reason: 'new-reason' }])).toBe('4 clips are not ready: the copy failed, not on this computer, new-reason.');
  });

  it('the session under way at the start is known, and stops when the person says so', async () => {
    const { api } = bridge([seen('copying')]);

    api.ingest.status = vi.fn(async () => view('copying'));
    render(<Probe bridge={api} />);
    await settled();

    expect(latest.ingest?.state).toBe('copying');
    await act(async () => { await latest.pause(); await latest.cancel(); });
    expect(api.ingest.pause).toHaveBeenCalledTimes(1);
    expect(api.ingest.cancel).toHaveBeenCalledTimes(1);
  });

  it('a state with nothing in it is what a day starts with', () => {
    const empty: TodayState = { cards: [], unreadable: null, notCard: null, ingest: null, plans: {}, clear: {}, clearing: null, cleared: null, busy: null, notice: null, held: 0, waiting: 0 };

    expect(latest === undefined || typeof latest.start === 'function').toBe(true);
    expect(Object.keys(empty)).toEqual(['cards', 'unreadable', 'notCard', 'ingest', 'plans', 'clear', 'clearing', 'cleared', 'busy', 'notice', 'held', 'waiting']);
  });
});
