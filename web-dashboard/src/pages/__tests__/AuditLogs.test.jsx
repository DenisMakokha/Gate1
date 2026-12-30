import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import auditWords from '../../messages/audit';
import { words } from '../../messages';
import AuditLogs from '../AuditLogs';
import { actionParts, changesOf } from '../audit/shared';

const say = words(auditWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };

const anEntry = (over) => ({
  id: 4021, user_id: 51, user_role: 'group-leader', action: 'user.toggle_status', target_type: 'User', target_id: 60, entity_type: 'User', entity_id: 60,
  old_values: { is_active: true }, new_values: { is_active: false }, reason: null, ip_address: '192.168.1.24', user_agent: null, device_id: null,
  created_at: '2026-12-29T14:02:11.000000Z', prev_hash: 'a'.repeat(64), entry_hash: 'b'.repeat(64),
  user: { id: 51, name: 'Rose Awiti', email: 'rose@example.com' }, ...over,
});

const ENTRIES = [
  anEntry({}),
  anEntry({ id: 4020, user_id: null, user_role: null, action: 'media.upload_completed', target_type: 'Media', target_id: 318, entity_type: 'Media', entity_id: 318, old_values: null, new_values: { media_id: 318, bytes: 2048 }, ip_address: '10.0.4.2', user_agent: 'Gate 1 agent/1.4.0', device_id: 'DEVICE-17', user: null, created_at: '2026-12-29T14:01:40.000000Z' }),
  anEntry({ id: 4019, user_id: 5, user_role: 'admin', action: 'settings.general_update', target_type: null, target_id: null, entity_type: null, entity_id: null, old_values: null, new_values: null, ip_address: '192.168.1.10', user: ADMIN, created_at: '2026-12-29T13:50:02.000000Z' }),
];

/** The server for the page: the record, its numbers, its names, one entry and the check, each overridable. */
function auditServer({ who = ADMIN, entries = [...ENTRIES], onRequest } = {}) {
  const asked = [];

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params ?? {} };

    asked.push(call);

    const taken = onRequest?.(call);

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: who });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === '/audit-logs/stats') return answer(config, 200, { total: 4182, today: 64, this_week: 511, this_month: 2093 });
    if (call.url === '/audit-logs/actions') return answer(config, 200, ['media.upload_completed', 'settings.general_update', 'user.toggle_status']);
    if (call.url === '/audit-logs/entity-types') return answer(config, 200, ['Media', 'User']);
    if (call.url === '/audit-logs/verify') return answer(config, 200, { verified: true, checked: 4182, problem: null, problem_entry: null, last_hash: 'f'.repeat(64), at: '2026-12-29T15:00:00+00:00' });
    if (call.url === '/audit-logs' && call.method === 'get') {
      const rows = entries.filter((one) => (call.params.action ? one.action.includes(call.params.action) : true) && (call.params.entity_type ? one.entity_type === call.params.entity_type : true));

      return answer(config, 200, { data: rows, current_page: 1, last_page: 2, total: 84, per_page: 50 });
    }
    if (/^\/audit-logs\/\d+$/.test(call.url)) return answer(config, 200, entries.find((one) => String(one.id) === call.url.split('/')[2]));

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("areas.user"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<AuthProvider><ToastProvider><AuditLogs /></ToastProvider></AuthProvider>);

afterEach(cleanup);

describe('the helpers of Audit', () => {
  it('an action is split into what it is about, in words, and the record’s own name for what was done', () => {
    expect(actionParts('user.toggle_status')).toEqual({ area: 'Accounts', verb: 'toggle_status' });
    expect(actionParts('backup_disk.lost')).toEqual({ area: 'A backup disk', verb: 'lost' });
    expect(actionParts('media.upload_completed')).toEqual({ area: 'Clips', verb: 'upload_completed' });
    // An area without words of its own is said as the record names it, never as a missing word
    expect(actionParts('something.new_thing')).toEqual({ area: 'something', verb: 'new_thing' });
    expect(actionParts('camera_created')).toEqual({ area: '', verb: 'camera_created' });
  });

  it('what changed is read before and after, from both sides', () => {
    expect(changesOf(anEntry())).toEqual([{ key: 'is_active', before: 'true', after: 'false' }]);
    expect(changesOf(anEntry({ old_values: { a: 1, b: 'x' }, new_values: { a: 2, c: null } }))).toEqual([
      { key: 'a', before: '1', after: '2' },
      { key: 'b', before: 'x', after: '—' },
      { key: 'c', before: '—', after: 'null' },
    ]);
    expect(changesOf(anEntry({ old_values: null, new_values: null }))).toEqual([]);
  });
});

describe('Audit, for an administrator', () => {
  it('shows the record in numbers, then the entries newest first, each with when, what, who and about what; the filters go to the server', async () => {
    const { asked } = auditServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Audit');
    const numbers = screen.getByRole('region', { name: say('counts.label') });

    expect(numbers).toHaveTextContent(/4\s?182/);
    expect(numbers).toHaveTextContent('64');

    const rows = within(table).getAllByRole('row');

    expect(rows).toHaveLength(4);
    expect(within(table).getByText('toggle_status').closest('tr')).toHaveTextContent('Accounts');
    expect(within(table).getByText('toggle_status').closest('tr')).toHaveTextContent('Rose Awiti');
    expect(within(table).getByText('toggle_status').closest('tr')).toHaveTextContent('Group leader');
    expect(within(table).getByText('toggle_status').closest('tr')).toHaveTextContent('User · 60');
    expect(within(table).getByText('toggle_status').closest('tr')).toHaveTextContent('192.168.1.24');
    expect(within(table).getByText('upload_completed').closest('tr')).toHaveTextContent('The server itself');
    expect(within(table).getByText('upload_completed').closest('tr')).toHaveTextContent('Media · 318');
    expect(screen.getByRole('status')).toHaveTextContent('84 entries');
    expect(screen.getByText(say('page', { page: 1, pages: 2 }))).toBeInTheDocument();
    noRawWords();

    fireEvent.change(screen.getByLabelText(say('filters.search.label')), { target: { value: 'rose' } });
    fireEvent.change(screen.getByLabelText(say('filters.action.label')), { target: { value: 'user.toggle_status' } });
    fireEvent.change(screen.getByLabelText(say('filters.about.label')), { target: { value: 'User' } });
    fireEvent.change(screen.getByLabelText(say('filters.from.label')), { target: { value: '2026-12-29' } });

    await waitFor(() => expect(asked.filter((call) => call.url === '/audit-logs' && call.method === 'get').at(-1).params).toEqual({ search: 'rose', action: 'user.toggle_status', entity_type: 'User', date_from: '2026-12-29', page: 1, per_page: 50 }));

    fireEvent.click(screen.getByRole('button', { name: say('filters.clear') }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/audit-logs' && call.method === 'get').at(-1).params).toEqual({ page: 1, per_page: 50 }));
    expect(screen.queryByRole('button', { name: say('filters.clear') })).not.toBeInTheDocument();
  });

  it('an entry is read in full: who, as what, about what, what changed, from where, and its hash', async () => {
    auditServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(within(table).getByText('upload_completed').closest('tr')).getByRole('button', { name: say('details') }));
    const dialog = await screen.findByRole('dialog', { name: say('detail.title', { id: 4020 }) });

    expect(await within(dialog).findByText('media.upload_completed')).toBeInTheDocument();
    expect(within(dialog).getByText('The server itself')).toBeInTheDocument();
    expect(within(dialog).getByText('Media · 318')).toBeInTheDocument();
    expect(within(dialog).getByText(/192\.168\.1\.24|10\.0\.4\.2/)).toBeInTheDocument();
    expect(within(dialog).getByText('media_id')).toBeInTheDocument();
    expect(within(dialog).getByText('bytes')).toBeInTheDocument();
    expect(within(dialog).getByText(/— → 318/)).toBeInTheDocument();
    expect(within(dialog).getByText(/DEVICE-17/)).toBeInTheDocument();
    expect(within(dialog).getByText('b'.repeat(64))).toBeInTheDocument();
    noRawWords();

    // The kit's own way out of a dialog that only reads
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // An entry with nothing written with it says so
    fireEvent.click(within(within(table).getByText('general_update').closest('tr')).getByRole('button', { name: say('details') }));
    const plain = await screen.findByRole('dialog', { name: say('detail.title', { id: 4019 }) });

    expect(await within(plain).findByText(say('detail.nothingChanged'))).toBeInTheDocument();
  });

  it('the record is checked on request: whole, with how many entries; or not whole, with the entry that broke', async () => {
    let checks = 0;
    const { asked } = auditServer({ onRequest: (call) => (call.url === '/audit-logs/verify' && ++checks === 1 ? { status: 200, data: { verified: false, checked: 4020, problem: 'Entry 4021 does not match its own hash: its contents were changed.', problem_entry: 4021, last_hash: 'a'.repeat(64) } } : null) });
    renderAt();

    fireEvent.click(await screen.findByRole('button', { name: say('verify.button') }));

    expect(await screen.findByText('Entry 4021 does not match its own hash: its contents were changed.')).toBeInTheDocument();
    expect(screen.getByText(say('verify.broken'))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('verify.button') }));

    expect(await screen.findByText(say('verify.whole', { count: 4182 }))).toBeInTheDocument();
    expect(screen.queryByText(say('verify.broken'))).not.toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/audit-logs/verify')).toHaveLength(2);

    // The check is asked for, never run on its own: the page read once, then once more after each check
    expect(asked.filter((call) => call.url === '/audit-logs' && call.method === 'get').length).toBe(3);
    noRawWords();
  });

  it('when the record cannot be read, it is said', async () => {
    auditServer({ onRequest: (call) => (call.url === '/audit-logs' && call.method === 'get' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
