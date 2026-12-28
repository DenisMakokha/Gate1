import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import { kindOf, targetOf } from '../../services/notifications';
import { mayDecide, orderOf, previewOf, totalsOf } from '../../services/protection';
import Protection from '../protection/Protection';

const AT = '2026-12-28T10:00:00.000000Z';
const GB = 1024 ** 3;

const computer = (n, over = {}) => ({
  agent_id: n, editor_id: n, editor: ['Jane Wanjiru', 'Peter Kamau', 'Mary Njeri'][n - 1], computer: ['Jane’s MacBook Air', 'Peter’s ThinkPad', 'Mary’s MacBook Pro'][n - 1],
  online: n === 1, last_seen_at: n === 3 ? null : new Date().toISOString(), on_computer: 48, on_computer_bytes: 60 * GB, to_clean: 45, to_clean_bytes: 56 * GB, kept_back: 3, in_trash: 0, in_trash_bytes: 0, purged: 0, purged_bytes: 0, gone: 0,
  ...over,
});

/** A closed meeting as the server describes it */
function aMeeting(id, over = {}) {
  return {
    id, code: `NAIROBI-202${id}`, name: `Nairobi 202${id}`, in_progress: false, closed_at: AT, state: 'waiting', trash_from: '2026-12-31T10:00:00.000000Z', purge_from: '2027-01-07T10:00:00.000000Z', purge_after_days: 7,
    held: null, started_at: null, announced_at: null, finished_at: null, with_copies: 2, to_clean: 90, to_clean_bytes: 112 * GB, kept_back: 6, on_computer: 96, on_computer_bytes: 120 * GB, in_trash: 0, in_trash_bytes: 0, purged: 0, purged_bytes: 0, gone: 0,
    may_hold: true, may_release: false, may_start: true, computers: [computer(1), computer(2)],
    ...over,
  };
}

/** The board as the server writes it: a meeting in progress, one waiting, one cleaning with copies in the trash, one held, one done */
function aBoard(over = {}) {
  return {
    policy: { enabled: true, trash_after_days: 3, purge_after_days: 7, unkept: true },
    trash_folder: 'Gate 1 Trash',
    meetings: [
      aMeeting(7, { in_progress: true, state: 'open', closed_at: null, trash_from: null, purge_from: null, may_hold: false, may_start: false, with_copies: 3, to_clean: 0, to_clean_bytes: 0, kept_back: 0, on_computer: 150 }),
      aMeeting(6, { state: 'waiting' }),
      aMeeting(5, { state: 'cleaning', trash_from: '2026-12-27T10:00:00.000000Z', may_start: false, in_trash: 40, in_trash_bytes: 50 * GB, to_clean: 50, to_clean_bytes: 62 * GB, on_computer: 50 }),
      aMeeting(4, { state: 'held', held: { at: AT, by: 'Denis', reason: 'Legal asked to wait.' }, may_hold: false, may_release: true, may_start: false, trash_from: null, purge_from: null }),
      aMeeting(3, { state: 'done', to_clean: 0, to_clean_bytes: 0, kept_back: 0, on_computer: 0, on_computer_bytes: 0, purged: 120, purged_bytes: 1.5e12, in_trash: 0, may_start: false, with_copies: 0 }),
    ],
    updated_at: '2026-12-28T10:31:00.000000Z',
    ...over,
  };
}

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page. `who` is the person; `onRequest` may take an answer over; `failing` makes the board unreadable. */
function protectionServer({ who = 'admin', board = aBoard(), onRequest, failing = false, clearing = true } = {}) {
  const asked = [];
  const user = { id: 5, name: who === 'admin' ? 'Administrator' : 'Rose', email: 'who@example.com', roles: [who] };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params };

    asked.push(call);

    const taken = onRequest?.(call);

    // A custom adapter's answer is taken as it comes: a refusal has to be thrown, as the real adapters do
    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === '/cleanup/board' && call.method === 'get') {
      if (failing) refuse(config, 500, { message: 'Server Error' });

      return answer(config, 200, board);
    }
    if (call.url === '/settings/clear-card' && call.method === 'get') return answer(config, 200, { enabled: clearing });
    if (call.url === '/settings/clear-card' && call.method === 'put') {
      clearing = Boolean(call.body.enabled);

      return answer(config, 200, { ok: true, enabled: clearing });
    }
    if (call.url === '/cleanup/policy' && call.method === 'put') {
      if (call.body.purge_after_days === 0) refuse(config, 422, { ok: false, error: 'bad_setting', key: 'purge_after_days', message: 'purge_after_days is between 1 and 90.' });

      return answer(config, 200, { ok: true, settings: call.body });
    }
    if (/^\/cleanup\/meetings\/\d+\/hold$/.test(call.url)) return answer(config, 200, { ok: true, meeting: aMeeting(Number(call.url.split('/')[3]), { state: 'held', held: { at: AT, by: 'Administrator', reason: call.body.reason }, trash_from: null, purge_from: null, may_hold: false, may_release: true, may_start: false }) });
    if (/^\/cleanup\/meetings\/\d+\/release$/.test(call.url)) return answer(config, 200, { ok: true, meeting: aMeeting(Number(call.url.split('/')[3]), { state: 'waiting', held: null, trash_from: '2026-12-31T10:00:00.000000Z', purge_from: '2027-01-07T10:00:00.000000Z', may_hold: true, may_release: false, may_start: true }) });
    if (/^\/cleanup\/meetings\/\d+\/start$/.test(call.url)) return answer(config, 200, { ok: true, meeting: aMeeting(Number(call.url.split('/')[3]), { state: 'cleaning', trash_from: AT, may_start: false }) });

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked, user };
}

const dayFromNow = (days) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const renderPage = () => render(<MemoryRouter><AuthProvider><ToastProvider><Protection /></ToastProvider></AuthProvider></MemoryRouter>);
const section = (name) => screen.getByRole('heading', { name, level: 2 }).closest('section');
const rowOf = (name) => within(screen.getByRole('table', { name: 'Every meeting whose clips are on a computer' })).getByText(name).closest('tr');

describe('the helpers', () => {
  it('who decides; what a meeting closed today means; the meetings in the order a reader wants them', () => {
    expect(mayDecide({ roles: ['team-lead'] })).toBe(false);
    expect(mayDecide({ roles: ['admin'] })).toBe(true);
    expect(mayDecide(null)).toBe(false);

    const now = new Date('2026-12-28T10:00:00Z');
    expect(previewOf({ enabled: true, trash_after_days: 3, purge_after_days: 7 }, now)).toEqual({ trashOn: new Date('2026-12-31T10:00:00Z'), purgeOn: new Date('2027-01-07T10:00:00Z') });
    expect(previewOf({ enabled: false }, now)).toBeNull();

    expect(orderOf(aBoard().meetings).map((one) => one.id)).toEqual([7, 5, 4, 6, 3, 7].filter((id, at, all) => all.indexOf(id) === at));
  });

  it('the numbers of the closed meetings added up, the one in progress left out', () => {
    const totals = totalsOf(aBoard());

    expect(totals).toMatchObject({ meetings: 4, computers: 6, to_clean: 230, in_trash: 40, purged: 120, kept_back: 18 });
    expect(totalsOf(null)).toMatchObject({ meetings: 0, to_clean: 0 });
  });

  it('a note about the cleanup leads to Data protection and is named for it', () => {
    expect(targetOf({ type: 'cleanup', data: { cleanup: true, event_id: 7 } })).toBe('/data-protection');
    expect(kindOf({ type: 'cleanup', severity: 'info' })).toEqual({ label: 'Local cleanup', tone: 'primary' });
  });
});

describe('Data protection', () => {
  it('the switch that stops the clearing of cards everywhere: its standing said, and an administrator turns it after a word of what it means', async () => {
    const { asked } = protectionServer();
    renderPage();

    const card = (await screen.findByRole('heading', { name: 'Clearing cards' })).closest('section');

    expect(within(card).getByText('On')).toBeInTheDocument();
    expect(within(card).getByText(/A card may be cleared when every clip on it is safe/)).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Switch clearing off' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch clearing off for everyone?' });

    expect(within(dialog).getByText(/From then on no card is cleared, at any computer/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch it off' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/settings/clear-card' && call.method === 'put')?.body).toEqual({ enabled: false }));
    expect(await within(card).findByText('Off')).toBeInTheDocument();
    expect(within(card).getByText(/No card is cleared, at any computer/)).toBeInTheDocument();
    expect(screen.getByText('Clearing cards is switched off.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Switch clearing on' })).toBeInTheDocument();

    // The coordinator sees the standing and has no hand on it
    cleanup();
    protectionServer({ who: 'team-lead', clearing: false });
    renderPage();

    const theirs = (await screen.findByRole('heading', { name: 'Clearing cards' })).closest('section');

    expect(within(theirs).getByText('Off')).toBeInTheDocument();
    expect(within(theirs).getByText('Only an administrator switches it.')).toBeInTheDocument();
    expect(within(theirs).queryByRole('button')).not.toBeInTheDocument();
  });

  it('while the board is read: the shapes of what comes', () => {
    protectionServer();
    renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Data protection');
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
  });

  it('says the rule that is not a setting, the policy with what it means, the numbers, and every meeting with its standing', async () => {
    protectionServer();
    renderPage();

    expect(await screen.findByRole('table', { name: 'Every meeting whose clips are on a computer' })).toBeInTheDocument();
    expect(screen.getByText('The rule that never bends')).toBeInTheDocument();
    expect(screen.getByText(/A clip somebody kept leaves an editor’s computer only when it is on the server and on a backup disk/)).toBeInTheDocument();

    // The policy as the server has it, with the days filled in, and what it means for a meeting closed today
    expect(screen.getByRole('checkbox', { name: 'Clean editors’ computers after a meeting closes' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Also remove the clips nobody kept' })).toBeChecked();
    expect(screen.getByLabelText('Days after the closing before a copy goes to the trash')).toHaveValue(3);
    expect(screen.getByLabelText('Days a copy stays in the trash before it is purged for good')).toHaveValue(7);
    expect(screen.getByText(/So for a meeting closed today: copies go to the trash on .* and the first are purged on .*\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save the policy' })).toBeDisabled();

    // The numbers of the closed meetings
    const headline = section('Closed meetings');
    expect(within(headline).getByText('Computers holding clips').closest('div')).toHaveTextContent('6');
    expect(within(headline).getByText('Still to clean').closest('div')).toHaveTextContent('230');
    expect(within(headline).getByText('In the trash').closest('div')).toHaveTextContent('40');
    expect(within(headline).getByText('Purged').closest('div')).toHaveTextContent('120');
    expect(within(headline).getByText('Kept back').closest('div')).toHaveTextContent('18');

    // The meetings, the one in progress first, then what is cleaning now, held, waiting and done
    const table = screen.getByRole('table', { name: 'Every meeting whose clips are on a computer' });
    const names = within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent);

    expect(names[0]).toBe('Nairobi 2027NAIROBI-2027');
    expect(names[1]).toMatch(/^Nairobi 2025NAIROBI-2025 · closed 28 Dec/);
    expect(names.slice(1).map((one) => one.slice(0, 12))).toEqual(['Nairobi 2025', 'Nairobi 2024', 'Nairobi 2026', 'Nairobi 2023']);

    const inProgress = rowOf('Nairobi 2027');
    expect(within(inProgress).getByText('In progress')).toBeInTheDocument();
    expect(within(inProgress).getByText('After closing')).toBeInTheDocument();
    expect(within(inProgress).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument();

    const cleaning = rowOf('Nairobi 2025');
    expect(within(cleaning).getByText('Cleaning now')).toBeInTheDocument();
    expect(within(cleaning).getByText('40', { exact: false }).textContent).toBe('40');
    expect(within(cleaning).queryByRole('button', { name: 'Start today' })).not.toBeInTheDocument();

    const held = rowOf('Nairobi 2024');
    expect(within(held).getByText('Held')).toBeInTheDocument();
    expect(within(held).getByText('Held by Denis: Legal asked to wait.')).toBeInTheDocument();
    expect(within(held).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument();
    expect(within(held).getByRole('button', { name: 'Release' })).toBeInTheDocument();

    const waiting = rowOf('Nairobi 2026');
    expect(within(waiting).getByText('Waiting')).toBeInTheDocument();
    expect(within(waiting).getByText('Trash 31 Dec')).toBeInTheDocument();
    expect(within(waiting).getByText('Purge 7 Jan 2027')).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: 'Hold' })).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: 'Start today' })).toBeInTheDocument();

    expect(within(rowOf('Nairobi 2023')).getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Updated')).toBeInTheDocument();
  });

  it('an administrator changes the policy: the draft is sent as it stands, and a refusal is said where the person is', async () => {
    const { asked } = protectionServer();
    renderPage();

    const days = await screen.findByLabelText('Days after the closing before a copy goes to the trash');
    fireEvent.change(days, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Also remove the clips nobody kept' }));

    // The preview follows the draft, not the server
    expect(screen.getByText(`So for a meeting closed today: copies go to the trash on ${dayFromNow(10)}, and the first are purged on ${dayFromNow(17)}.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save the policy' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Save the policy' }));

    await waitFor(() => expect(asked.some((call) => call.url === '/cleanup/policy' && call.method === 'put')).toBe(true));
    expect(asked.find((call) => call.url === '/cleanup/policy').body).toEqual({ enabled: true, trash_after_days: 10, purge_after_days: 7, unkept: false });
    expect(await screen.findByText('The cleanup policy is saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save the policy' })).toBeDisabled();

    // A value the server refuses: its words, and the draft kept
    fireEvent.change(screen.getByLabelText('Days a copy stays in the trash before it is purged for good'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the policy' }));
    expect(await screen.findByText('purge_after_days is between 1 and 90.')).toBeInTheDocument();
    expect(screen.getByLabelText('Days a copy stays in the trash before it is purged for good')).toHaveValue(0);
  });

  it('an administrator may change their mind: Cancel puts the policy back as the server has it', async () => {
    protectionServer();
    renderPage();

    const days = await screen.findByLabelText('Days after the closing before a copy goes to the trash');
    fireEvent.change(days, { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByLabelText('Days after the closing before a copy goes to the trash')).toHaveValue(3);
    expect(screen.getByRole('button', { name: 'Save the policy' })).toBeDisabled();
  });

  it('a coordinator sees the policy as it stands and may do nothing about it, but may see the computers', async () => {
    protectionServer({ who: 'team-lead' });
    renderPage();

    const days = await screen.findByLabelText('Days after the closing before a copy goes to the trash');
    expect(days).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Clean editors’ computers after a meeting closes' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save the policy' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start today' })).not.toBeInTheDocument();

    fireEvent.click(within(rowOf('Nairobi 2026')).getByRole('button', { name: '2 computers' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Computers of Nairobi 2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Jane’s MacBook Air')).toBeInTheDocument();
    expect(within(dialog).getByText('Online')).toBeInTheDocument();
    expect(within(dialog).getByText('just now')).toBeInTheDocument();
    expect(within(dialog).getByRole('columnheader', { name: 'Last seen' })).toBeInTheDocument();
  });

  it('holding asks why, and the reason travels; releasing and starting today are asked for in a dialog that names what happens', async () => {
    const { asked } = protectionServer();
    renderPage();

    await screen.findByRole('table', { name: 'Every meeting whose clips are on a computer' });
    fireEvent.click(within(rowOf('Nairobi 2026')).getByRole('button', { name: 'Hold' }));

    const holdDialog = await screen.findByRole('dialog');
    expect(within(holdDialog).getByText('Hold the cleanup of Nairobi 2026')).toBeInTheDocument();
    expect(within(holdDialog).getByRole('button', { name: 'Hold the cleanup' })).toBeDisabled();

    fireEvent.change(within(holdDialog).getByLabelText('Why does it wait?'), { target: { value: 'Legal asked to wait.' } });
    fireEvent.click(within(holdDialog).getByRole('button', { name: 'Hold the cleanup' }));

    await waitFor(() => expect(asked.some((call) => call.url === '/cleanup/meetings/6/hold')).toBe(true));
    expect(asked.find((call) => call.url === '/cleanup/meetings/6/hold').body).toEqual({ reason: 'Legal asked to wait.' });
    expect(await screen.findByText('The cleanup of Nairobi 2026 is held.')).toBeInTheDocument();

    // The board takes the server's word at once
    const held = rowOf('Nairobi 2026');
    expect(await within(held).findByText('Held')).toBeInTheDocument();
    expect(within(held).getByText('Held by Administrator: Legal asked to wait.')).toBeInTheDocument();

    fireEvent.click(within(held).getByRole('button', { name: 'Release' }));
    const releaseDialog = await screen.findByRole('dialog');
    expect(within(releaseDialog).getByText('Release the cleanup of Nairobi 2026')).toBeInTheDocument();
    fireEvent.click(within(releaseDialog).getByRole('button', { name: 'Release it' }));
    expect(await screen.findByText('The cleanup of Nairobi 2026 is released.')).toBeInTheDocument();
    expect(await within(rowOf('Nairobi 2026')).findByText('Waiting')).toBeInTheDocument();

    fireEvent.click(within(rowOf('Nairobi 2026')).getByRole('button', { name: 'Start today' }));
    const startDialog = await screen.findByRole('dialog');
    expect(within(startDialog).getByText('Start the cleanup of Nairobi 2026 today')).toBeInTheDocument();
    expect(within(startDialog).getByText(/instead of from 31 Dec 2026\. Each stays in the trash 7 days/)).toBeInTheDocument();
    fireEvent.click(within(startDialog).getByRole('button', { name: 'Start today' }));
    expect(await screen.findByText('The cleanup of Nairobi 2026 starts today.')).toBeInTheDocument();
    expect(await within(rowOf('Nairobi 2026')).findByText('Cleaning now')).toBeInTheDocument();
  });

  it('a step the server refuses is said in the dialog, which stays open', async () => {
    protectionServer({ onRequest: (call) => (call.url === '/cleanup/meetings/6/hold' ? { status: 409, data: { ok: false, error: 'meeting_open', message: 'A meeting still in progress has no cleanup to hold.' } } : null) });
    renderPage();

    await screen.findByRole('table', { name: 'Every meeting whose clips are on a computer' });
    fireEvent.click(within(rowOf('Nairobi 2026')).getByRole('button', { name: 'Hold' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Why does it wait?'), { target: { value: 'Because.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hold the cleanup' }));

    expect(await within(dialog).findByText('A meeting still in progress has no cleanup to hold.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('with the policy off: every closed meeting says so, and nothing may be done about one', async () => {
    protectionServer({ board: aBoard({ policy: { enabled: false, trash_after_days: 3, purge_after_days: 7, unkept: true }, meetings: [aMeeting(6, { state: 'disabled', trash_from: '2026-12-31T10:00:00.000000Z', purge_from: '2027-01-07T10:00:00.000000Z' })] }) });
    renderPage();

    const row = (await screen.findByRole('table', { name: 'Every meeting whose clips are on a computer' })).querySelector('tbody tr');
    expect(await within(row).findByText('Policy off')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Hold' })).not.toBeInTheDocument();
    expect(screen.getByText('Nothing is removed while this is off.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Clean editors’ computers after a meeting closes' })).not.toBeChecked();
  });

  it('a board that cannot be read is said, with the way to try again; a refresh that does not arrive keeps what is shown', async () => {
    let failing = true;
    protectionServer({ onRequest: () => (failing ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderPage();

    expect(await screen.findByText('The board could not be read.')).toBeInTheDocument();

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Every meeting whose clips are on a computer' })).toBeInTheDocument();

    failing = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('The last refresh did not arrive. What is shown is as it was.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Every meeting whose clips are on a computer' })).toBeInTheDocument();
  });
});
