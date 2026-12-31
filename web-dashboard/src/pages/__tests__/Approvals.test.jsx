import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import approvalsWords from '../../messages/approvals';
import { words } from '../../messages';
import Approvals from '../Approvals';
import { groupName } from '../approvals/shared';

const say = words(approvalsWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const LEADER = { id: 51, name: 'Rose Awiti', email: 'rose@example.com', roles: ['group-leader'], is_active: true };

const ACTIVE = { id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' };

const GROUPS = [
  { id: 3, group_code: 'G-01', name: 'East', event_id: 7, event: { id: 7, name: 'Nairobi 2026' }, leader_id: 51 },
  { id: 20, group_code: 'G-08', name: 'Lakeside', event_id: 6, event: { id: 6, name: 'Kisumu 2026' }, leader_id: null },
  { id: 4, group_code: 'G-02', name: 'West', event_id: 7, event: { id: 7, name: 'Nairobi 2026' }, leader_id: 54 },
];

const aPerson = (over) => ({ id: 60, name: 'Peter Ouma', email: 'peter@example.com', phone: '+254 700 000 002', registration_notes: 'I name the clips of the East group. Rose asked me to come.', created_at: '2026-12-29T08:10:00.000000Z', groups: [], ...over });

const WAITING = () => [
  aPerson({}),
  aPerson({ id: 61, name: 'Mary Wanjiku', email: 'mary@example.com', phone: null, registration_notes: null, created_at: '2026-12-28T15:40:00.000000Z', groups: [{ id: 3, group_code: 'G-01', name: 'East' }] }),
  aPerson({ id: 62, name: 'Sam Otieno', email: 'sam@example.com', phone: '0700 000 003', registration_notes: 'Second hall.', created_at: '2026-12-27T09:00:00.000000Z' }),
];

/** The server for the page: the people waiting, the groups, and each decision, each overridable. */
/** `mailSet` false: the server has no mail set; `mailed` false: a decision's letter did not leave */
function approvalsServer({ who = ADMIN, waiting = WAITING(), groups = GROUPS, mailSet, mailed, onRequest } = {}) {
  const asked = [];
  let rows = waiting;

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
    if (call.url === '/registrations/pending') {
      const perPage = 20;
      const pageNumber = Number(call.params.page ?? 1);
      const found = rows.slice((pageNumber - 1) * perPage, pageNumber * perPage);

      return answer(config, 200, { data: found, current_page: pageNumber, last_page: Math.max(1, Math.ceil(rows.length / perPage)), total: rows.length, per_page: perPage, ...(mailSet === undefined ? {} : { mail_set: mailSet }) });
    }
    if (call.url === '/groups') {
      // A group leader's list holds the groups they lead (the server's rule)
      const mine = who.roles.includes('group-leader') && !who.roles.includes('admin') ? groups.filter((one) => one.leader_id === who.id) : groups;

      return answer(config, 200, { data: mine, current_page: 1, last_page: 1, total: mine.length, per_page: 100 });
    }
    if (/^\/registrations\/\d+\/approve$/.test(call.url)) {
      rows = rows.filter((one) => String(one.id) !== call.url.split('/')[2]);

      return answer(config, 200, { message: 'User approved successfully', user: {}, ...(mailed === undefined ? {} : { mailed }) });
    }
    if (/^\/registrations\/\d+\/reject$/.test(call.url)) {
      rows = rows.filter((one) => String(one.id) !== call.url.split('/')[2]);

      return answer(config, 200, { message: 'Registration rejected', ...(mailed === undefined ? {} : { mailed }) });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("columns.who"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Approvals /></ToastProvider></AuthProvider></MemoryRouter>);

const lists = (asked) => asked.filter((call) => call.url === '/registrations/pending');
const rowOf = (table, name) => within(table).getByText(name).closest('tr');

afterEach(cleanup);

describe('the helpers of Approvals', () => {
  it('a group goes by its code and name, and by its meeting when that is not the one in progress', () => {
    expect(groupName(GROUPS[0], 7)).toBe('G-01 · East');
    expect(groupName(GROUPS[1], 7)).toBe('G-08 · Lakeside · Kisumu 2026');
    expect(groupName({ id: 9, name: 'North', event_id: 8, event: { id: 8, name: 'Nairobi 2027' } }, undefined)).toBe('North · Nairobi 2027');
  });
});

describe('Approvals, when the server has no mail set', () => {
  it('the page says so before any decision, and after one it says the person was not mailed; an administrator is led to Settings', async () => {
    const { asked } = approvalsServer({ mailSet: false, mailed: false });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });
    const notice = screen.getByRole('alert');

    expect(notice).toHaveTextContent(say('mailNotSet'));
    expect(within(notice).getByRole('button', { name: say('toSettings') })).toBeInTheDocument();
    expect(screen.getByText(say('lead.staff'))).toBeInTheDocument();

    fireEvent.click(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.approve') }));
    const dialog = await screen.findByRole('dialog', { name: say('approve.title', { name: 'Peter Ouma' }) });

    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('approve.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('approve.doneNotMailed', { name: 'Peter Ouma', group: 'East' }))).toBeInTheDocument();
    expect(screen.queryByText(/They are mailed/)).not.toBeInTheDocument();

    fireEvent.click(within(rowOf(table, 'Mary Wanjiku')).getByRole('button', { name: say('actions.refuse') }));
    const refusing = await screen.findByRole('dialog', { name: say('refuse.title', { name: 'Mary Wanjiku' }) });

    fireEvent.click(within(refusing).getByRole('button', { name: say('refuse.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('refuse.doneNotMailed', { name: 'Mary Wanjiku' }))).toBeInTheDocument();
    noRawWords();
  });

  it('a leader is told to ask an administrator, with no way to Settings', async () => {
    approvalsServer({ who: LEADER, mailSet: false });
    renderAt();

    await screen.findByRole('table', { name: say('title') });

    const notice = screen.getByRole('alert');

    expect(notice).toHaveTextContent(say('mailNotSetAsk'));
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument();
  });

  it('a letter that did not leave is not said to have left, even where mail is set', async () => {
    approvalsServer({ mailSet: true, mailed: false });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(within(rowOf(table, 'Mary Wanjiku')).getByRole('button', { name: say('actions.refuse') }));
    const refusing = await screen.findByRole('dialog', { name: say('refuse.title', { name: 'Mary Wanjiku' }) });

    fireEvent.click(within(refusing).getByRole('button', { name: say('refuse.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('refuse.doneNotMailed', { name: 'Mary Wanjiku' }))).toBeInTheDocument();
  });
});

describe('Approvals, for an administrator', () => {
  it('lists the people waiting with who they are, when they asked, their groups and why they asked, a page at a time', async () => {
    const { asked } = approvalsServer({ waiting: [...WAITING(), ...Array.from({ length: 19 }, (_, at) => aPerson({ id: 100 + at, name: `Person ${at}`, email: `p${at}@example.com` }))] });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Approvals');
    expect(screen.getByText(say('lead.staff'))).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('22 people waiting');
    expect(lists(asked).at(-1).params).toEqual({ page: 1 });

    const first = rowOf(table, 'Peter Ouma');

    expect(first).toHaveTextContent('peter@example.com');
    expect(first).toHaveTextContent('+254 700 000 002');
    expect(first).toHaveTextContent('29 Dec 2026');
    expect(first).toHaveTextContent('No group yet');
    expect(first).toHaveTextContent('I name the clips of the East group. Rose asked me to come.');
    expect(rowOf(table, 'Mary Wanjiku')).toHaveTextContent('G-01 · East');
    expect(rowOf(table, 'Mary Wanjiku')).not.toHaveTextContent('0700');
    expect(within(table).getAllByRole('row')).toHaveLength(21);
    expect(screen.getByText(say('page', { page: 1, pages: 2 }))).toBeInTheDocument();
    noRawWords();

    fireEvent.click(screen.getByRole('button', { name: say('next') }));

    await waitFor(() => expect(lists(asked).at(-1).params).toEqual({ page: 2 }));
    expect(await screen.findByText(say('page', { page: 2, pages: 2 }))).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    // What is said above the list is how many wait in all, not how many are on the page
    expect(screen.getByRole('status')).toHaveTextContent('22 people waiting');

    // The groups are read when an approval is begun, not before
    expect(asked.filter((call) => call.url === '/groups')).toHaveLength(0);
  });

  it('a person is approved into a group: the group is asked for before the server, and a refusal is said in words', async () => {
    let tries = 0;
    const { asked } = approvalsServer({ onRequest: (call) => (/approve$/.test(call.url) && ++tries === 1 ? { status: 404, data: { message: 'No query results for model [App\\Models\\User]' } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.approve') }));
    const dialog = await screen.findByRole('dialog', { name: say('approve.title', { name: 'Peter Ouma' }) });

    expect(await within(dialog).findByText('peter@example.com · +254 700 000 002')).toBeInTheDocument();
    expect(await within(dialog).findByRole('option', { name: 'G-08 · Lakeside · Kisumu 2026' })).toBeInTheDocument();

    // No group chosen: said before the server is asked
    fireEvent.click(within(dialog).getByRole('button', { name: say('approve.confirm') }));

    expect(await within(dialog).findByText(say('approve.needGroup'))).toBeInTheDocument();
    expect(asked.filter((call) => /approve$/.test(call.url))).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText(say('approve.note')), { target: { value: ' Rose vouches for them. ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('approve.confirm') }));

    expect(await within(dialog).findByText(say('gone'))).toBeInTheDocument();
    expect(asked.find((call) => /approve$/.test(call.url)).url).toBe('/registrations/60/approve');
    expect(asked.find((call) => /approve$/.test(call.url)).body).toEqual({ group_id: 3, notes: 'Rose vouches for them.' });

    // Decided: the dialog closes, it is said, and the list is read again
    fireEvent.click(within(dialog).getByRole('button', { name: say('approve.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('approve.done', { name: 'Peter Ouma', group: 'East' }))).toBeInTheDocument();
    await waitFor(() => expect(within(table).queryByText('Peter Ouma')).not.toBeInTheDocument());
    expect(screen.getAllByRole('status').some((one) => one.textContent === say('countMany', { n: 2 }))).toBe(true);
    noRawWords();
  });

  it('the groups are read again each time a decision is begun, so a group made while the page was open is among the choices', async () => {
    // Until 31 December 2026 they were read once a visit: on the venue's NAS a group made in another tab never appeared,
    // and the administrator had no group of the meeting to choose
    let groups = [GROUPS[2]];
    const { asked } = approvalsServer({ onRequest: (call) => (call.url === '/groups' ? { status: 200, data: { data: groups } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.approve') }));
    const dialog = await screen.findByRole('dialog', { name: say('approve.title', { name: 'Peter Ouma' }) });

    expect(await within(dialog).findByRole('option', { name: 'G-02 · West' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: 'G-08 · Lakeside · Kisumu 2026' })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: say('cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // A group is made elsewhere meanwhile
    groups = [...groups, GROUPS[1]];

    fireEvent.click(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.approve') }));
    const again = await screen.findByRole('dialog', { name: say('approve.title', { name: 'Peter Ouma' }) });

    expect(await within(again).findByRole('option', { name: 'G-08 · Lakeside · Kisumu 2026' })).toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/groups')).toHaveLength(2);
  });

  it('a person is refused with a reason that is mailed to them, asked for first', async () => {
    const { asked } = approvalsServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'Mary Wanjiku')).getByRole('button', { name: say('actions.refuse') }));
    const dialog = await screen.findByRole('dialog', { name: say('refuse.title', { name: 'Mary Wanjiku' }) });

    expect(within(dialog).getByText(say('refuse.lead'))).toBeInTheDocument();
    expect(asked.filter((call) => /reject$/.test(call.url))).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(say('refuse.reason')), { target: { value: 'Ask the coordinator for an invitation.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('refuse.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('refuse.done', { name: 'Mary Wanjiku' }))).toBeInTheDocument();
    expect(asked.find((call) => /reject$/.test(call.url)).url).toBe('/registrations/61/reject');
    expect(asked.find((call) => /reject$/.test(call.url)).body).toEqual({ reason: 'Ask the coordinator for an invitation.' });
    await waitFor(() => expect(within(table).queryByText('Mary Wanjiku')).not.toBeInTheDocument());
    noRawWords();
  });

  it('when nobody is waiting it says so, with the way to invitations; when the list cannot be read, that is said too', async () => {
    approvalsServer({ waiting: [] });
    const view = renderAt();

    expect(await screen.findByText(say('empty.title'))).toBeInTheDocument();
    expect(screen.getByText(say('empty.text'), { exact: false })).toBeInTheDocument();
    expect(screen.getByText(say('empty.invite'), { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('empty.toUsers') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    view.unmount();

    approvalsServer({ onRequest: (call) => (call.url === '/registrations/pending' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('Approvals, for a group leader', () => {
  it('the lead says whose they are, and the groups offered are the leader’s own, the meeting in progress first', async () => {
    const { asked } = approvalsServer({ who: LEADER, onRequest: (call) => (/approve$/.test(call.url) ? { status: 403, data: { error: 'You can only approve users for your own groups' } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByText(say('lead.leader'))).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(4);

    fireEvent.click(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.approve') }));
    const dialog = await screen.findByRole('dialog', { name: say('approve.title', { name: 'Peter Ouma' }) });

    await waitFor(() => expect(asked.some((call) => call.url === '/groups')).toBe(true));
    expect(await within(dialog).findByRole('option', { name: 'G-01 · East' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: 'G-02 · West' })).not.toBeInTheDocument();

    // What the server says of a reach beyond the leader's groups is shown as it is said
    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('approve.confirm') }));

    expect(await within(dialog).findByText('You can only approve users for your own groups')).toBeInTheDocument();
    noRawWords();
  });
});
