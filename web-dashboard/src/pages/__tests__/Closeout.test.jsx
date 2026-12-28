import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api } from '../../services/api';
import { mayKeep, problemsOf, rowsOfGroup, stepOf } from '../../services/closeout';
import Closeout from '../closeout/Closeout';

const meeting = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' };
const STARTED = '2026-12-28T09:00:00.000000Z';
/** Jane's clips still to name, as the oversight board lists them */
const toName = [['C0001', 'FILE0001.MP4'], ['C0002', 'FILE0002.MP4'], ['C0003', 'FILE0003.MP4']].map(([tag, file], at) => ({ media_id: `MED-C${at + 1}`, clip_tag: tag, filename: file, ingest_state: 'local_verified', tag_status: 'pending', storage_state: 'not_queued', size_bytes: 521_808_000 + at, copied_at: `2026-12-27T1${at}:00:00.000000Z`, storage_failed_at: null }));

const signoff = (id, state, over = {}) => ({ id, state, undecided_count: 0, sync_pending_count: 0, uploaded_untagged_count: 0, minutes: 31, ready_at: state === 'ready' ? STARTED : null, signed_off_by: null, signed_off_at: null, exempt_reason: null, ...over });
const editor = (n, over = {}) => ({
  user_id: n, name: ['Jane Wanjiru', 'Peter Kamau', 'Mary Njeri'][n - 1], phone: null, agent_id: `EDT-00${n}`, group_ids: n === 3 ? [2] : [1], groups: n === 3 ? ['Coast'] : ['Nairobi East'], presence: n === 2 ? 'off' : 'online',
  undecided: 2, sync_pending: 1, untagged: { count: 0, stored: 0, pending: 0 }, sync_failed: 1, copy_failed: 0, deleted_locally: 0, loaded: 7, renamed: 3, discarded: 1, on_nas: 1,
  // The second copy (07, 6.3e): Jane a quarter on a disk, Peter none, Mary complete
  backup: n === 1 ? { clips: 4, on_disk: 1, percent: 25 } : n === 2 ? { clips: 2, on_disk: 0, percent: 0 } : { clips: 5, on_disk: 5, percent: 100 },
  signoff: signoff(10 + n, 'open'), may_sign: false, may_exempt: true, ...over,
});

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/**
 * The server for the close-out. `state` is where the meeting stands, and moves as the steps are taken.
 * `onRequest` may take an answer over.
 */
function closeoutServer({ state: first = 'in_progress', who = 'admin', keeping = false, onRequest } = {}) {
  const asked = [];
  const user = { id: 5, name: who === 'admin' ? 'Administrator' : who === 'team-lead' ? 'Coordinator' : 'Leader East', email: 'who@example.com', roles: [who] };
  let state = first;
  let allowed = keeping;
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
        minutes_since_start: live() ? 90 : null, open_signoffs: open, block_close: true, may_close: who === 'admin' && live() && state !== 'closed' && open === 0, untagged_allowed: allowed,
      },
      totals: { editors: shown.length, without_signoff: live() ? 0 : shown.length, open, ready, signed_off: shown.filter((row) => row.signoff?.state === 'signed_off').length, exempt: shown.filter((row) => row.signoff?.state === 'exempt').length, undecided: 4, sync_pending: 2, uploaded_untagged: shown.reduce((sum, row) => sum + (row.untagged?.count ?? 0), 0), backup_on_disk: shown.reduce((sum, row) => sum + row.backup.on_disk, 0), backup_clips: shown.reduce((sum, row) => sum + row.backup.clips, 0), backup_percent: Math.round((shown.reduce((sum, row) => sum + row.backup.on_disk, 0) / shown.reduce((sum, row) => sum + row.backup.clips, 0)) * 100) },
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

    if (config.url === '/closeout/untagged-allowed') {
      allowed = Boolean(call.body?.allowed);

      return answer(config, 200, { ok: true, event: { ...board().event, untagged_allowed: allowed } });
    }

    const clipsOf = /^\/oversight\/editors\/(\d+)\/clips$/.exec(config.url);

    if (clipsOf) return answer(config, 200, { ok: true, event: { id: 7, code: 'NAIROBI-2027' }, editor: { id: Number(clipsOf[1]), name: 'Jane Wanjiru' }, status: 'undecided', clips: toName });

    if (config.url === '/closeout/upload-untagged') {
      if (!allowed) return refuse(config, 403, { ok: false, error: 'untagged_upload_disabled', message: 'Keeping clips without a name is not allowed for this meeting.' });
      if (!call.body?.reason?.trim()) return refuse(config, 422, { ok: false, error: 'reason_required', message: 'Say why these clips are kept without a name.' });

      const queued = call.body.media_ids.filter((id) => id !== 'MED-C3');
      const row = rows[0];

      row.untagged = { ...row.untagged, count: queued.length, pending: queued.length };
      row.undecided = 0;

      return answer(config, 200, board({ queued, refused: call.body.media_ids.includes('MED-C3') ? [{ media_id: 'MED-C3', reason: 'already_going' }] : [] }));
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
  it('says what is on a backup disk, for the meeting and on each editor’s row, since a leader signs knowing whether the second copy is made', async () => {
    closeoutServer({ state: 'not_started' });

    open();

    expect(await screen.findByText('The close-out has not started.')).toBeInTheDocument();
    expect(screen.getByText(/On a backup disk: 6 of 11 \(55%\)/)).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Editors' })).getByRole('columnheader', { name: 'Backup' })).toBeInTheDocument();
    expect(rowOf('Jane Wanjiru')).toHaveTextContent('1 · 25%');
    expect(rowOf('Peter Kamau')).toHaveTextContent('0 · 0%');
    expect(within(rowOf('Peter Kamau')).getByText('· 0%')).not.toHaveClass('text-success');
    expect(within(rowOf('Mary Njeri')).getByText('· 100%')).toHaveClass('text-success');
  });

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

  it('an administrator keeps clips without a name: the editor’s clips are listed to choose from, a reason is asked for, and the server’s answer is shown clip by clip', async () => {
    const mine = closeoutServer({ keeping: true });

    open();
    await screen.findByText('Waiting for 2 editors.');

    expect(within(rowOf('Jane Wanjiru')).queryByText(/kept without a name/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep clips of Jane Wanjiru without a name' }));

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('Keep clips without a name · Jane Wanjiru')).toBeInTheDocument();
    expect(await within(dialog).findByRole('checkbox', { name: /C0001/ })).toBeInTheDocument();
    expect(mine.get('/oversight/editors/1/clips')[0]).toMatchObject({ method: 'get' });
    // Each clip is said by its code, the camera's file, its size and when it was copied
    expect(within(dialog).getByRole('checkbox', { name: /C0001/ })).toHaveAccessibleName(/FILE0001\.MP4/);
    expect(within(dialog).getByText('FILE0001.MP4')).toBeInTheDocument();
    expect(within(dialog).getAllByText('498 MB')).toHaveLength(3);
    expect(within(dialog).getByText(`Copied ${absoluteTime('2026-12-27T10:00:00.000000Z')}`)).toBeInTheDocument();

    // Nothing is chosen for the administrator, and nothing goes without a reason
    const send = () => within(dialog).getByRole('button', { name: /Keep \d+ clips?/ });

    expect(send()).toHaveTextContent('Keep 0 clips');
    expect(send()).toBeDisabled();
    expect(mine.get('/closeout/upload-untagged')).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: /C0001/ }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /C0002/ }));
    expect(send()).toHaveTextContent('Keep 2 clips');
    expect(send()).toBeDisabled();

    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), { target: { value: '  Filmed by mistake; the person asked for it to be kept. ' } });
    expect(send()).toBeEnabled();

    // Choose all, then one off again: the choice is the administrator's, each time
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Choose all 3 clips' }));
    expect(send()).toHaveTextContent('Keep 3 clips');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /C0003/ }));
    expect(send()).toHaveTextContent('Keep 2 clips');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /C0003/ }));

    fireEvent.click(send());

    expect(await within(dialog).findByText('2 clips are on their way to the server.')).toBeInTheDocument();
    expect(mine.get('/closeout/upload-untagged')[0].body).toEqual({ event_id: 7, media_ids: ['MED-C1', 'MED-C2', 'MED-C3'], reason: 'Filmed by mistake; the person asked for it to be kept.' });
    expect(within(dialog).getByText('C0003')).toBeInTheDocument();
    expect(within(dialog).getByText('— already on its way to the server')).toBeInTheDocument();
    expect(await toastWith('2 clips are on their way to the server.')).toBeInTheDocument();

    // The board after it: the editor's own line says what was kept, and nothing is on the server yet
    expect(within(rowOf('Jane Wanjiru')).getByText('2 clips kept without a name')).toBeInTheDocument();
    expect(within(rowOf('Jane Wanjiru')).queryByText(/on the server/)).not.toBeInTheDocument();
    expect(within(rowOf('Peter Kamau')).queryByText(/kept without a name/)).not.toBeInTheDocument();

    // Nothing is left to keep for Jane
    expect(screen.queryByRole('button', { name: 'Keep clips of Jane Wanjiru without a name' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('while the meeting does not allow it, the dialog offers to turn it on first; the clips are read only once it is on', async () => {
    const mine = closeoutServer({ keeping: false });

    open();
    await screen.findByText('Waiting for 2 editors.');
    fireEvent.click(screen.getByRole('button', { name: 'Keep clips of Jane Wanjiru without a name' }));

    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText('This meeting does not allow clips to be kept without a name yet. Turning it on is recorded with the meeting, and can be turned off again.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(mine.get('/oversight/editors/1/clips')).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn it on for this meeting' }));

    expect(await within(dialog).findByRole('checkbox', { name: /C0001/ })).toBeInTheDocument();
    expect(mine.get('/closeout/untagged-allowed')[0].body).toEqual({ event_id: 7, allowed: true });
    expect(await toastWith('Clips can now be kept without a name in this meeting.')).toBeInTheDocument();
    expect(screen.getByText('Waiting for 2 editors.')).toBeInTheDocument();
  });

  it('a refusal of the whole request is said in the dialog, which stays open', async () => {
    const mine = closeoutServer({ keeping: true, onRequest: (call) => call.url === '/closeout/upload-untagged' && ((config) => refuse(config, 409, { ok: false, error: 'meeting_closed', message: 'This meeting is closed.' })) });

    open();
    await screen.findByText('Waiting for 2 editors.');
    fireEvent.click(screen.getByRole('button', { name: 'Keep clips of Jane Wanjiru without a name' }));

    const dialog = await screen.findByRole('dialog');

    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /C0001/ }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Reason' }), { target: { value: 'Filmed by mistake' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep 1 clip' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This meeting is closed.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('only an administrator is offered it, and not once the meeting is closed', async () => {
    closeoutServer({ who: 'team-lead', keeping: true });

    open();
    await screen.findByText('Waiting for 2 editors.');
    expect(screen.queryByRole('button', { name: /Keep clips of/ })).not.toBeInTheDocument();
    cleanup();

    closeoutServer({ state: 'closed', keeping: true });
    open();

    expect(await screen.findByText(/Closed on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Keep clips of/ })).not.toBeInTheDocument();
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

  it('says whether a row may offer to keep clips without a name', () => {
    const board = { event: { closeout_state: 'in_progress' }, totals: { uploaded_untagged: 0 } };

    expect(mayKeep({ undecided: 2 }, board, true)).toBe(true);
    expect(mayKeep({ undecided: 0 }, board, true)).toBe(false);
    expect(mayKeep({ undecided: 2 }, board, false)).toBe(false);
    expect(mayKeep({ undecided: 2 }, { event: { closeout_state: 'closed' } }, true)).toBe(false);
    expect(mayKeep(null, board, true)).toBe(false);
    expect(mayKeep({ undecided: 2 }, null, true)).toBe(false);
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
