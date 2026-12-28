import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api } from '../../services/api';
import { problemsOf, rowsOfGroup, stepOf } from '../../services/closeout';
import Closeout from '../closeout/Closeout';

const meeting = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' };
const STARTED = '2026-12-28T09:00:00.000000Z';

const signoff = (id, state, over = {}) => ({ id, state, undecided_count: 0, sync_pending_count: 0, uploaded_untagged_count: 0, minutes: 31, ready_at: state === 'ready' ? STARTED : null, signed_off_by: null, signed_off_at: null, exempt_reason: null, ...over });
const editor = (n, over = {}) => ({
  user_id: n, name: ['Jane Wanjiru', 'Peter Kamau', 'Mary Njeri'][n - 1], phone: null, agent_id: `EDT-00${n}`, group_ids: n === 3 ? [2] : [1], groups: n === 3 ? ['Coast'] : ['Nairobi East'], presence: n === 2 ? 'off' : 'online',
  undecided: 2, sync_pending: 1, sync_failed: 1, copy_failed: 0, deleted_locally: 0, loaded: 7, renamed: 3, discarded: 1, on_nas: 1,
  signoff: signoff(10 + n, 'open'), may_sign: false, may_exempt: true, ...over,
});

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/**
 * The server for the close-out. `state` is where the meeting stands, and moves as the steps are taken.
 * `onRequest` may take an answer over.
 */
function closeoutServer({ state: first = 'in_progress', who = 'admin', onRequest } = {}) {
  const asked = [];
  const user = { id: 5, name: who === 'admin' ? 'Administrator' : who === 'team-lead' ? 'Coordinator' : 'Leader East', email: 'who@example.com', roles: [who] };
  let state = first;
  const live = () => state !== 'not_started';
  const rowsFor = (at) => ({
    not_started: [editor(1, { signoff: null, may_exempt: false }), editor(2, { signoff: null, may_exempt: false }), editor(3, { signoff: null, may_exempt: false })],
    in_progress: [editor(1), editor(2), editor(3, { signoff: signoff(13, 'ready'), may_sign: true })],
    ready: [editor(1, { signoff: signoff(11, 'signed_off', { signed_off_by: 'Coordinator', signed_off_at: STARTED, minutes: 45 }) }), editor(2, { signoff: signoff(12, 'exempt', { exempt_reason: 'Left the venue before the last card', signed_off_by: 'Administrator' }) }), editor(3, { signoff: signoff(13, 'signed_off', { signed_off_by: 'Administrator' }) })],
    closed: null,
  }[at] ?? null);
  const rows = rowsFor(first) ?? rowsFor('ready');
  rows.forEach((row) => { row.may_exempt = who === 'admin' && live(); });
  const mine = () => (who === 'group-leader' ? rows.slice(0, 2) : rows);

  let open = 0;

  const board = (extra = {}) => {
    const shown = mine();
    open = shown.filter((row) => row.signoff?.state === 'open').length;
    const ready = shown.filter((row) => row.signoff?.state === 'ready').length;

    return {
      event: {
        id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', closeout_state: state, closeout_started_at: live ? STARTED : null,
        closed_at: state === 'closed' ? '2026-12-28T11:30:00.000000Z' : null, closed_by: state === 'closed' ? 'Administrator' : null, end_date: '2027-01-03',
        minutes_since_start: live() ? 90 : null, open_signoffs: open, block_close: true, may_close: who === 'admin' && live() && state !== 'closed' && open === 0,
      },
      totals: { editors: shown.length, without_signoff: live() ? 0 : shown.length, open, ready, signed_off: shown.filter((row) => row.signoff?.state === 'signed_off').length, exempt: shown.filter((row) => row.signoff?.state === 'exempt').length, undecided: 4, sync_pending: 2, uploaded_untagged: 0 },
      editors: shown,
      may_start: who !== 'group-leader' && state === 'not_started',
      updated_at: '2026-12-28T10:31:00.000000Z',
      ...extra,
    };
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call, { state: () => state });
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events/active') return answer(config, 200, { event: meeting });

    if (config.url === '/closeout' && config.method === 'get') return answer(config, 200, board());

    if (config.url === '/closeout/start') {
      state = 'in_progress';
      rows.splice(0, rows.length, ...rowsFor('in_progress'));
      rows.forEach((row) => { row.may_exempt = who === 'admin'; });

      return answer(config, 200, board());
    }

    const sign = /^\/closeout\/signoffs\/(\d+)\/sign-off$/.exec(config.url);

    if (sign) {
      const row = rows.find((one) => one.signoff?.id === Number(sign[1]));

      row.signoff = { ...row.signoff, state: 'signed_off', signed_off_by: user.name, signed_off_at: '2026-12-28T10:31:00.000000Z' };
      row.may_sign = false;

      return answer(config, 200, board());
    }

    if (config.url === '/closeout/signoffs/bulk-sign') {
      const ready = mine().filter((row) => row.signoff?.state === 'ready' && (call.body.group_id == null || row.group_ids.includes(call.body.group_id)));

      ready.forEach((row) => { row.signoff = { ...row.signoff, state: 'signed_off', signed_off_by: user.name }; row.may_sign = false; });
      state = 'ready';

      return answer(config, 200, board({ signed: ready.length }));
    }

    const exempt = /^\/closeout\/signoffs\/(\d+)\/exempt$/.exec(config.url);

    if (exempt) {
      if (!call.body?.reason?.trim()) return refuse(config, 422, { message: 'The reason field is required.', errors: { reason: ['The reason field is required.'] } });

      const row = rows.find((one) => one.signoff?.id === Number(exempt[1]));

      row.signoff = { ...row.signoff, state: 'exempt', exempt_reason: call.body.reason, signed_off_by: user.name };
      row.may_exempt = false;
      if (mine().every((one) => one.signoff.state !== 'open')) state = 'ready';

      return answer(config, 200, board());
    }

    if (config.url === '/closeout/finish') {
      const open = mine().filter((row) => row.signoff?.state === 'open').length;

      if (open > 0) return refuse(config, 409, { ok: false, error: 'signoffs_open', message: `${open} editor(s) still have a sign-off open.`, count: open });

      state = 'closed';

      return answer(config, 200, board());
    }

    if (config.url === '/closeout/export') return { ...answer(config, 200, new Blob(['editor\nJane\n'])), data: new Blob(['editor\nJane\n']) };

    return answer(config, 200, {});
  };

  return { asked, get: (url) => asked.filter((call) => call.url === url) };
}

const open = () => render(<MemoryRouter><AuthProvider><ToastProvider><Closeout /></ToastProvider></AuthProvider></MemoryRouter>);
const toastWith = async (text) => {
  let found;

  await waitFor(() => {
    found = screen.getAllByRole('status').find((one) => one.textContent.includes(text));
    expect(found).toBeDefined();
  });

  return found;
};
const rowOf = (name) => screen.getByText(name).closest('tr');

describe('the Close-out page', () => {
  it('before anything starts, says what starting does, and the administrator starts it', async () => {
    const mine = closeoutServer({ state: 'not_started' });

    open();

    expect(await screen.findByText('The close-out has not started.')).toBeInTheDocument();
    expect(screen.getByText('Starting it uploads nothing. It makes a sign-off for every editor with clips, and shows here who has not finished.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'The five steps of the close-out' })).getByText('Not started').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(within(screen.getByRole('list', { name: 'The five steps of the close-out' })).queryAllByText('Clips to name')).toHaveLength(0);
    expect(screen.getByText('Clips to name')).toBeInTheDocument();
    expect(within(rowOf('Jane Wanjiru')).getByText('No sign-off yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download the record' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start the close-out' }));

    expect(await screen.findByText('Waiting for 2 editors.')).toBeInTheDocument();
    expect(mine.get('/closeout/start')).toHaveLength(1);
    expect(mine.get('/closeout/start')[0].body).toEqual({ event_id: 7 });
    expect(await toastWith('The close-out has started.')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'The five steps of the close-out' })).getByText('In progress').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(within(rowOf('Jane Wanjiru')).getByText('Open · 31 min')).toBeInTheDocument();
    expect(within(rowOf('Mary Njeri')).getByText('Ready to sign · 31 min')).toBeInTheDocument();
    expect(within(rowOf('Jane Wanjiru')).getByText('1 failed to reach the server')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download the record' })).toBeInTheDocument();
  });

  it('the coordinator signs an editor who is ready, and cannot exempt or close', async () => {
    const mine = closeoutServer({ who: 'team-lead' });

    open();

    await screen.findByText('Waiting for 2 editors.');

    expect(screen.queryByRole('button', { name: 'Exempt Jane Wanjiru' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign off Jane Wanjiru' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close the meeting' })).not.toBeInTheDocument();
    expect(screen.getByText('The meeting cannot close while a sign-off is open.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign off Mary Njeri' }));

    expect(await toastWith('Mary Njeri is signed off.')).toBeInTheDocument();
    expect(mine.get('/closeout/signoffs/13/sign-off')[0].body).toBeNull();
    expect(within(rowOf('Mary Njeri')).getByText('Signed')).toBeInTheDocument();
    expect(within(rowOf('Mary Njeri')).getByText('by Coordinator')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign off the ready editors' })).not.toBeInTheDocument();
  });

  it('the ready editors of a group are signed together, for the group chosen', async () => {
    const mine = closeoutServer({ who: 'team-lead' });

    open();

    await screen.findByText('Waiting for 2 editors.');
    fireEvent.change(screen.getByRole('combobox', { name: 'Group' }), { target: { value: '2' } });

    expect(screen.queryByText('Jane Wanjiru')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign off the ready editors' }));

    await waitFor(() => expect(mine.get('/closeout/signoffs/bulk-sign').at(-1)?.body).toEqual({ event_id: 7, group_id: 2 }));
    expect(await screen.findByText('No sign-off is open.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close the meeting' })).not.toBeInTheDocument();
    expect(screen.getByText('An administrator closes the meeting.')).toBeInTheDocument();
  });

  it('an administrator exempts an editor with a reason, which is kept and shown', async () => {
    const mine = closeoutServer();

    open();

    await screen.findByText('Waiting for 2 editors.');

    fireEvent.click(screen.getByRole('button', { name: 'Exempt Jane Wanjiru' }));

    const dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent('Exempt Jane Wanjiru');
    expect(within(dialog).getByRole('button', { name: 'Exempt' })).toBeDisabled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), { target: { value: '  Left the venue before the last card  ' } });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Exempt' }));

    expect(await toastWith('Jane Wanjiru is exempted.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mine.get('/closeout/signoffs/11/exempt')[0].body).toEqual({ reason: 'Left the venue before the last card' });
    expect(within(rowOf('Jane Wanjiru')).getByText('Exempt: Left the venue before the last card')).toBeInTheDocument();
    expect(await screen.findByText('Waiting for 1 editor.'), 'Peter still has a sign-off open').toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close the meeting' })).not.toBeInTheDocument();
  });

  it('a refusal to exempt says why, and the dialog stays', async () => {
    closeoutServer({ onRequest: (call) => call.url === '/closeout/signoffs/11/exempt' && ((config) => refuse(config, 409, { ok: false, error: 'signoff_signed', message: 'This editor is already signed off.' })) });

    open();

    await screen.findByText('Waiting for 2 editors.');

    fireEvent.click(screen.getByRole('button', { name: 'Exempt Jane Wanjiru' }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), { target: { value: 'Not needed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Exempt' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This editor is already signed off.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closing is asked for, and done only when the server agrees', async () => {
    const mine = closeoutServer({ state: 'ready' });

    open();

    expect(await screen.findByText('No sign-off is open.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close the meeting' }));

    const dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveTextContent('Close Nairobi 2027?');
    expect(dialog).toHaveTextContent('After closing, clips can no longer be named or changed from an editor’s computer.');
    expect(mine.get('/closeout/finish')).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close the meeting' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mine.get('/closeout/finish')[0].body).toEqual({ event_id: 7 });
    // The moment is written in the viewer's own time, as the kit writes every moment (CI runs in UTC, this machine does not)
    expect(await screen.findByText(/Closed on/)).toHaveTextContent(`Closed on ${absoluteTime('2026-12-28T11:30:00.000000Z')} by Administrator.`);
    expect(within(screen.getByRole('list', { name: 'The five steps of the close-out' })).getByText('Closed').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.queryByRole('button', { name: 'Close the meeting' })).not.toBeInTheDocument();
    expect(await toastWith('Nairobi 2027 is closed.')).toBeInTheDocument();
  });

  it('when the server still has an open sign-off, the closing is refused in its words', async () => {
    closeoutServer({ state: 'ready', onRequest: (call) => call.url === '/closeout/finish' && ((config) => refuse(config, 409, { ok: false, error: 'signoffs_open', message: '2 editor(s) still have a sign-off open.', count: 2 })) });

    open();

    await screen.findByText('No sign-off is open.');
    fireEvent.click(screen.getByRole('button', { name: 'Close the meeting' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close the meeting' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('2 editor(s) still have a sign-off open.');
  });

  it('a group leader sees their own groups only, and signs but never starts, exempts or closes', async () => {
    closeoutServer({ who: 'group-leader' });

    open();

    await screen.findByText('Waiting for 2 editors.');

    expect(screen.queryByText('Mary Njeri')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Exempt Jane Wanjiru' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close the meeting' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('combobox', { name: 'Group' })).getAllByRole('option').map((one) => one.textContent)).toEqual(['All groups', 'Nairobi East']);
  });

  it('says so when the close-out cannot be read, and tries again', async () => {
    let down = true;
    const mine = closeoutServer({ onRequest: (call) => down && call.url === '/closeout' && call.method === 'get' && ((config) => refuse(config, 503, { message: 'maintenance' })) });

    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('The close-out could not be read.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Waiting for 2 editors.')).toBeInTheDocument();
    expect(mine.get('/closeout')).toHaveLength(2);
  });

  it('with no meeting in progress, says so and offers Events', async () => {
    closeoutServer({ onRequest: (call) => call.url === '/events/active' && ((config) => answer(config, 200, { event: null })) });

    open();

    expect(await screen.findByText('There is no meeting in progress to close out.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Events' })).toBeInTheDocument();
  });
});

describe('the close-out as the page reads it', () => {
  it('finds the step of a state, and the first when the state is not known', () => {
    expect(stepOf('not_started')).toBe(0);
    expect(stepOf('in_progress')).toBe(2);
    expect(stepOf('closed')).toBe(4);
    expect(stepOf('elsewhere')).toBe(0);
  });

  it('names the problems of a row and the rows of a group', () => {
    expect(problemsOf({ sync_failed: 1, copy_failed: 0, deleted_locally: 2 })).toEqual(['sync_failed', 'deleted_locally']);
    expect(problemsOf({})).toEqual([]);
    expect(problemsOf(null)).toEqual([]);

    const rows = [{ user_id: 1, group_ids: [1] }, { user_id: 3, group_ids: ['2'] }];

    expect(rowsOfGroup(rows, null)).toEqual(rows);
    expect(rowsOfGroup(rows, 2)).toEqual([rows[1]]);
    expect(rowsOfGroup(undefined, 1)).toEqual([]);
  });
});
