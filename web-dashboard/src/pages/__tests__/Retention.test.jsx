import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import { kindOf, targetOf } from '../../services/notifications';
import { archiveFrom, orderRetention, RETENTION_STATES, retentionTone } from '../../services/protection';
import Protection from '../protection/Protection';

const AT = '2026-12-29T10:00:00.000000Z';
const GB = 1024 ** 3;
const DAY = 86_400_000;
const closedAt = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString();

/** A meeting as the server describes it in the retention report */
function aMeeting(id, over = {}) {
  return {
    id, code: `NAIROBI-202${id}`, name: `Nairobi 202${id}`, status: 'active', closed_at: closedAt(40), days_since_closed: 40, days_left: 0, archive_from: closedAt(10),
    archived: false, archived_at: null, archived_by: null, archive_note: null,
    clips: 120, bytes: 1.5 * GB, on_disks: 120, not_on_disks: 0, disks: [{ id: 2, label: 'G1-0002', state: 'in_service', clips: 120 }],
    on_computers: 0, on_computers_bytes: 0, removed: 0, may_archive: true, reasons: [], state: 'may_archive',
    ...over,
  };
}

/** The board as the server writes it: one ready, one not ready (a clip on no disk and a copy on a computer), one waiting, one archived */
function aRetentionBoard(over = {}) {
  const notReady = aMeeting(6, { on_disks: 118, not_on_disks: 2, disks: [{ id: 2, label: 'G1-0002', state: 'in_service', clips: 118 }, { id: 3, label: 'G1-0003', state: 'lost', clips: 60 }], on_computers: 3, on_computers_bytes: 40 * GB, may_archive: false, reasons: [{ code: 'not_on_disks', n: 2 }, { code: 'on_computers', n: 3 }], state: 'not_ready' });
  const waiting = aMeeting(5, { closed_at: closedAt(5), days_since_closed: 5, days_left: 25, archive_from: closedAt(-25), may_archive: false, reasons: [{ code: 'too_recent', day: closedAt(-25) }], state: 'waiting' });
  const archived = aMeeting(4, { status: 'archived', archived: true, archived_at: AT, archived_by: { id: 5, name: 'Administrator' }, archive_note: 'Taken off on 30 December.', may_archive: false, state: 'archived', removed: 1 });

  return {
    policy: { archive_after_days: 30 },
    meetings: [waiting, notReady, aMeeting(7), archived],
    totals: { meetings: 4, archived: 1, may_archive: 1, may_archive_bytes: 1.5 * GB, bytes: 4.5 * GB, on_computers: 3, not_on_disks: 2 },
    updated_at: AT,
    ...over,
  };
}

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)) };

/** The server for the page. `who` is the person; `onRequest` may take an answer over. */
function retentionServer({ who = 'admin', board = aRetentionBoard(), onRequest } = {}) {
  const asked = [];
  const user = { id: 5, name: who === 'admin' ? 'Administrator' : 'Rose', email: 'who@example.com', roles: [who] };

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
    if (call.url === '/retention/board' && call.method === 'get') return answer(config, 200, board);
    if (call.url === '/retention/policy' && call.method === 'put') {
      if (call.body.archive_after_days === 2) refuse(config, 422, { ok: false, error: 'bad_setting', key: 'archive_after_days', message: 'archive_after_days is a whole number between 7 and 3650.' });

      return answer(config, 200, { ok: true, policy: call.body });
    }
    if (/^\/retention\/meetings\/\d+\/archive$/.test(call.url)) return answer(config, 200, { ok: true, meeting: aMeeting(7, { status: 'archived', archived: true, archived_at: AT, archived_by: { id: 5, name: 'Administrator' }, archive_note: call.body.note ?? null, may_archive: false, state: 'archived' }) });

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked, user };
}

function Where() {
  const where = useLocation();

  return <output data-testid="where">{where.search}</output>;
}

const renderAt = (search) => render(
  <MemoryRouter initialEntries={[`/data-protection${search}`]}>
    <AuthProvider><ToastProvider><Routes><Route path="/data-protection" element={<><Protection /><Where /></>} /></Routes></ToastProvider></AuthProvider>
  </MemoryRouter>,
);

const table = () => screen.getByRole('table', { name: 'Every closed meeting, what may be archived first' });
const rowOf = (name) => within(table()).getByText(name).closest('tr');

describe('the helpers of the retention report', () => {
  it('the meetings as a reader wants them: what may be archived, what is not ready, what waits, what is done; the tone beside each', () => {
    const meetings = [aMeeting(1, { state: 'archived' }), aMeeting(2, { state: 'waiting' }), aMeeting(3, { state: 'may_archive' }), aMeeting(4, { state: 'not_ready' })];

    expect(orderRetention(meetings).map((one) => one.id)).toEqual([3, 4, 2, 1]);
    expect(orderRetention([])).toEqual([]);
    expect(RETENTION_STATES).toEqual(['may_archive', 'not_ready', 'waiting', 'archived']);
    expect(retentionTone.not_ready).toBe('warning');
  });

  it('the day a meeting closed today may be archived from; a note about retention leads to its tab', () => {
    const now = new Date('2026-12-29T10:00:00.000Z');

    expect(archiveFrom({ archive_after_days: 30 }, now).toISOString()).toBe('2027-01-28T10:00:00.000Z');
    expect(archiveFrom(null)).toBeNull();
    expect(targetOf({ type: 'retention', data: { retention: true, event_id: 7 } })).toBe('/data-protection?tab=retention');
    expect(kindOf({ type: 'retention' }).label).toBe('Retention');
  });
});

describe('Data protection, the retention report', () => {
  it('opens on the report when the address says so, with what archiving means, the days and what they mean, the numbers, and every meeting with its standing', async () => {
    retentionServer();
    renderAt('?tab=retention');

    const rows = await waitFor(() => within(table()).getAllByRole('row'));

    expect(screen.getByRole('tab', { name: 'Retention' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('What archiving means')).toBeInTheDocument();
    expect(screen.getByText(/A closed meeting may be archived when every kept clip is on a backup disk in service/)).toBeInTheDocument();

    // The days as the server has them, and what they mean for a meeting closed today
    expect(screen.getByLabelText('Days after closing')).toHaveValue(30);
    expect(screen.getByText(/A meeting closed today may be archived from .*\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save the days' })).toBeDisabled();

    // The numbers
    expect(screen.getByText('3 closed meetings keep 4.50 GB on the server.')).toBeInTheDocument();
    const what = screen.getByText(/1.50 GB may leave it now, in 1 meeting\./);

    expect(what).toHaveTextContent('3 copies are still on computers.');
    expect(what).toHaveTextContent('2 clips are on no disk in service.');

    // What may be archived first, then what is not ready, what waits, what is done
    expect(rows.slice(1).map((row) => within(row).queryByText(/^Nairobi/).textContent)).toEqual(['Nairobi 2027', 'Nairobi 2026', 'Nairobi 2025', 'Nairobi 2024']);
    expect(within(rowOf('Nairobi 2027')).getByText('May be archived').closest('span').className).toContain('text-primary');
    expect(within(rowOf('Nairobi 2027')).getByText('120 of 120 clips')).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2027')).getByText('on 1 disk · G1-0002')).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2026')).getByText('Not ready').closest('span').className).toContain('text-warning');
    expect(within(rowOf('Nairobi 2026')).getByText('2 clips on no disk in service; 3 copies still on computers')).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2026')).getByText('on 2 disks')).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2025')).getByText('Waits 25 days')).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2024')).getByText('Archived').closest('span').className).toContain('text-success');
    expect(within(rowOf('Nairobi 2024')).getByText(/Archived by Administrator on/)).toBeInTheDocument();
    expect(within(rowOf('Nairobi 2024')).getByText('1 removed by a request')).toBeInTheDocument();
  });

  it('an administrator changes the days: the draft is sent, and a refusal is said where the person is; the coordinator may not', async () => {
    const { asked } = retentionServer();
    renderAt('?tab=retention');
    await screen.findByRole('table', { name: 'Every closed meeting, what may be archived first' });

    fireEvent.change(screen.getByLabelText('Days after closing'), { target: { value: '45' } });
    expect(screen.getByRole('button', { name: 'Save the days' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save the days' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/retention/policy')?.body).toEqual({ archive_after_days: 45 }));
    expect(await screen.findByText('The retention days are saved.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Days after closing'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the days' }));
    expect(await screen.findByText('archive_after_days is a whole number between 7 and 3650.')).toBeInTheDocument();
    expect(screen.getByLabelText('Days after closing')).toHaveValue(2);

    cleanup();
    retentionServer({ who: 'team-lead' });
    renderAt('?tab=retention');
    await screen.findByRole('table', { name: 'Every closed meeting, what may be archived first' });

    expect(screen.getByLabelText('Days after closing')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save the days' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.getByText('Only an administrator changes this.')).toBeInTheDocument();
  });

  it('archiving is asked for in a dialog that says what it means; the answer’s meeting takes its place, and a refusal with its reasons is said and the dialog stays', async () => {
    const { asked } = retentionServer();
    renderAt('?tab=retention');
    await screen.findByRole('table', { name: 'Every closed meeting, what may be archived first' });

    fireEvent.click(within(rowOf('Nairobi 2027')).getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Nairobi 2027?' });

    expect(within(dialog).getByText('120 clips and 1.50 GB on the server are marked free to leave by hand: from then on the disks are the only copy. Nothing is moved or removed now.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('A word for the record'), { target: { value: 'Taken off on 30 December.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as archived' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/retention/meetings/7/archive')?.body).toEqual({ note: 'Taken off on 30 December.' }));
    expect(await screen.findByText('Nairobi 2027 is archived.')).toBeInTheDocument();
    await waitFor(() => expect(within(rowOf('Nairobi 2027')).getByText('Archived')).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a refusal by the server is said in the dialog, which stays open', async () => {
    retentionServer({ onRequest: (call) => (/^\/retention\/meetings\/\d+\/archive$/.test(call.url) ? { status: 409, data: { ok: false, error: 'not_ready', message: 'Nairobi 2026 may not be archived yet.', reasons: [{ code: 'on_computers', n: 3 }] } } : undefined) });
    renderAt('?tab=retention');
    await screen.findByRole('table', { name: 'Every closed meeting, what may be archived first' });

    // A meeting that may not be archived has no button; the server is asked anyway, as a page opened earlier might
    fireEvent.click(within(rowOf('Nairobi 2027')).getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive Nairobi 2027?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as archived' }));

    expect(await within(dialog).findByText('Nairobi 2026 may not be archived yet.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('the backup team reads the report and nothing else: one tab, no days to change, no archiving, and the cleanup board is never asked for', async () => {
    const { asked } = retentionServer({ who: 'backup-lead' });
    renderAt('');

    await screen.findByRole('table', { name: 'Every closed meeting, what may be archived first' });

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByText('Only an administrator changes this.')).toBeInTheDocument();
    expect(screen.getByLabelText('Days after closing')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(asked.some((call) => call.url.startsWith('/cleanup'))).toBe(false);
    expect(asked.some((call) => call.url.startsWith('/removal-requests'))).toBe(false);
  });

  it('with no closed meeting, the way is said; a report that cannot be read is said with the way to try again', async () => {
    retentionServer({ board: { policy: { archive_after_days: 30 }, meetings: [], totals: { meetings: 0, archived: 0, may_archive: 0, may_archive_bytes: 0, bytes: 0, on_computers: 0, not_on_disks: 0 }, updated_at: AT } });
    renderAt('?tab=retention');

    expect(await screen.findByText('No closed meeting yet')).toBeInTheDocument();
    expect(screen.getByText('0 closed meetings keep 0 B on the server.')).toBeInTheDocument();

    cleanup();
    retentionServer({ onRequest: (call) => (call.url === '/retention/board' && call.method === 'get' ? { status: 500, data: { message: 'Server Error' } } : undefined) });
    renderAt('?tab=retention');

    expect(await screen.findByText('The retention report could not be read.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Every closed meeting, what may be archived first' })).not.toBeInTheDocument();
  });
});
