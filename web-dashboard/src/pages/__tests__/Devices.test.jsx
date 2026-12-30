import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api } from '../../services/api';
import devicesWords from '../../messages/devices';
import { words } from '../../messages';
import Devices from '../devices/Devices';
import { AUTO_APPROVE, autoApproveFrom, momentOf } from '../devices/shared';

const say = words(devicesWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const ACTIVE = { id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' };

/** A computer as the server describes it (DeviceService::describe), as DeviceEnrolmentTest's computers are */
const aDevice = (over) => ({
  agent_id: 'EDT-001', device_name: 'DESKTOP-A17', device_type: 'editor', os: 'Windows', os_version: '11 Pro', app_version: '2.4.1', working_root: 'D:\\Footage',
  enrollment_state: 'approved', online: true, last_seen_at: '2026-12-31T07:58:00.000000Z', enrolled_at: '2026-12-28T09:00:00.000000Z',
  approved_at: '2026-12-28T09:05:00.000000Z', revoked_at: null, revoke_reason: null, owner: { id: 4, name: 'Peter Ouma' }, ...over,
});

/** The server's list, newest first: one withdrawn, one waiting that said little of itself, one let in */
const COMPUTERS = () => [
  aDevice({ agent_id: 'EDT-003', device_name: 'LAPTOP-B2', enrollment_state: 'revoked', online: false, last_seen_at: '2026-12-30T18:02:00.000000Z', revoked_at: '2026-12-30T19:00:00.000000Z', revoke_reason: 'Reported stolen', owner: { id: 6, name: 'Sam Otieno' } }),
  aDevice({ agent_id: 'EDT-002', device_name: 'EDIT-02', device_type: 'backup_station', enrollment_state: 'pending', os: null, os_version: null, app_version: null, working_root: null, online: false, last_seen_at: null, approved_at: null, owner: { id: 9, name: 'Mary Wanjiku' } }),
  aDevice({}),
];

const DECIDED = '2026-12-31T08:00:00.000000Z';

/** The server for the page: the computers, the switch, and each decision, each overridable. */
function devicesServer({ who = ADMIN, computers = COMPUTERS(), setting = 'true', onRequest } = {}) {
  const asked = [];
  let rows = computers;
  // What the server keeps of the switch, as it keeps it: a string
  let kept = setting;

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
    if (call.url === '/events/active') return answer(config, 200, { event: ACTIVE });
    if (call.url === '/agent/devices' && call.method === 'get') return answer(config, 200, { devices: rows });
    if (call.url === '/settings' && call.method === 'get' && call.params.group === 'devices') {
      // The installer's row writes "true"; a save writes "1" or "0" (SystemSetting::set)
      return answer(config, 200, kept === null ? [] : [{ key: AUTO_APPROVE, value: kept, type: 'boolean', group: 'devices' }]);
    }
    if (call.url === '/settings' && call.method === 'put') {
      kept = call.body.settings[0].value ? '1' : '0';

      return answer(config, 200, { message: 'Settings updated successfully' });
    }
    if (/^\/agent\/devices\/[^/]+\/approve$/.test(call.url)) {
      rows = rows.map((one) => (one.agent_id === call.url.split('/')[3] ? { ...one, enrollment_state: 'approved', approved_at: DECIDED, revoked_at: null, revoke_reason: null } : one));

      return answer(config, 200, { device: {} });
    }
    if (/^\/agent\/devices\/[^/]+\/revoke$/.test(call.url)) {
      rows = rows.map((one) => (one.agent_id === call.url.split('/')[3] ? { ...one, enrollment_state: 'revoked', revoked_at: DECIDED, revoke_reason: call.body.reason, online: false } : one));

      return answer(config, 200, { device: {} });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("columns.computer"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Devices /></ToastProvider></AuthProvider></MemoryRouter>);

const lists = (asked) => asked.filter((call) => call.url === '/agent/devices' && call.method === 'get');
const saves = (asked) => asked.filter((call) => call.url === '/settings' && call.method === 'put');
const rowOf = (table, name) => within(table).getByText(name).closest('tr');
const tabOf = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

afterEach(cleanup);

describe('the helpers of Devices', () => {
  it('the switch is read as the server reads it: what is on, what is off, and a row that is not there is on', () => {
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: 'true' }])).toBe(true);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: '1' }])).toBe(true);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: true }])).toBe(true);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: 'YES' }])).toBe(true);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: '0' }])).toBe(false);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: 'false' }])).toBe(false);
    expect(autoApproveFrom([{ key: AUTO_APPROVE, value: '' }])).toBe(false);
    expect(autoApproveFrom([])).toBe(true);
    expect(autoApproveFrom(null)).toBe(true);
    expect(autoApproveFrom([{ key: 'clear_card.enabled', value: '0' }])).toBe(true);
  });

  it('the moment a computer came to its standing, in the words of its standing', () => {
    expect(momentOf(aDevice({}))).toBe(say('letIn', { when: absoluteTime('2026-12-28T09:05:00.000000Z') }));
    expect(momentOf(aDevice({}))).toMatch(/^Let in 28 Dec 2026, \d\d:\d\d$/);
    expect(momentOf(aDevice({ enrollment_state: 'pending', approved_at: null }))).toMatch(/^Asked to join 28 Dec 2026, \d\d:\d\d$/);
    expect(momentOf(aDevice({ enrollment_state: 'revoked', revoked_at: DECIDED }))).toMatch(/^Withdrawn 31 Dec 2026, \d\d:\d\d$/);
    expect(momentOf(aDevice({ enrollment_state: 'revoked', revoked_at: null }))).toBeNull();
  });
});

describe('Devices, for an administrator', () => {
  it('lists the computers as the server holds them, each with whose it is, its system, its standing and when it was last seen, and reads the switch', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Devices');
    expect(screen.getByText(say('lead'))).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('3 computers');
    expect(within(table).getAllByRole('row')).toHaveLength(4);

    // The one let in
    const desktop = rowOf(table, 'DESKTOP-A17');

    expect(desktop).toHaveTextContent('Peter Ouma’s account');
    expect(desktop).toHaveTextContent('EDT-001');
    expect(desktop).toHaveTextContent('Windows 11 Pro');
    expect(desktop).toHaveTextContent('App 2.4.1');
    expect(desktop).toHaveTextContent('D:\\Footage');
    expect(within(desktop).getByText(say('standing.approved'))).toBeInTheDocument();
    expect(desktop).toHaveTextContent(say('online'));
    expect(desktop).toHaveTextContent(/^.*Let in 28 Dec 2026, \d\d:\d\d.*$/);
    expect(within(desktop).getByRole('button', { name: say('actions.withdraw') })).toBeInTheDocument();
    expect(within(desktop).queryByRole('button', { name: say('actions.letIn') })).not.toBeInTheDocument();

    // The one withdrawn, with why
    const laptop = rowOf(table, 'LAPTOP-B2');

    expect(laptop).toHaveTextContent('Sam Otieno’s account');
    expect(within(laptop).getByText(say('standing.revoked'))).toBeInTheDocument();
    expect(laptop).toHaveTextContent('Reported stolen');
    expect(laptop).toHaveTextContent(/^.*Last seen 30 Dec 2026, \d\d:\d\d.*$/);
    expect(laptop).toHaveTextContent(/^.*Withdrawn 30 Dec 2026, \d\d:\d\d.*$/);
    expect(within(laptop).getByRole('button', { name: say('actions.letBack') })).toBeInTheDocument();
    expect(within(laptop).queryByRole('button', { name: say('actions.withdraw') })).not.toBeInTheDocument();

    // The one waiting, which said little of itself
    const waiting = rowOf(table, 'EDIT-02');

    expect(waiting).toHaveTextContent('Mary Wanjiku’s account');
    expect(waiting).toHaveTextContent('EDT-002 · Backup station');
    expect(within(waiting).getAllByText('—').length).toBeGreaterThan(0);
    expect(waiting).not.toHaveTextContent('Windows');
    expect(within(waiting).getByText(say('standing.pending'))).toBeInTheDocument();
    expect(waiting).toHaveTextContent(/^.*Asked to join 28 Dec 2026, \d\d:\d\d.*$/);
    expect(within(waiting).getByRole('button', { name: say('actions.withdraw') })).toBeInTheDocument();
    expect(within(waiting).getByRole('button', { name: say('actions.letIn') })).toBeInTheDocument();

    // Each standing counted on its tab, and the switch read once beside the list
    expect(tabOf('All')).toHaveTextContent('3');
    expect(tabOf('Waiting')).toHaveTextContent('1');
    expect(tabOf('Let in')).toHaveTextContent('1');
    expect(tabOf('Withdrawn')).toHaveTextContent('1');
    expect(lists(asked)).toHaveLength(1);
    expect(asked.find((call) => call.url === '/settings').params).toEqual({ group: 'devices' });
    expect(screen.getByRole('checkbox', { name: say('joining.switch') })).toBeChecked();
    expect(screen.getByText(say('joining.on'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('joining.save') })).not.toBeInTheDocument();
    noRawWords();
  });

  it('a tab narrows the list without asking the server again, and says when a standing has no computer', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(tabOf('Waiting'));

    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('EDIT-02')).toBeInTheDocument();
    expect(within(table).queryByText('DESKTOP-A17')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('3 computers');
    expect(within(table).getAllByText('—').length).toBeGreaterThan(0);

    fireEvent.click(tabOf('Withdrawn'));

    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('Reported stolen')).toBeInTheDocument();
    expect(lists(asked)).toHaveLength(1);

    fireEvent.click(tabOf('Let in'));

    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('DESKTOP-A17')).toBeInTheDocument();

    cleanup();

    devicesServer({ computers: [aDevice({})] });
    renderAt();

    const onlyOne = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(tabOf('Withdrawn'));

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(say('empty.revoked'))).toBeInTheDocument();
  });

  it('a waiting computer is let in: the dialog says whose it is and what happens, and the server is asked with nothing but its name', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'EDIT-02')).getByRole('button', { name: say('actions.letIn') }));
    const dialog = await screen.findByRole('dialog', { name: say('letInDialog.title', { name: 'EDIT-02' }) });

    expect(within(dialog).getByText('Mary Wanjiku’s account')).toBeInTheDocument();
    expect(within(dialog).getByText(say('letInDialog.lead', { owner: 'Mary Wanjiku' }))).toBeInTheDocument();
    expect(within(dialog).getByText(say('letInDialog.recorded'))).toBeInTheDocument();
    expect(asked.filter((call) => /approve$/.test(call.url))).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: say('letInDialog.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('letInDialog.done', { name: 'EDIT-02' }))).toBeInTheDocument();
    expect(asked.find((call) => /approve$/.test(call.url)).url).toBe('/agent/devices/EDT-002/approve');
    expect(asked.find((call) => /approve$/.test(call.url)).body).toBeNull();
    await waitFor(() => expect(within(rowOf(table, 'EDIT-02')).getByText(say('standing.approved'))).toBeInTheDocument());
    expect(within(rowOf(table, 'EDIT-02')).queryByRole('button', { name: say('actions.letIn') })).not.toBeInTheDocument();
    expect(lists(asked)).toHaveLength(2);
    expect(tabOf('Waiting')).toHaveTextContent('0');
    expect(tabOf('Let in')).toHaveTextContent('2');
    noRawWords();
  });

  it('a withdrawn computer is let back in with words of its own, and its reason is kept on the row', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'LAPTOP-B2')).getByRole('button', { name: say('actions.letBack') }));
    const dialog = await screen.findByRole('dialog', { name: say('letInDialog.titleBack', { name: 'LAPTOP-B2' }) });

    expect(within(dialog).getByText('Sam Otieno’s account · Windows 11 Pro · D:\\Footage')).toBeInTheDocument();
    expect(within(dialog).getByText(say('letInDialog.leadBack', { owner: 'Sam Otieno' }))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: say('letInDialog.confirmBack') })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: say('letInDialog.confirmBack') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('letInDialog.doneBack', { name: 'LAPTOP-B2' }))).toBeInTheDocument();
    expect(asked.find((call) => /approve$/.test(call.url)).url).toBe('/agent/devices/EDT-003/approve');
    await waitFor(() => expect(within(rowOf(table, 'LAPTOP-B2')).getByText(say('standing.approved'))).toBeInTheDocument());
    // The reason leaves with the withdrawal
    expect(within(table).queryByText('Reported stolen')).not.toBeInTheDocument();
  });

  it('a computer is withdrawn with a reason, or with none: the server is asked with what was typed', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'DESKTOP-A17')).getByRole('button', { name: say('actions.withdraw') }));
    const dialog = await screen.findByRole('dialog', { name: say('withdrawDialog.title', { name: 'DESKTOP-A17' }) });

    expect(within(dialog).getByText(say('withdrawDialog.lead'))).toBeInTheDocument();
    expect(within(dialog).getByText(say('withdrawDialog.reasonHelp'))).toBeInTheDocument();
    expect(within(dialog).getByLabelText(say('withdrawDialog.reason'))).toHaveAttribute('maxlength', '500');

    fireEvent.change(within(dialog).getByLabelText(say('withdrawDialog.reason')), { target: { value: '  Left in a taxi  ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('withdrawDialog.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('withdrawDialog.done', { name: 'DESKTOP-A17' }))).toBeInTheDocument();
    expect(asked.find((call) => /revoke$/.test(call.url)).url).toBe('/agent/devices/EDT-001/revoke');
    expect(asked.find((call) => /revoke$/.test(call.url)).body).toEqual({ reason: 'Left in a taxi' });
    await waitFor(() => expect(within(rowOf(table, 'DESKTOP-A17')).getByText(say('standing.revoked'))).toBeInTheDocument());
    expect(within(table).getByText('Left in a taxi')).toBeInTheDocument();
    expect(tabOf('Withdrawn')).toHaveTextContent('2');

    // The waiting one, with no reason: the dialog says what staying out means
    fireEvent.click(within(rowOf(table, 'EDIT-02')).getByRole('button', { name: say('actions.withdraw') }));
    const waiting = await screen.findByRole('dialog', { name: say('withdrawDialog.title', { name: 'EDIT-02' }) });

    expect(within(waiting).getByText(say('withdrawDialog.leadWaiting'))).toBeInTheDocument();
    fireEvent.click(within(waiting).getByRole('button', { name: say('withdrawDialog.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf(table, 'EDIT-02')).getByText(say('standing.revoked'))).toBeInTheDocument());
    expect(within(rowOf(table, 'EDIT-02')).getByText(say('noReason'))).toBeInTheDocument();
    noRawWords();
  });

  it('a refusal of a reason is said under the reason and nowhere else; a computer that is gone is said so, and the list is read again', async () => {
    let tries = 0;
    const { asked } = devicesServer({ onRequest: (call) => (/revoke$/.test(call.url) && ++tries === 1 ? { status: 422, data: { message: 'The reason field must not be greater than 500 characters.', errors: { reason: ['The reason field must not be greater than 500 characters.'] } } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'DESKTOP-A17')).getByRole('button', { name: say('actions.withdraw') }));
    const dialog = await screen.findByRole('dialog', { name: say('withdrawDialog.title', { name: 'DESKTOP-A17' }) });

    fireEvent.click(within(dialog).getByRole('button', { name: say('withdrawDialog.confirm') }));

    expect(await within(dialog).findByText('The reason field must not be greater than 500 characters.')).toBeInTheDocument();
    expect(within(dialog).queryByText(say('withdrawDialog.refused'))).not.toBeInTheDocument();
    expect(within(dialog).getAllByText(/must not be greater/)).toHaveLength(1);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    noRawWords();

    // A computer that is gone from the list (404)
    cleanup();

    let approveTries = 0;
    const second = devicesServer({ onRequest: (call) => (/approve$/.test(call.url) && ++approveTries === 1 ? { status: 404, data: { message: 'No query results for model [App\\Models\\Agent]' } } : null) });
    renderAt();

    const tables = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(tables, 'EDIT-02')).getByRole('button', { name: say('actions.letIn') }));
    const gone = await screen.findByRole('dialog', { name: say('letInDialog.title', { name: 'EDIT-02' }) });

    fireEvent.click(within(gone).getByRole('button', { name: say('letInDialog.confirm') }));

    expect(await within(gone).findByText(say('gone'))).toBeInTheDocument();
    expect(within(gone).queryByText(/No query results/)).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(lists(second.asked)).toHaveLength(2));
  });

  it('the switch is changed, saved with its meaning, and read back; Undo puts it back; a refused save is said and the change kept', async () => {
    const { asked } = devicesServer();
    renderAt();

    const box = await screen.findByRole('checkbox', { name: say('joining.switch') });

    expect(saves(asked)).toHaveLength(0);

    fireEvent.click(box);

    expect(box).not.toBeChecked();
    expect(screen.getByText(say('joining.off'))).toBeInTheDocument();
    expect(screen.getByText(say('joining.note'))).toBeInTheDocument();
    expect(screen.getByText(say('joining.unsaved'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('joining.save') })).toBeInTheDocument();
    // Nothing is saved by the tick alone
    expect(saves(asked)).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: say('joining.undo') }));

    expect(box).toBeChecked();
    expect(screen.getByText(say('joining.on'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('joining.save') })).not.toBeInTheDocument();
    expect(saves(asked)).toHaveLength(0);

    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: say('joining.save') }));

    await waitFor(() => expect(screen.queryByRole('button', { name: say('joining.save') })).not.toBeInTheDocument());
    expect(saves(asked)).toHaveLength(1);
    expect(saves(asked)[0].body).toEqual({ settings: [{ key: AUTO_APPROVE, value: false }] });
    expect(screen.getByText(say('joining.savedOff'))).toBeInTheDocument();
    expect(box).not.toBeChecked();
    // Read again, so that what is shown is what is kept
    expect(asked.filter((call) => call.url === '/settings' && call.method === 'get')).toHaveLength(2);

    // A save the server refuses: said in the page's words, the tick kept to be saved again
    cleanup();

    let puts = 0;
    const refusedSave = devicesServer({ onRequest: (call) => (call.method === 'put' && ++puts === 1 ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    const again = await screen.findByRole('checkbox', { name: say('joining.switch') });

    fireEvent.click(again);
    fireEvent.click(screen.getByRole('button', { name: say('joining.save') }));

    expect(await screen.findByText(say('joining.saveFailed'))).toBeInTheDocument();
    expect(screen.queryByText('Server Error')).not.toBeInTheDocument();
    expect(again).not.toBeChecked();
    expect(screen.getByRole('button', { name: say('joining.save') })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('joining.save') }));

    await waitFor(() => expect(screen.queryByRole('button', { name: say('joining.save') })).not.toBeInTheDocument());
    expect(saves(refusedSave.asked)).toHaveLength(2);
    noRawWords();
  });

  it('the switch is shown as the server keeps it: off when the row says 0, on when there is no row', async () => {
    devicesServer({ setting: '0' });
    renderAt();

    expect(await screen.findByRole('checkbox', { name: say('joining.switch') })).not.toBeChecked();
    expect(screen.getByText(say('joining.off'))).toBeInTheDocument();

    cleanup();

    devicesServer({ setting: null });
    renderAt();

    expect(await screen.findByRole('checkbox', { name: say('joining.switch') })).toBeChecked();
  });

  it('a list read again after a decision does not undo a tick not saved yet', async () => {
    const { asked } = devicesServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });
    const box = screen.getByRole('checkbox', { name: say('joining.switch') });

    fireEvent.click(box);

    expect(box).not.toBeChecked();

    fireEvent.click(within(rowOf(table, 'EDIT-02')).getByRole('button', { name: say('actions.letIn') }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: say('letInDialog.confirm') }));

    await waitFor(() => expect(lists(asked)).toHaveLength(2));
    expect(box).not.toBeChecked();
    expect(screen.getByText(say('joining.unsaved'))).toBeInTheDocument();
  });

  it('a read that fails is said in the page’s words with the way back, and reads again', async () => {
    let reads = 0;
    const { asked } = devicesServer({ onRequest: (call) => (call.url === '/agent/devices' && ++reads === 1 ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    const notice = await screen.findByRole('alert');

    expect(notice).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByText('Server Error')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(within(notice).getByRole('button', { name: say('readAgain') }));

    expect(await screen.findByRole('table', { name: say('title') })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(lists(asked)).toHaveLength(2);
    noRawWords();
  });

  it('with no computer yet, the page says how one comes to be here, and the switch is there to set before it does', async () => {
    devicesServer({ computers: [] });
    renderAt();

    expect(await screen.findByText(say('empty.title'))).toBeInTheDocument();
    expect(screen.getByText(say('empty.text'))).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('0 computers');
    expect(tabOf('All')).toHaveTextContent('0');
    expect(screen.getByRole('checkbox', { name: say('joining.switch') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    noRawWords();
  });
});
