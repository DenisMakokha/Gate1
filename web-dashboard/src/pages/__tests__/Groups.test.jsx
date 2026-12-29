import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import groupsWords from '../../messages/groups';
import { words } from '../../messages';
import Groups from '../Groups';

const say = words(groupsWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const COORDINATOR = { id: 9, name: 'Coordinator', email: 'coordinator@example.com', roles: ['team-lead'], is_active: true };
const LEADER = { id: 51, name: 'Rose Awiti', email: 'rose@example.com', roles: ['group-leader'], is_active: true };

const MEETINGS = [
  { id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' },
  { id: 8, name: 'Nairobi 2027', status: 'draft', start_date: '2027-02-03T00:00:00.000000Z' },
];

const aGroup = (over) => ({ id: 3, group_code: 'G-01', name: 'East', description: 'Camera 1 and 2', leader_id: 51, leader_phone: '+254 700 000 001', is_active: true, event_id: 7, leader: { id: 51, name: 'Rose Awiti', email: 'rose@example.com' }, event: { id: 7, name: 'Nairobi 2026' }, members_count: 2, open_issues: 0, ...over });

const GROUPS = () => [
  aGroup({}),
  aGroup({ id: 4, group_code: 'G-02', name: 'West', description: '', leader_id: null, leader_phone: null, leader: null, open_issues: 3 }),
  aGroup({ id: 9, group_code: 'G-03', name: 'North', event_id: 8, event: { id: 8, name: 'Nairobi 2027' }, members_count: 0, leader: null, leader_id: null, leader_phone: null }),
];

const MEMBERS = { 3: [{ id: 60, name: 'Peter Ouma', email: 'peter@example.com', media_today: 12, open_issues: 0, is_online: true }, { id: 52, name: 'Mary Wanjiku', email: 'mary@example.com', media_today: 4, open_issues: 2, is_online: false }], 4: [] };

const ACCOUNTS = [
  { id: 5, name: 'Denis', email: 'who@example.com' },
  { id: 51, name: 'Rose Awiti', email: 'rose@example.com' },
  { id: 60, name: 'Peter Ouma', email: 'peter@example.com' },
  { id: 52, name: 'Mary Wanjiku', email: 'mary@example.com' },
  { id: 61, name: 'John Kariuki', email: 'john@example.com' },
];

/** The server for the page: the meetings, the groups of one, its members, the accounts and every change, each overridable. */
function groupsServer({ who = ADMIN, meetings = MEETINGS, active = MEETINGS[0], groups = GROUPS(), members = structuredClone(MEMBERS), onRequest } = {}) {
  const asked = [];
  let rows = groups;
  let people = members;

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
    if (call.url === '/events/active') return answer(config, 200, { event: active });
    if (call.url === '/events' && call.method === 'get') return answer(config, 200, { data: meetings, current_page: 1, last_page: 1, total: meetings.length, per_page: 50 });
    if (call.url === '/users') return answer(config, 200, { data: ACCOUNTS, current_page: 1, last_page: 1, total: ACCOUNTS.length, per_page: 500 });

    if (call.url === '/groups' && call.method === 'get') {
      // A group leader's list holds their groups only (the server's rule)
      const mine = who.roles.includes('group-leader') ? rows.filter((one) => one.leader_id === who.id) : rows;
      const ofMeeting = mine.filter((one) => String(one.event_id) === String(call.params.event_id));

      return answer(config, 200, { data: ofMeeting, current_page: 1, last_page: 1, total: ofMeeting.length, per_page: 100 });
    }
    if (call.url === '/groups' && call.method === 'post') {
      const made = aGroup({ id: 12, group_code: 'G-04', name: call.body.name, description: call.body.description, leader_id: call.body.leader_id, leader_phone: call.body.leader_phone, leader: ACCOUNTS.find((one) => one.id === call.body.leader_id) ?? null, event_id: call.body.event_id, event: meetings.find((one) => one.id === call.body.event_id), members_count: 0 });

      rows = [...rows, made];
      people = { ...people, [made.id]: [] };

      return answer(config, 201, { status: 'created', group: made });
    }
    if (call.method === 'put' && /^\/groups\/\d+$/.test(call.url)) {
      rows = rows.map((one) => (String(one.id) === call.url.split('/')[2] ? { ...one, name: call.body.name, description: call.body.description, leader_id: call.body.leader_id, leader_phone: call.body.leader_phone, leader: ACCOUNTS.find((account) => account.id === call.body.leader_id) ?? null } : one));

      return answer(config, 200, { status: 'updated', group: rows.find((one) => String(one.id) === call.url.split('/')[2]) });
    }
    if (/^\/groups\/\d+\/members$/.test(call.url)) {
      const id = Number(call.url.split('/')[2]);

      if (call.method === 'get') return answer(config, 200, { members: people[id] ?? [] });

      if (call.method === 'post') {
        const person = ACCOUNTS.find((one) => one.id === call.body.user_id);

        people = { ...people, [id]: [...(people[id] ?? []), { ...person, media_today: 0, open_issues: 0, is_online: false }] };

        return answer(config, 200, { status: 'added' });
      }

      people = { ...people, [id]: (people[id] ?? []).filter((one) => one.id !== call.body.user_id) };

      return answer(config, 200, { status: 'removed' });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("add.done"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Groups /></ToastProvider></AuthProvider></MemoryRouter>);

const nav = () => screen.getByRole('navigation', { name: say('listLabel') });
const groupButton = (code) => within(nav()).getByRole('button', { name: new RegExp(code) });
const detail = () => screen.getByRole('region', { name: /G-\d\d · / });
const table = () => within(detail()).getByRole('table', { name: say('detail.members') });

afterEach(cleanup);

describe('Groups, for an administrator', () => {
  it('shows the groups of the meeting in progress on the left and, on the right, the first one with its leader, its phone and its members; choosing another meeting reads its groups', async () => {
    const { asked } = groupsServer();
    renderAt();

    const region = await screen.findByRole('region', { name: /G-01 · East/ });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Groups');
    expect(within(nav()).getAllByRole('button')).toHaveLength(2);
    expect(groupButton('G-01')).toHaveAttribute('aria-current', 'true');
    expect(groupButton('G-02')).toHaveTextContent('3 open issues');
    expect(groupButton('G-02')).toHaveTextContent('No leader yet');
    expect(screen.getByRole('status')).toHaveTextContent('2 groups');

    expect(within(region).getByRole('heading', { level: 2 })).toHaveTextContent('G-01 · East');
    expect(within(region).getByText('Camera 1 and 2')).toBeInTheDocument();
    expect(within(region).getByText('Rose Awiti')).toBeInTheDocument();
    expect(within(region).getByText('+254 700 000 001')).toBeInTheDocument();

    // The members come with their own read, after the pane
    const members = await within(region).findByRole('table', { name: say('detail.members') });

    expect(within(members).getAllByRole('row')).toHaveLength(3);
    expect(within(members).getByText('Peter Ouma').closest('tr')).toHaveTextContent('12');
    expect(within(members).getByText('Mary Wanjiku').closest('tr')).toHaveTextContent('2 open issues');
    expect(within(members).getByText('At their computer')).toBeInTheDocument();
    expect(within(members).getAllByRole('button', { name: say('detail.remove') })).toHaveLength(2);
    noRawWords();

    // Another meeting's groups
    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: '8' } });

    await waitFor(() => expect(asked.filter((call) => call.url === '/groups' && call.method === 'get').at(-1).params).toEqual({ event_id: 8, per_page: 100 }));
    expect(await screen.findByRole('region', { name: /G-03 · North/ })).toBeInTheDocument();
    expect(within(nav()).getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText(say('detail.noMembers'))).toBeInTheDocument();
  });

  it('a group is made in a dialog for the meeting chosen: what is wrong is said before the server is asked, what it refuses at the field, and the group is then shown', async () => {
    let tries = 0;
    const { asked } = groupsServer({ onRequest: (call) => (call.url === '/groups' && call.method === 'post' && ++tries === 1 ? { status: 422, data: { message: 'The name has already been taken.', errors: { name: ['The name has already been taken.'] } } } : null) });
    renderAt();
    await screen.findByRole('region', { name: /G-01 · East/ });

    fireEvent.click(screen.getByRole('button', { name: say('newGroup') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });

    expect(within(dialog).getByText(say('form.forMeeting', { name: 'Nairobi 2026' }))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needName'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/groups' && call.method === 'post')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(say('form.name')), { target: { value: 'South' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.about')), { target: { value: 'Camera 3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('The name has already been taken.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(asked.filter((call) => call.url === '/groups' && call.method === 'post').at(-1).body).toEqual({ name: 'South', description: 'Camera 3', leader_id: null, leader_phone: null, event_id: 7 });
    expect(await screen.findByText(say('form.saved', { name: 'South' }))).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: /G-04 · South/ })).toBeInTheDocument();
    noRawWords();
  });

  it('a group is changed with a new leader and phone, and what is shown follows', async () => {
    const { asked } = groupsServer();
    renderAt();
    await screen.findByRole('region', { name: /G-01 · East/ });

    fireEvent.click(screen.getByRole('button', { name: say('detail.change') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'East' }) });

    expect(within(dialog).getByLabelText(say('form.name'))).toHaveValue('East');
    await waitFor(() => expect(within(dialog).getByLabelText(say('form.leader'))).not.toBeDisabled());
    fireEvent.change(within(dialog).getByLabelText(say('form.leader')), { target: { value: '60' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.phone')), { target: { value: '+254 700 000 060' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.saveEdit') }));

    await waitFor(() => expect(asked.filter((call) => call.method === 'put' && call.url === '/groups/3').at(-1)?.body).toEqual({ name: 'East', description: 'Camera 1 and 2', leader_id: 60, leader_phone: '+254 700 000 060' }));
    expect(await screen.findByText(say('form.savedEdit', { name: 'East' }))).toBeInTheDocument();
    await waitFor(() => expect(within(detail()).getByText('Peter Ouma', { selector: 'dd' })).toBeInTheDocument());
  });

  it('a member is added from the people not in the group, asked for nothing before a person is chosen, and removed after being asked', async () => {
    const { asked } = groupsServer();
    renderAt();
    await screen.findByRole('region', { name: /G-01 · East/ });

    fireEvent.click(screen.getByRole('button', { name: say('detail.add') }));
    const dialog = await screen.findByRole('dialog', { name: say('add.title', { name: 'East' }) });

    await waitFor(() => expect(within(dialog).getByLabelText(say('add.person'))).not.toBeDisabled());
    const options = within(dialog).getAllByRole('option').map((one) => one.textContent);

    expect(options).toEqual([say('add.choose'), 'Denis (who@example.com)', 'Rose Awiti (rose@example.com)', 'John Kariuki (john@example.com)']);

    fireEvent.click(within(dialog).getByRole('button', { name: say('add.confirm') }));

    expect(await within(dialog).findByText(say('add.needPerson'))).toBeInTheDocument();
    expect(asked.some((call) => call.method === 'post' && /\/members$/.test(call.url))).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(say('add.person')), { target: { value: '61' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('add.confirm') }));

    await waitFor(() => expect(asked.find((call) => call.method === 'post' && call.url === '/groups/3/members')?.body).toEqual({ user_id: 61 }));
    expect(await screen.findByText(say('add.done', { name: 'John Kariuki', group: 'East' }))).toBeInTheDocument();
    await waitFor(() => expect(within(table()).getAllByRole('row')).toHaveLength(4));

    // Removing is asked for first
    fireEvent.click(within(within(table()).getByText('John Kariuki').closest('tr')).getByRole('button', { name: say('detail.remove') }));
    const removing = await screen.findByRole('dialog', { name: say('remove.title', { name: 'John Kariuki', group: 'East' }) });

    expect(within(removing).getByText(say('remove.text'))).toBeInTheDocument();
    fireEvent.click(within(removing).getByRole('button', { name: say('remove.confirm') }));

    await waitFor(() => expect(asked.find((call) => call.method === 'delete' && call.url === '/groups/3/members')?.body).toEqual({ user_id: 61 }));
    expect(await screen.findByText(say('remove.done', { name: 'John Kariuki', group: 'East' }))).toBeInTheDocument();
    await waitFor(() => expect(within(table()).queryByText('John Kariuki')).not.toBeInTheDocument());
    noRawWords();
  });
});

describe('Groups, for those who only read', () => {
  it('a group leader sees their own groups only and no way to change anything; the list of accounts is never asked for', async () => {
    const { asked } = groupsServer({ who: LEADER });
    renderAt();

    await screen.findByRole('region', { name: /G-01 · East/ });

    expect(within(nav()).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: say('newGroup') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('detail.change') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('detail.add') })).not.toBeInTheDocument();
    expect(within(await screen.findByRole('table', { name: say('detail.members') })).queryByRole('button', { name: say('detail.remove') })).not.toBeInTheDocument();
    expect(asked.some((call) => call.url === '/users')).toBe(false);
    expect(screen.getByText(say('lead.reader'))).toBeInTheDocument();
  });

  it('the coordinator sees every group of the meeting and no way to change anything', async () => {
    const { asked } = groupsServer({ who: COORDINATOR });
    renderAt();

    await screen.findByRole('region', { name: /G-01 · East/ });

    expect(within(nav()).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: say('newGroup') })).not.toBeInTheDocument();
    expect(asked.some((call) => call.url === '/users')).toBe(false);
  });

  it('with no meeting at all, an administrator is told to make one first', async () => {
    groupsServer({ meetings: [], active: null });
    renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('newGroup') })).not.toBeInTheDocument();
  });

  it('when the groups cannot be read, it is said, and reading again is offered', async () => {
    let tries = 0;
    groupsServer({ onRequest: (call) => (call.url === '/groups' && call.method === 'get' && ++tries === 1 ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: say('refresh') }));

    await waitFor(() => expect(screen.queryByText(say('loadFailed'))).not.toBeInTheDocument());
    expect(await screen.findByRole('region', { name: /G-01 · East/ })).toBeInTheDocument();
  });
});
