import { describe, expect, it, vi } from 'vitest';
import { OwnOversight, freshNotes } from './own';

const mine = {
  ok: true, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, updated_at: '2026-12-28T11:02:12.000000Z',
  counts: { loaded: 7, renamed: 3, undecided: 2, on_nas: 1, sync_queued: 1, syncing: 0, sync_failed: 1, copy_failed: 1, backlog_bytes: 5000 },
  card: { label: 'SD-014', minutes: 25, overdue: true }, alerts: ['card_overdue'], presence: 'online',
};

const note = (id: number, over: Record<string, unknown> = {}) => ({ id, type: 'nudge', severity: 'info', title: 'A nudge from Leader East', body: 'Card SD-014 is needed at camera 4', created_at: '2026-12-28T11:00:00.000000Z', read_at: null, ...over });

function setup(answers: { me?: unknown; notes?: unknown; read?: unknown }, over: Partial<Parameters<typeof Object>[0]> = {}) {
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const read: number[] = [];
  const remembered: number[] = [];
  let shown = 0;
  const api = {
    oversightMe: vi.fn(async () => {
      if (answers.me instanceof Error) throw answers.me;
      return answers.me ?? mine;
    }),
    notifications: vi.fn(async () => {
      if (answers.notes instanceof Error) throw answers.notes;
      return answers.notes ?? { unread: 0, notifications: [] };
    }),
    notificationRead: vi.fn(async (id: number) => {
      read.push(id);
      if (answers.read instanceof Error) throw answers.read;
      return { ok: true };
    }),
  };
  const own = new OwnOversight({
    api,
    send: (channel, payload) => sent.push({ channel, payload }),
    lastShownNoteId: over.lastShownNoteId,
    onShown: (id) => remembered.push(id),
    windowOpen: over.windowOpen ?? (() => true),
  });

  return { own, api, sent, read, remembered, notes: () => sent.filter((one) => one.channel === 'notify:note').map((one) => (one.payload as { id: number }).id) };
}

describe('what the server counts for this editor', () => {
  it('is sent to the window on every tick, as the server counted it', async () => {
    const { own, sent } = setup({});

    await own.refresh();

    expect(sent).toEqual([{ channel: 'oversight:me', payload: mine }]);
  });

  it('is not sent when the server cannot be read; the next tick asks again', async () => {
    const { own, sent, api } = setup({ me: new Error('away') });

    await own.refresh();
    expect(sent).toEqual([]);

    api.oversightMe.mockImplementationOnce(async () => mine);
    await own.refresh();
    expect(sent).toEqual([{ channel: 'oversight:me', payload: mine }]);
  });
});

describe('a note the server has told this person', () => {
  it('only unread ones newer than the last shown are notes to show, oldest first', () => {
    expect(freshNotes({ notifications: [note(5), note(3, { read_at: 'x' }), note(4), { id: 'x' }, null, note(2)] }, 2)).toEqual([note(4), note(5)]);
    expect(freshNotes({}, 0)).toEqual([]);
    expect(freshNotes({ notifications: 'nonsense' }, 0)).toEqual([]);
    expect(freshNotes({ notifications: [note(1)] }, 1)).toEqual([]);
  });

  it('is sent until the window says it has shown it, then marked read once and not sent again', async () => {
    const { own, notes, read, remembered } = setup({ notes: { notifications: [note(11), note(10)] } });

    await own.refresh();
    expect(notes()).toEqual([10, 11]);

    // Not yet shown: sent again, and nothing marked read
    await own.refresh();
    expect(notes()).toEqual([10, 11, 10, 11]);
    expect(read).toEqual([]);

    await own.shown(11);
    expect(read).toEqual([11]);
    expect(remembered).toEqual([11]);

    await own.refresh();
    expect(notes()).toEqual([10, 11, 10, 11]);
    expect(read).toEqual([11]);
  });

  it('shown out of order is taken as the newest, so a slow window loses nothing', async () => {
    const { own, read } = setup({ notes: { notifications: [note(1), note(2)] } });

    await own.shown(2);
    await own.shown(1);

    expect(read).toEqual([2]);
  });

  it('waits while the window is closed, and is shown when it opens', async () => {
    let open = false;
    const { own, notes } = setup({ notes: { notifications: [note(21)] } }, { windowOpen: () => open });

    await own.refresh();
    expect(notes()).toEqual([]);

    open = true;
    await own.refresh();
    expect(notes()).toEqual([21]);
  });

  it('a nudge already shown in an earlier run is not shown again', async () => {
    const { own, notes } = setup({ notes: { notifications: [note(30), note(31)] } }, { lastShownNoteId: 30 });

    await own.refresh();
    expect(notes()).toEqual([31]);
  });

  it('a read that does not reach the server is not retried here: the next tick does not send it again', async () => {
    const { own, notes, read } = setup({ notes: { notifications: [note(40)] }, read: new Error('away') });

    await own.refresh();
    await own.shown(40);
    await own.refresh();

    expect(read).toEqual([40]);
    expect(notes()).toEqual([40]);
  });
});

