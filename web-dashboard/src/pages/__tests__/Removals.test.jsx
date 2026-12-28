import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import { kindOf, targetOf } from '../../services/notifications';
import { clipKeysOf, REMOVAL_STATES, removalTone, removalTotalsOf } from '../../services/protection';
import { orderRemovals } from '../protection/Removals';
import Protection from '../protection/Protection';

const AT = '2026-12-29T09:00:00.000000Z';
const GB = 1024 ** 3;

const admin = { id: 5, name: 'Administrator' };
const rose = { id: 9, name: 'Rose Chebet' };

/** A request as the server describes it */
function aRequest(id, over = {}) {
  return {
    id, code: `RR-000${id}`, state: 'requested', reason: 'The person filmed asked for it to go.', event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' },
    requested_by: rose, requested_at: AT, reviewed_by: null, reviewed_at: null, review_note: null, done_at: null, error: null,
    clips: 2, bytes: 1.5 * GB, removed: 0, failed: 0, pending: 2, left: { computers: 1, disks: 1 },
    disks: [{ id: 2, label: 'G1-0002', state: 'in_service', copies: 1, erased: 0 }],
    items: [
      { media_id: 'MED-C0001', clip_tag: 'C0001', filename: 'NAME_C0001.mp4', editor: 'Jane Wanjiru', state: 'pending', bytes: 750 * MB(), error: null, on_computer: 1 },
      { media_id: 'MED-C0002', clip_tag: 'C0002', filename: 'NAME_C0002.mp4', editor: 'Peter Kamau', state: 'pending', bytes: 750 * MB(), error: null, on_computer: 0 },
    ],
    may_approve: true, may_refuse: true, may_cancel: false, may_retry: false,
    ...over,
  };
}

const MB = () => 1024 ** 2;

/** The board as the server writes it: one waiting for this administrator, one waiting for another (this administrator's own), one carried out with a copy still on a lost disk, one refused */
function aRemovalsBoard(over = {}) {
  return {
    open: 2, waiting: 1, carried_out: 1, failed: 0,
    requests: [
      aRequest(4, { state: 'done', requested_by: rose, reviewed_by: admin, reviewed_at: AT, done_at: AT, removed: 2, pending: 0, may_approve: false, may_refuse: false, left: { computers: 0, disks: 1 }, disks: [{ id: 3, label: 'G1-0003', state: 'lost', copies: 1, erased: 0 }], items: aRequest(4).items.map((one) => ({ ...one, state: 'removed' })) }),
      aRequest(3, { requested_by: admin, may_approve: false, may_refuse: false, may_cancel: true }),
      aRequest(2, { may_approve: true, may_refuse: true }),
      aRequest(1, { state: 'refused', reviewed_by: admin, reviewed_at: AT, review_note: 'The story still needs it.', may_approve: false, may_refuse: false, left: { computers: 0, disks: 0 }, disks: [] }),
    ],
    ...over,
  };
}

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page. `who` is the person; `onRequest` may take an answer over. */
function removalsServer({ who = 'admin', board = aRemovalsBoard(), onRequest } = {}) {
  const asked = [];
  const user = { id: who === 'admin' ? 5 : 9, name: who === 'admin' ? 'Administrator' : 'Rose', email: 'who@example.com', roles: [who] };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params };

    asked.push(call);

    const taken = onRequest?.(call);

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === '/cleanup/board' && call.method === 'get') return answer(config, 200, { policy: { enabled: true, trash_after_days: 3, purge_after_days: 7, unkept: true }, trash_folder: 'Gate 1 Trash', meetings: [], updated_at: AT });
    if (call.url === '/removal-requests' && call.method === 'get') return answer(config, 200, board);
    if (call.url === '/removal-requests/lookup') {
      return answer(config, 200, { ok: true, clips: call.body.clips.map((key, at) => (at === 0
        ? { key, may_request: true, media_id: 'MED-C0001', clip_tag: 'C0001', filename: 'NAME_C0001.mp4', editor: { id: 1, name: 'Jane Wanjiru' }, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, bytes: 750 * MB(), consent_status: 'no', on_computer: 1, on_disks: 1 }
        : { key, may_request: false, why: at === 1 ? 'not_stored' : 'not_found' })) });
    }
    if (call.url === '/removal-requests' && call.method === 'post') return answer(config, 200, { ok: true, request: aRequest(5, { requested_by: admin, reason: call.body.reason, clips: call.body.clips.length, may_approve: false, may_refuse: false, may_cancel: true }) });
    if (/^\/removal-requests\/\d+\/approve$/.test(call.url)) return answer(config, 200, { ok: true, request: aRequest(2, { state: 'done', reviewed_by: admin, reviewed_at: AT, done_at: AT, removed: 2, pending: 0, may_approve: false, may_refuse: false }) });
    if (/^\/removal-requests\/\d+\/refuse$/.test(call.url)) return answer(config, 200, { ok: true, request: aRequest(2, { state: 'refused', reviewed_by: admin, reviewed_at: AT, review_note: call.body.note, may_approve: false, may_refuse: false }) });
    if (/^\/removal-requests\/\d+\/cancel$/.test(call.url)) return answer(config, 200, { ok: true, request: aRequest(3, { state: 'cancelled', reviewed_by: admin, reviewed_at: AT, may_cancel: false, may_approve: false, may_refuse: false }) });

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked, user };
}

/** Where the address is now, as the page leaves it */
function Where() {
  const where = useLocation();

  return <output data-testid="where">{where.search}</output>;
}

const renderAt = (search) => render(
  <MemoryRouter initialEntries={[`/data-protection${search}`]}>
    <AuthProvider><ToastProvider><Routes><Route path="/data-protection" element={<><Protection /><Where /></>} /></Routes></ToastProvider></AuthProvider>
  </MemoryRouter>,
);

const table = () => screen.getByRole('table', { name: 'Every removal request, the open ones first' });
const rowOf = (code) => within(table()).getByText(code).closest('tr');

describe('the helpers', () => {
  it('what a person typed as clips: ids or tags, each once, whatever separates them', () => {
    expect(clipKeysOf('MED-K4P2Q7\nA1B2C3D4, med-k4p2q7;  C0003\n\n')).toEqual(['MED-K4P2Q7', 'A1B2C3D4', 'med-k4p2q7', 'C0003']);
    expect(clipKeysOf('')).toEqual([]);
  });

  it('the standing of a request with its tone; a note about a removal leads to its tab and is named for it', () => {
    expect(REMOVAL_STATES.slice(0, 2)).toEqual(['requested', 'approved']);
    expect(removalTone.done).toBe('success');
    expect(targetOf({ type: 'removal', data: { removal: true, id: 3 } })).toBe('/data-protection?tab=removals');
    expect(kindOf({ type: 'removal' }).label).toBe('Removal request');
    expect(removalTotalsOf(aRemovalsBoard())).toEqual({ open: 2, waiting: 1, carried_out: 1, failed: 0 });
    expect(removalTotalsOf(null)).toEqual({ open: 0, waiting: 0, carried_out: 0, failed: 0 });
  });
});

describe('Data protection, the removal requests', () => {
  it('the tab is chosen by a word and kept in the address; the page opens where the address says', async () => {
    removalsServer();
    renderAt('');

    expect(await screen.findByRole('tab', { name: 'Local cleanup' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Removal requests' })).toHaveAttribute('aria-selected', 'false');

    fireEvent.click(screen.getByRole('tab', { name: 'Removal requests' }));

    expect(await screen.findByRole('table', { name: 'Every removal request, the open ones first' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('?tab=removals');
    expect(screen.getByRole('tab', { name: 'Removal requests' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('table', { name: 'Every meeting whose clips are on a computer' })).not.toBeInTheDocument();

    cleanup();
  });

  it('opens on the removal requests when the address says so, with the rule, the numbers, and every request the open ones first', async () => {
    removalsServer();
    renderAt('?tab=removals');

    const rows = await waitFor(() => within(table()).getAllByRole('row'));

    expect(screen.getByText('Two administrators, and a reason')).toBeInTheDocument();
    const numbers = screen.getByRole('heading', { name: 'Every removal request, the open ones first' }).closest('section');

    expect(within(within(numbers).getByText('Waiting for approval').closest('div')).getByText('2')).toBeInTheDocument();
    expect(within(within(numbers).getByText('Yours to approve').closest('div')).getByText('1')).toBeInTheDocument();
    expect(within(within(numbers).getByText('Carried out').closest('div')).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('A second administrator approves a request; whoever asked cannot approve their own.')).toBeInTheDocument();

    // The open ones first, the one this administrator may approve before their own, then what is decided
    expect(rows.slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent.replace(/\s+/g, ' ').trim())).toEqual([expect.stringContaining('RR-0002'), expect.stringContaining('RR-0003'), expect.stringContaining('RR-0004'), expect.stringContaining('RR-0001')]);
    expect(within(rowOf('RR-0002')).getByText(/by Rose Chebet/)).toBeInTheDocument();
    expect(orderRemovals([{ id: 3, state: 'requested', may_approve: false }, { id: 2, state: 'requested', may_approve: true }, { id: 1, state: 'done' }]).map((one) => one.id)).toEqual([2, 3, 1]);
    expect(within(rowOf('RR-0002')).getByText('Waiting for approval').closest('span').className).toContain('text-primary');
    expect(within(rowOf('RR-0002')).getByText('1 computer · 1 disk')).toBeInTheDocument();
    expect(within(rowOf('RR-0004')).getByText('Carried out').closest('span').className).toContain('text-success');
    expect(within(rowOf('RR-0004')).getByText('1 disk')).toBeInTheDocument();
    expect(within(rowOf('RR-0001')).getByText('Refused').closest('span').className).toContain('text-ink-secondary');
    expect(within(rowOf('RR-0002')).getByText('2')).toBeInTheDocument();
  });

  it('what an administrator may do: approve and refuse another’s, take back their own; the coordinator opens and does nothing', async () => {
    removalsServer();
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    expect(within(rowOf('RR-0002')).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(within(rowOf('RR-0002')).getByRole('button', { name: 'Refuse' })).toBeInTheDocument();
    expect(within(rowOf('RR-0002')).queryByRole('button', { name: 'Take back' })).not.toBeInTheDocument();
    expect(within(rowOf('RR-0002')).getByRole('button', { name: 'RR-0002' })).toBeInTheDocument();
    expect(within(rowOf('RR-0003')).getByRole('button', { name: 'Take back' })).toBeInTheDocument();
    expect(within(rowOf('RR-0003')).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(rowOf('RR-0004')).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request a removal' })).toBeInTheDocument();

    cleanup();
    removalsServer({ who: 'team-lead' });
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    expect(screen.queryByRole('button', { name: 'Request a removal' })).not.toBeInTheDocument();
    expect(within(rowOf('RR-0002')).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(within(rowOf('RR-0002')).getByRole('button', { name: 'RR-0002' })).toBeInTheDocument();
  });

  it('approving asks for it in a dialog that says what happens for good; the answer’s request takes its place at once', async () => {
    const { asked } = removalsServer();
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(within(rowOf('RR-0002')).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve RR-0002?' });

    expect(within(dialog).getByText('2 clips leave the server for good: the footage, its preview and its picture. This cannot be undone.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('A word for the record'), { target: { value: 'The consent was no; agreed.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve and remove' }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/removal-requests/2/approve')).toEqual([expect.objectContaining({ method: 'post', body: { note: 'The consent was no; agreed.' } })]));
    expect(await screen.findByText('RR-0002 is approved. The clips are being removed.')).toBeInTheDocument();
    await waitFor(() => expect(within(rowOf('RR-0002')).getByText('Carried out')).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('refusing needs a word, and a refusal by the server is said in the dialog, which stays open', async () => {
    const { asked } = removalsServer({ onRequest: (call) => (call.url === '/removal-requests/2/refuse' ? { status: 409, data: { ok: false, error: 'own_request', message: 'Take the request back instead; refusing it is for another administrator.' } } : undefined) });
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(within(rowOf('RR-0002')).getByRole('button', { name: 'Refuse' }));
    const dialog = await screen.findByRole('dialog', { name: 'Refuse RR-0002?' });

    expect(within(dialog).getByRole('button', { name: 'Refuse it' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why is it refused?'), { target: { value: 'No' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refuse it' }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/removal-requests/2/refuse')).toHaveLength(1));
    expect(await within(dialog).findByText('Take the request back instead; refusing it is for another administrator.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Refuse RR-0002?' })).toBeInTheDocument();
  });

  it('taking back one’s own is asked for and done, and the row says so', async () => {
    const { asked } = removalsServer();
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(within(rowOf('RR-0003')).getByRole('button', { name: 'Take back' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take RR-0003 back?' });

    expect(within(dialog).getByText('The clips stay as they are, and nothing more happens.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take it back' }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/removal-requests/3/cancel')).toHaveLength(1));
    await waitFor(() => expect(within(rowOf('RR-0003')).getByText('Taken back')).toBeInTheDocument());
  });

  it('requesting a removal: the clips are checked first with what cannot go and why, only what can is asked for, with the reason', async () => {
    const { asked } = removalsServer();
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(screen.getByRole('button', { name: 'Request a removal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request a removal' });

    expect(within(dialog).getByRole('button', { name: 'Check the clips' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Clips'), { target: { value: 'MED-C0001, C0002\nNOPE' } });
    expect(within(dialog).getByRole('button', { name: 'Check the clips' })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check the clips' }));

    expect(await within(dialog).findByText('1 clip can be asked for.')).toBeInTheDocument();
    expect(within(dialog).getByText('NAME_C0001.mp4')).toBeInTheDocument();
    expect(within(dialog).getByText('Can be asked for').closest('span').className).toContain('text-success');
    expect(within(dialog).getByText('Not on the server yet').closest('span').className).toContain('text-warning');
    expect(within(dialog).getByText('No clip has this id or tag')).toBeInTheDocument();

    const send = within(dialog).getByRole('button', { name: 'Ask for the removal' });

    expect(send).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why should they go?'), { target: { value: 'The person filmed withdrew consent.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ask for the removal' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/removal-requests/lookup')?.body).toEqual({ clips: ['MED-C0001', 'C0002', 'NOPE'] }));
    await waitFor(() => expect(asked.find((call) => call.url === '/removal-requests' && call.method === 'post')?.body).toEqual({ reason: 'The person filmed withdrew consent.', clips: ['MED-C0001'] }));
    await waitFor(() => expect(within(rowOf('RR-0005')).getByText('Waiting for approval')).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a clip named in the address opens the request with it checked, so that a page can lead here', async () => {
    const { asked } = removalsServer();
    renderAt('?tab=removals&clip=MED-C0001');

    const dialog = await screen.findByRole('dialog', { name: 'Request a removal' });

    expect(within(dialog).getByLabelText('Clips')).toHaveValue('MED-C0001');
    expect(await within(dialog).findByText('1 clip can be asked for.')).toBeInTheDocument();
    expect(asked.find((call) => call.url === '/removal-requests/lookup')?.body).toEqual({ clips: ['MED-C0001'] });
  });

  it('a request the server refuses is said in the dialog with its word, and the clips stay to be changed', async () => {
    removalsServer({ onRequest: (call) => (call.url === '/removal-requests' && call.method === 'post' ? { status: 422, data: { ok: false, error: 'nothing_to_remove', message: 'None of these clips can be asked for.', refused: [{ key: 'MED-C0001', reason: 'removed' }] } } : undefined) });
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(screen.getByRole('button', { name: 'Request a removal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request a removal' });
    fireEvent.change(within(dialog).getByLabelText('Clips'), { target: { value: 'MED-C0001' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check the clips' }));
    fireEvent.change(within(dialog).getByLabelText('Why should they go?'), { target: { value: 'Because.' } });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Ask for the removal' }));

    expect(await within(dialog).findByText('None of these clips can be asked for.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Request a removal' })).toBeInTheDocument();
  });

  it('a request opens onto why, who decided, what became of each clip, and the disks with what they are waiting for', async () => {
    removalsServer();
    renderAt('?tab=removals');
    await screen.findByRole('table', { name: 'Every removal request, the open ones first' });

    fireEvent.click(within(rowOf('RR-0004')).getByRole('button', { name: 'RR-0004' }));
    const dialog = await screen.findByRole('dialog', { name: 'RR-0004' });

    expect(dialog).toHaveTextContent('Why: The person filmed asked for it to go.');
    expect(dialog).toHaveTextContent(/Asked for by Rose Chebet on/);
    expect(dialog).toHaveTextContent(/Approved by Administrator on/);
    expect(within(within(dialog).getByRole('table', { name: 'The clips of RR-0004' })).getByText('NAME_C0001.mp4').closest('tr')).toHaveTextContent('Removed');
    expect(within(dialog).getByText('G1-0003').closest('li')).toHaveTextContent('Lost: erased when it is found');
  });

  it('with no request yet, the way in is said; a board that cannot be read is said with the way to try again', async () => {
    removalsServer({ board: { open: 0, waiting: 0, carried_out: 0, failed: 0, requests: [] } });
    renderAt('?tab=removals');

    expect(await screen.findByText('No removal request yet')).toBeInTheDocument();
    expect(screen.getByText(/When a clip must leave the server, ask here with the reason./)).toBeInTheDocument();

    cleanup();
    removalsServer({ onRequest: (call) => (call.url === '/removal-requests' && call.method === 'get' ? { status: 500, data: { message: 'Server Error' } } : undefined) });
    renderAt('?tab=removals');

    expect(await screen.findByText('The removal requests could not be read.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Every removal request, the open ones first' })).not.toBeInTheDocument();
  });
});
