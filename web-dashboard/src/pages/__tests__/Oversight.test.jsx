import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api, server } from '../../services/api';
import Oversight from '../oversight/Oversight';

// The board as the server counts it for a meeting of two groups and three editors
// (the seed of backend/tests/Feature/OversightTest.php, as the answers are shaped in 03-api, section 7)
const NOW = '2026-12-28T11:02:12.000000Z';

const overview = {
  event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' },
  updated_at: NOW,
  headline: { loaded: 15, renamed: 10, undecided: 3, on_nas: 7, needs_action: 8 },
  cards_in_hand: 2,
  cards_overdue: 1,
  cards: [{ card_id: 14, label: 'SD-014', status: 'copied', editor_id: 1, minutes: 25, overdue: true }],
  editors_online: 1,
  editors_expected: 3,
  nas: { free_bytes: 654_729_775_616, free_share: 0.61, hours_left: 19 },
  hourly: [
    { hour: '2026-12-28T10:00:00.000000Z', loaded: 9, renamed: 5 },
    { hour: '2026-12-28T11:00:00.000000Z', loaded: 6, renamed: 5 },
  ],
  preview_backlog: { count: 0, oldest_minutes: 0 },
  open_issues: {},
};

const groups = {
  event: { id: 7, code: 'NAIROBI-2027' },
  updated_at: NOW,
  groups: [
    { group_id: 1, name: 'Nairobi East', editors_online: 1, editors_total: 2, cards_in_hand: 2, cards_overdue: 1, loaded: 10, renamed: 5, undecided: 3, on_nas: 2, failed: 2, decided_share: 0.5, needs_action: 6 },
    { group_id: 2, name: 'Coast', editors_online: 0, editors_total: 1, cards_in_hand: 0, cards_overdue: 0, loaded: 5, renamed: 5, undecided: 0, on_nas: 5, failed: 0, decided_share: 1.0, needs_action: 0 },
  ],
};

const jane = { user_id: 1, name: 'Jane W.', phone: '+254 712 000 001', agent_id: 'EDT-042', presence: 'online', last_seen_at: '2026-12-28T11:02:02.000000Z', card: { label: 'SD-014', minutes: 25, overdue: true }, counts: { loaded: 7, copying: 0, verified: 7, copy_failed: 1, renamed: 3, corrected: 0, discarded: 1, undecided: 2, sync_queued: 1, syncing: 0, on_nas: 1, sync_failed: 1, sync_stuck: 1, deleted_locally: 0, backlog_bytes: 5000 }, decided_share: 0.5, disk: { type: 'ssd', free_mb: 389_120, encryption: true }, alerts: ['card_overdue', 'sync_stuck', 'copy_failed'] };
const peter = { user_id: 2, name: 'Peter K.', phone: null, agent_id: 'EDT-017', presence: 'stale', last_seen_at: '2026-12-28T11:00:12.000000Z', card: { label: 'SD-007', minutes: 5, overdue: false }, counts: { loaded: 3, copying: 0, verified: 3, copy_failed: 0, renamed: 2, corrected: 0, discarded: 0, undecided: 1, sync_queued: 0, syncing: 0, on_nas: 1, sync_failed: 1, sync_stuck: 0, deleted_locally: 0, backlog_bytes: 1000 }, decided_share: 0.667, disk: { type: 'hdd', free_mb: 10_240, encryption: false }, alerts: ['sync_failed', 'offline_with_undecided', 'no_encryption', 'hard_disk', 'low_disk'] };
const mary = { user_id: 3, name: 'Mary N.', phone: null, agent_id: null, presence: 'off', last_seen_at: null, card: null, counts: { loaded: 5, copying: 0, verified: 5, copy_failed: 0, renamed: 5, corrected: 1, discarded: 0, undecided: 0, sync_queued: 0, syncing: 0, on_nas: 5, sync_failed: 0, sync_stuck: 0, deleted_locally: 0, backlog_bytes: 0 }, decided_share: 1.0, disk: null, alerts: [] };

const exceptions = {
  event: { id: 7, code: 'NAIROBI-2027' },
  updated_at: NOW,
  total: 8,
  exceptions: [
    { type: 'card_overdue', severity: 'warning', editor: { id: 1, name: 'Jane W.', agent_id: 'EDT-042' }, card: { label: 'SD-014', minutes: 25, overdue: true }, action: 'nudge', message: 'SD-014 has been in Jane W.’s computer for 25 minutes; the camera is waiting.' },
    { type: 'sync_stuck', severity: 'warning', editor: { id: 1, name: 'Jane W.', agent_id: 'EDT-042' }, count: 1, action: 'nudge', message: '1 clip(s) of Jane W. have failed to reach the server for over 15 minutes.' },
    { type: 'copy_problem', severity: 'warning', editor: { id: 1, name: 'Jane W.', agent_id: 'EDT-042' }, count: 1, action: 'view', message: '1 clip(s) of Jane W. could not be copied or read.' },
    { type: 'device_risk', severity: 'info', editor: { id: 2, name: 'Peter K.', agent_id: 'EDT-017' }, risk: 'no_encryption', action: 'view_device', message: 'No disk encryption on Peter K.’s computer.' },
    { type: 'offline_with_undecided', severity: 'info', editor: { id: 2, name: 'Peter K.', agent_id: 'EDT-017' }, count: 1, action: 'call', phone: '+254 733 000 002', message: 'Peter K. is stale with 1 clip(s) still to name.' },
  ],
};

const undecidedClips = {
  ok: true, event: { id: 7, code: 'NAIROBI-2027' }, editor: { id: 1, name: 'Jane W.' }, status: 'undecided',
  clips: [
    { media_id: 'MED-2', clip_tag: null, filename: 'C0002.MP4', ingest_state: 'local_verified', tag_status: 'pending', storage_state: 'not_queued', size_bytes: 1_048_576, copied_at: '2026-12-28T11:01:00.000000Z', storage_failed_at: null },
    { media_id: 'MED-1', clip_tag: null, filename: 'C0001.MP4', ingest_state: 'local_verified', tag_status: 'pending', storage_state: 'not_queued', size_bytes: 500_000, copied_at: '2026-12-28T10:01:00.000000Z', storage_failed_at: null },
  ],
};

const leader = { id: 9, name: 'Leader East', email: 'leader@example.com', roles: ['group-leader'] };
const event = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' };

// The second copy as the server sums it up for this leader (07, 6.3e): Jane half on a disk and overdue, Peter complete, Mary three of four
const backupLine = (user_id, clips, on_disk, group_ids, extra = {}) => ({ user_id, name: ['', 'Jane W.', 'Peter K.', 'Mary N.'][user_id], groups: group_ids.map((id) => ['', 'Nairobi East', 'Coast'][id]), group_ids, clips, on_disk, percent: Math.round((on_disk / clips) * 100), new_clips: clips - on_disk, current_disk: null, last_backup_at: null, overdue: false, running: null, ...extra });
const backupSummary = {
  event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' },
  team: { editors: 3, clips: 10, on_disk: 7, percent: 70, not_yet: 3, overdue: 1, disks_in_use: 2, next_round: '13:00' },
  editors: [backupLine(1, 4, 2, [1], { overdue: true }), backupLine(2, 2, 2, [1]), backupLine(3, 4, 3, [2])],
};

const answer = (config, status, data, headers = {}) => ({ status, data, statusText: '', headers, config });
const hourLabel = (hour) => new Date(hour).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** What the server answers each address, and a record of what was asked. `onRequest` may take over an answer. */
function oversightServer({ onRequest, event: active = event, who = leader } = {}) {
  const calls = [];
  const asked = [];

  const respond = async (config) => {
    const url = config.url;
    const params = config.params || {};
    const body = config.data ? JSON.parse(config.data) : null;
    const call = { method: config.method, url, params, body, responseType: config.responseType };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (url === '/auth/me') return answer(config, 200, { user: who });
    if (url === '/events/active') return answer(config, 200, { event: active });
    if (url === '/oversight/overview') return answer(config, 200, overview);
    if (url === '/oversight/groups') return answer(config, 200, groups);
    if (url === '/oversight/exceptions') return answer(config, 200, exceptions);
    if (url === '/oversight/editors') {
      const rows = params.group_id === 1 ? [jane, peter] : params.group_id === 2 ? [mary] : [jane, peter, mary];

      return answer(config, 200, { ok: true, event: { id: 7, code: 'NAIROBI-2027' }, updated_at: NOW, editors: rows });
    }
    if (url === '/oversight/editors/1/clips') return answer(config, 200, params.status === 'undecided' ? undecidedClips : { ...undecidedClips, status: params.status, clips: [] });
    if (url === '/oversight/editors/1/nudge') return answer(config, 201, { ok: true, notification: { id: 11, type: 'nudge', body: body?.message || 'Your leader asks you to look at Gate 1 now.' } });
    if (url === '/oversight/export') return answer(config, 200, new Blob(['# meeting'], { type: 'text/csv' }), { 'content-disposition': 'attachment; filename="oversight-NAIROBI-2027-20261228-1102.csv"' });

    return answer(config, 200, {});
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    calls.push(config.url);

    return respond(config);
  };
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { calls, asked, get: (url) => asked.filter((call) => call.url === url) };
}

const open = () => render(
  <MemoryRouter>
    <AuthProvider>
      <ToastProvider>
        <Oversight />
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const editorBoard = () => screen.getByRole('table', { name: 'Editors' });
const editorNames = () => within(editorBoard()).getAllByRole('row').slice(1).map((row) => within(row).getAllByText(/^[A-Z][a-z]+ [A-Z]\.$/)[0].textContent);
const findBoard = () => screen.findByRole('table', { name: 'Groups' });

describe('the Oversight page', () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('the second copy on the board: the meeting’s share, who is overdue and the next round in the headline, a group’s share on its row, an editor’s on theirs; and no way to the Backup page for a group leader', async () => {
    oversightServer({ onRequest: (call) => call.url === '/backup/summary' && ((config) => answer(config, 200, backupSummary)) });

    open();

    const headline = await screen.findByRole('region', { name: 'Right now' });

    expect(await within(headline).findByText('On a backup disk: 7 of 10 · 70%')).toBeInTheDocument();
    expect(within(headline).getByText('1 editor overdue')).toHaveClass('text-warning');
    expect(within(headline).getByText('Next round 13:00')).toBeInTheDocument();
    expect(within(headline).queryByRole('button', { name: 'Open Backup' })).not.toBeInTheDocument();

    // A group's share is its editors' numbers, added
    const groupRows = within(await findBoard()).getAllByRole('row');

    expect(groupRows[1]).toHaveTextContent('4 · 67%');
    expect(groupRows[2]).toHaveTextContent('3 · 75%');

    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));
    const rows = within(editorBoard()).getAllByRole('row');

    expect(rows[1]).toHaveTextContent('2 · 50%');
    expect(rows[2]).toHaveTextContent('2 · 100%');
    expect(rows[3]).toHaveTextContent('3 · 75%');

    // The column sorts, the least backed up first, and the other way when asked again
    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Sort by Backup' }));

    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Mary N.', 'Peter K.']));
    expect(within(editorBoard()).getByRole('columnheader', { name: 'Backup' })).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(within(editorBoard()).getByRole('columnheader', { name: 'Backup' }).querySelector('button'));
    await waitFor(() => expect(editorNames()).toEqual(['Peter K.', 'Mary N.', 'Jane W.']));
  });

  it('the coordinator has the way from the board to the Backup page; a summary that does not come leaves the board as it was, without its columns', async () => {
    oversightServer({ who: { ...leader, name: 'Coordinator', roles: ['team-lead'] }, onRequest: (call) => call.url === '/backup/summary' && ((config) => answer(config, 200, backupSummary)) });

    open();

    expect(await screen.findByRole('button', { name: 'Open Backup' })).toBeInTheDocument();

    cleanup();
    oversightServer({ onRequest: (call) => call.url === '/backup/summary' && ((config) => refuse(config, 500, { message: 'Server Error' })) });
    open();

    await findBoard();
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));
    expect(screen.queryByText(/On a backup disk/)).not.toBeInTheDocument();
    expect(within(editorBoard()).queryByRole('columnheader', { name: 'Backup' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Groups' })).queryByRole('columnheader', { name: 'Backup' })).not.toBeInTheDocument();
  });

  it('shows the meeting as the server counted it: the headline, the groups with the most to act on first, the editors who need help first', async () => {
    oversightServer();

    open();

    await findBoard();
    expect(screen.getByRole('heading', { name: 'Oversight' })).toBeInTheDocument();

    // The headline
    const headline = screen.getByRole('region', { name: 'Right now' });
    expect(within(headline).getByText('15')).toBeInTheDocument();
    expect(within(headline).getByText('10')).toBeInTheDocument();
    expect(within(headline).getByText('7', { selector: '.tabular' })).toBeInTheDocument();
    expect(within(headline).getByText('Needs action').nextElementSibling).toHaveTextContent('8');
    expect(within(headline).getByText('2 cards in hand')).toBeInTheDocument();
    expect(within(headline).getByText('1 overdue')).toBeInTheDocument();
    expect(within(headline).getByText('1 of 3 editors online')).toBeInTheDocument();
    expect(within(headline).getByText(/Server 61 % free/)).toHaveTextContent('Server 61 % free · 19 h left at this pace');

    // The shape of the day, an hour at a time
    const hours = within(headline).getByRole('list', { name: /Each line is an hour/ });
    expect(hours).toHaveTextContent(`${hourLabel('2026-12-28T10:00:00Z')}9 · 5`);
    expect(hours).toHaveTextContent(`${hourLabel('2026-12-28T11:00:00Z')}6 · 5`);

    // The groups, busiest first
    const board = screen.getByRole('table', { name: 'Groups' });
    expect(within(board).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('button')[0].textContent)).toEqual(['Nairobi East', 'Coast']);
    expect(within(board).getByText('1 of 2 online')).toBeInTheDocument();

    // The editors, in the server's order: the camera waiting for its card before a computer that is slow and nearly full
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));
    const rows = within(editorBoard()).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('SD-014 · 25 min');
    expect(within(rows[1]).getByLabelText('overdue')).toHaveClass('bg-warning');
    expect(within(rows[1]).getByLabelText('overdue')).toHaveTextContent('!');
    expect(rows[1]).toHaveTextContent('Card overdue');
    expect(rows[2]).toHaveTextContent('Away');
    // The computer's disk and its lock are two lines, so one computer without a lock does not widen the column for all
    expect(within(rows[2]).getByText('hard disk · 10 GB')).toHaveClass('text-warning');
    expect(within(rows[2]).getByText('lock off')).toHaveClass('text-danger');
    expect(within(rows[1]).getByText('SSD · 380 GB')).toBeInTheDocument();
    expect(within(rows[1]).getByText('lock on')).toHaveClass('text-ink-secondary');
    expect(within(rows[2]).getByText('lock off')).toHaveClass('text-danger');
    expect(rows[2]).toHaveTextContent(/Away · last seen/);
    expect(rows[3]).toHaveTextContent('Off');
    expect(rows[3]).toHaveTextContent('No computer has reported yet.');

    // The time it was true, and the way to the lists
    expect(screen.getByText('Updated').querySelector('time')).toHaveAttribute('datetime', '2026-12-28T11:02:12.000Z');
    expect(within(editorBoard()).getByRole('button', { name: '2 clips to name' })).toBeInTheDocument();
    expect(within(editorBoard()).getByRole('button', { name: '2 clips that failed' })).toBeInTheDocument();
    expect(within(editorBoard()).getByRole('button', { name: 'Nudge Peter K.' })).toBeInTheDocument();
  });

  it('reads the board again every ten seconds while it is on screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const mine = oversightServer();

    open();
    await findBoard();
    expect(mine.get('/oversight/overview')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(mine.get('/oversight/overview')).toHaveLength(2);
    expect(mine.get('/oversight/editors')).toHaveLength(2);

    // The page gone, nothing more is asked
    expect(mine.get('/oversight/groups')).toHaveLength(2);
  });

  it('choosing a group asks for its editors only, and the choice can be cleared', async () => {
    const mine = oversightServer();

    open();
    await findBoard();

    fireEvent.click(within(screen.getByRole('table', { name: 'Groups' })).getByRole('button', { name: 'Nairobi East' }));

    await waitFor(() => expect(mine.get('/oversight/editors').at(-1).params).toEqual({ event_id: 7, group_id: 1 }));
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.']));

    fireEvent.click(within(editorBoard().closest('section')).getByRole('button', { name: 'Clear' }));

    await waitFor(() => expect(mine.get('/oversight/editors').at(-1).params).toEqual({ event_id: 7 }));
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));
  });

  it('a number opens the clips behind it, newest first', async () => {
    const mine = oversightServer();

    open();
    await findBoard();

    fireEvent.click(within(editorBoard()).getByRole('button', { name: '2 clips to name' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '2 clips to name · Jane W.' })).toBeInTheDocument();
    expect(mine.get('/oversight/editors/1/clips')[0].params).toEqual({ event_id: 7, status: 'undecided' });

    const list = within(dialog).getByRole('table');
    expect(within(list).getAllByRole('row')[1]).toHaveTextContent('C0002.MP4');
    expect(within(list).getAllByRole('row')[2]).toHaveTextContent('C0001.MP4');
    expect(within(list).getAllByRole('row')[1]).toHaveTextContent('1.0 MB');
    expect(within(dialog).getByRole('button', { name: 'Nudge Jane W.' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a nudge is sent with its words, or with none, and the leader is told it will be seen', async () => {
    const mine = oversightServer();

    open();
    await findBoard();

    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Nudge Jane W.' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Nudge Jane W.' })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Card SD-014 is needed at camera 4' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send the nudge' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Jane W. will see the nudge in Gate 1.');
    expect(mine.get('/oversight/editors/1/nudge')[0]).toMatchObject({ method: 'post', body: { message: 'Card SD-014 is needed at camera 4' }, params: { event_id: 7 } });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // The next nudge starts with no words: the last ones are not someone else's to read
    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Nudge Peter K.' }));
    const next = await screen.findByRole('dialog');
    expect(within(next).getByRole('textbox')).toHaveValue('');
    fireEvent.click(within(next).getByRole('button', { name: 'Send the nudge' }));
    await waitFor(() => expect(mine.get('/oversight/editors/2/nudge')).toHaveLength(1));
    expect(mine.get('/oversight/editors/2/nudge')[0].body).toEqual({ message: null });
  });

  it('a nudge the server refuses is said to be unsent, and the words are kept', async () => {
    oversightServer({ onRequest: (call) => call.url === '/oversight/editors/1/nudge' && ((config) => refuse(config, 403, { error: 'not_in_scope', message: 'This editor is not yours to nudge.' })) });

    open();
    await findBoard();

    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Nudge Jane W.' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Please look now' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send the nudge' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The nudge was not sent.');
    expect(within(dialog).getByRole('textbox')).toHaveValue('Please look now');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('a column sorts the board while it is asked for; with nothing asked for, the order of help stands', async () => {
    oversightServer();

    open();
    await findBoard();
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));

    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Sort by Undecided' }));
    expect(editorNames()).toEqual(['Mary N.', 'Peter K.', 'Jane W.']);
    expect(within(editorBoard()).getByRole('columnheader', { name: 'Undecided' })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(within(editorBoard()).getByRole('columnheader', { name: 'Undecided' }).querySelector('button'));
    expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']);
    expect(within(editorBoard()).getByRole('columnheader', { name: 'Undecided' })).toHaveAttribute('aria-sort', 'descending');

    fireEvent.click(within(editorBoard()).getByRole('button', { name: 'Sort by Editor' }));
    expect(editorNames()).toEqual(['Jane W.', 'Mary N.', 'Peter K.']);
  });

  it('finds a person by name', async () => {
    oversightServer();

    open();
    await findBoard();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a name' }), { target: { value: 'peter' } });
    expect(editorNames()).toEqual(['Peter K.']);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a name' }), { target: { value: 'nobody' } });
    expect(screen.getByText('No editor matches “nobody”.')).toBeInTheDocument();
  });

  it('what to do now: most urgent first, each with its button; Call shows the number on file; a computer can be looked at', async () => {
    oversightServer();

    open();
    await findBoard();

    const list = screen.getByRole('region', { name: 'What to do now' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('SD-014 has been in Jane W.’s computer for 25 minutes; the camera is waiting.');
    expect(within(items[0]).getByRole('button', { name: 'Nudge' })).toBeInTheDocument();
    expect(within(items[2]).getByRole('button', { name: 'View clips' })).toBeInTheDocument();
    expect(within(items[3]).getByRole('button', { name: 'View computer' })).toBeInTheDocument();

    fireEvent.click(within(items[4]).getByRole('button', { name: 'Call' }));
    const call = await screen.findByRole('dialog');
    expect(within(call).getByRole('link')).toHaveAttribute('href', 'tel:+254733000002');
    fireEvent.click(within(call).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(within(items[3]).getByRole('button', { name: 'View computer' }));
    const device = await screen.findByRole('dialog');
    expect(within(device).getByRole('heading', { name: 'Peter K.’s computer' })).toBeInTheDocument();
    expect(device).toHaveTextContent('EDT-017');
    expect(device).toHaveTextContent('lock off');
    fireEvent.click(within(device).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(within(items[2]).getByRole('button', { name: 'View clips' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('0 clips that failed · Jane W.'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Nothing here.');
  });

  it('presentation mode keeps the totals and leaves every name out', async () => {
    oversightServer();

    open();
    await findBoard();
    await waitFor(() => expect(editorNames()).toHaveLength(3));

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    expect(screen.getByRole('button', { name: 'Stop presenting' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('table', { name: 'Editors' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'What to do now' })).not.toBeInTheDocument();
    expect(screen.queryByText('Jane W.')).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Groups' })).toHaveTextContent('Nairobi East');
    expect(screen.getByText('15')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stop presenting' }));
    await waitFor(() => expect(editorNames()).toEqual(['Jane W.', 'Peter K.', 'Mary N.']));
  });

  it('the export asks for the file and saves it under the name the server gave', async () => {
    const mine = oversightServer();
    const urls = { made: [], gone: [] };
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn((blob) => { urls.made.push(blob); return 'blob:oversight'; }), writable: true, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn((url) => urls.gone.push(url)), writable: true, configurable: true });
    const clicked = [];
    const realCreate = document.createElement.bind(document);
    const createElement = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
      const node = realCreate(tag, options);
      if (tag === 'a') node.click = () => clicked.push(node.download);
      return node;
    });

    open();
    await findBoard();

    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The board is saved as a file.');
    expect(mine.get('/oversight/export')[0].responseType).toBe('blob');
    expect(clicked[0]).toMatch(/^oversight-NAIROBI-2027-\d{8}-\d{4}\.csv$/);
    expect(urls.made[0]).toBeInstanceOf(Blob);
    expect(urls.made).toHaveLength(1);

    createElement.mockRestore();
  });

  it('a server that cannot be read says so and offers to try again', async () => {
    let broken = true;
    oversightServer({ onRequest: (call) => broken && call.url.startsWith('/oversight/') && ((config) => refuse(config, 503, { message: 'maintenance' })) });

    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('The board could not be read.');
    expect(screen.queryByRole('table', { name: 'Groups' })).not.toBeInTheDocument();

    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await findBoard();
  });

  it('a refresh that does not arrive keeps the board and says the last one did not reach the server', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let broken = false;
    oversightServer({ onRequest: (call) => broken && call.url === '/oversight/overview' && ((config) => refuse(config, 503, { message: 'maintenance' })) });

    open();
    await findBoard();

    broken = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });

    expect(await screen.findByText('The last refresh did not reach the server. This is the board as it was.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Groups' })).toBeInTheDocument();
  });

  it('without a meeting, the page says so and offers the way to Events', async () => {
    oversightServer({ event: null });

    open();

    expect(await screen.findByText('No meeting is active. Start one on the Events page and its board appears here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Events' })).toBeInTheDocument();
  });
});
