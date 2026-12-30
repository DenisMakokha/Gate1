import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import shiftsWords from '../../messages/shifts';
import { words } from '../../messages';
import Shifts from '../Shifts';
import { dayMoved, hoursOf, minutesOf, overlaps, todayAsDay } from '../shifts/shared';

const say = words(shiftsWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const COORDINATOR = { id: 9, name: 'Coordinator', email: 'coordinator@example.com', roles: ['team-lead'], is_active: true };
const LEADER = { id: 51, name: 'Rose Awiti', email: 'rose@example.com', roles: ['group-leader'], is_active: true };

const TODAY = todayAsDay();
const TOMORROW = dayMoved(TODAY, 1);

const MEETINGS = [{ id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' }];

const GROUPS = [
  { id: 3, group_code: 'G-01', name: 'East', event_id: 7, leader_id: 51 },
  { id: 4, group_code: 'G-02', name: 'West', event_id: 7, leader_id: null },
];

const EDITORS = [
  { id: 60, name: 'Peter Ouma', email: 'peter@example.com', is_online: true, groups: [{ id: 3, name: 'East', group_code: 'G-01' }] },
  { id: 52, name: 'John Kariuki', email: 'john@example.com', is_online: false, groups: [{ id: 4, name: 'West', group_code: 'G-02' }] },
];

const aShift = (over) => ({ id: 301, event_id: 7, event_name: 'Nairobi 2026', user_id: 60, user_name: 'Peter Ouma', group_id: 3, group_code: 'G-01', group_name: 'East', shift_date: TODAY, start_time: '08:00', end_time: '16:00', status: 'active', checked_in_at: '2026-12-30T08:02:00.000000Z', checked_out_at: null, notes: 'Opens the hall.', is_currently_active: true, is_starting_soon: false, is_online: true, ...over });

const TODAY_SHIFTS = () => [
  aShift({}),
  aShift({ id: 302, user_id: 52, user_name: 'John Kariuki', group_id: 4, group_code: 'G-02', group_name: 'West', start_time: '23:59', end_time: '23:59', status: 'scheduled', checked_in_at: null, notes: null, is_currently_active: false, is_starting_soon: false, is_online: false }),
];

/** The server for the page: the meetings, the groups, the editors and the shifts of a day, each overridable. */
function shiftsServer({ who = ADMIN, meetings = MEETINGS, shiftsOf = { [TODAY]: TODAY_SHIFTS(), [TOMORROW]: [] }, onRequest } = {}) {
  const asked = [];
  const days = structuredClone(shiftsOf);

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
    if (call.url === '/events/active') return answer(config, 200, { event: meetings[0] ?? null });
    if (call.url === '/events' && call.method === 'get') return answer(config, 200, { data: meetings, current_page: 1, last_page: 1, total: meetings.length, per_page: 50 });
    if (call.url === '/groups') {
      const mine = who.roles.includes('group-leader') && !who.roles.includes('admin') ? GROUPS.filter((one) => one.leader_id === who.id) : GROUPS;

      return answer(config, 200, { data: mine, current_page: 1, last_page: 1, total: mine.length, per_page: 100 });
    }
    if (call.url === '/users/editors-status') {
      const mine = who.roles.includes('group-leader') && !who.roles.includes('admin') ? EDITORS.filter((one) => one.groups.some((group) => group.id === 3)) : EDITORS;

      return answer(config, 200, { editors: mine });
    }
    if (call.url === '/shifts' && call.method === 'get') {
      const mine = who.roles.includes('group-leader') && !who.roles.includes('admin') ? (days[call.params.date] ?? []).filter((one) => one.group_id === 3) : days[call.params.date] ?? [];
      const count = (status) => mine.filter((one) => one.status === status).length;

      return answer(config, 200, { date: call.params.date, shifts: mine, by_time_slot: {}, summary: { total: mine.length, scheduled: count('scheduled'), active: count('active'), completed: count('completed'), missed: count('missed') } });
    }
    if (call.url === '/shifts' && call.method === 'post') {
      const made = aShift({ ...call.body, id: 400, status: 'scheduled', checked_in_at: null, notes: call.body.notes, is_currently_active: false, is_online: false, user_name: EDITORS.find((one) => one.id === call.body.user_id)?.name, group_name: GROUPS.find((one) => one.id === call.body.group_id)?.name, group_code: GROUPS.find((one) => one.id === call.body.group_id)?.group_code });
      const day = call.body.shift_date;

      days[day] = [...(days[day] ?? []), made];

      return answer(config, 201, { message: 'Shift created successfully', shift: made });
    }
    if (/^\/shifts\/\d+$/.test(call.url) && call.method === 'put') {
      const one = Object.values(days).flat().find((row) => String(row.id) === call.url.split('/')[2]);

      Object.assign(one, call.body, { user_name: EDITORS.find((person) => person.id === call.body.user_id)?.name });

      return answer(config, 200, { message: 'Shift updated successfully', shift: one });
    }
    if (/^\/shifts\/\d+$/.test(call.url) && call.method === 'delete') {
      for (const day of Object.keys(days)) days[day] = days[day].filter((row) => String(row.id) !== call.url.split('/')[2]);

      return answer(config, 200, { message: 'Shift removed' });
    }
    if (/\/check-in$/.test(call.url)) {
      const one = Object.values(days).flat().find((row) => String(row.id) === call.url.split('/')[2]);

      Object.assign(one, { status: 'active', checked_in_at: '2026-12-30T09:00:00.000000Z' });

      return answer(config, 200, { message: 'Checked in successfully', shift: one });
    }
    if (/\/check-out$/.test(call.url)) {
      const one = Object.values(days).flat().find((row) => String(row.id) === call.url.split('/')[2]);

      Object.assign(one, { status: 'completed', checked_out_at: '2026-12-30T17:00:00.000000Z' });

      return answer(config, 200, { message: 'Checked out successfully', shift: one });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("columns.who"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Shifts /></ToastProvider></AuthProvider></MemoryRouter>);

const reads = (asked) => asked.filter((call) => call.url === '/shifts' && call.method === 'get');
const rowOf = (table, name) => within(table).getByText(name).closest('tr');
const saysNow = () => screen.getAllByRole('status').map((one) => one.textContent).join(' ');

afterEach(cleanup);

describe('the helpers of Shifts', () => {
  it('hours are compared as minutes of the day, and touching is not overlapping', () => {
    expect(minutesOf('08:05')).toBe(485);
    expect(minutesOf('8:00')).toBe(480);
    expect(minutesOf('later')).toBeNull();
    expect(overlaps('08:00', '12:00', '12:00', '16:00')).toBe(false);
    expect(overlaps('08:00', '12:00', '11:00', '16:00')).toBe(true);
    expect(hoursOf(aShift({}))).toBe('08:00–16:00');
    expect(dayMoved('2027-01-31', 1)).toBe('2027-02-01');
    expect(dayMoved('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('Shifts, for an administrator', () => {
  it('shows the day in progress with who is on now and who comes next, then every shift with its hours, standing and presence', async () => {
    const { asked } = shiftsServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Shifts');
    expect(screen.getByText(say('lead.staff'))).toBeInTheDocument();
    expect(reads(asked).at(-1).params).toEqual({ event_id: 7, date: TODAY });

    const now = screen.getByRole('region', { name: say('now.label') });

    expect(within(now).getByText(say('now.one', { name: 'Peter Ouma', start: '08:00', end: '16:00' }))).toBeInTheDocument();
    expect(within(now).getByText('G-01 · East')).toBeInTheDocument();
    expect(within(now).getByText(say('presence.online'))).toBeInTheDocument();
    expect(within(now).getByText(say('now.next', { name: 'John Kariuki', start: '23:59' }))).toBeInTheDocument();

    const numbers = screen.getByRole('region', { name: say('counts.label') });

    expect(numbers).toHaveTextContent('2');
    expect(saysNow()).toMatch(/2 shifts/);

    const onNow = rowOf(table, 'Peter Ouma');

    expect(onNow).toHaveTextContent('08:00–16:00');
    expect(onNow).toHaveTextContent('G-01 · East');
    expect(onNow).toHaveTextContent('Opens the hall.');
    expect(onNow).toHaveTextContent(say('standing.active'));
    expect(onNow).toHaveTextContent(say('presence.online'));
    expect(within(onNow).getByRole('button', { name: say('actions.left') })).toBeInTheDocument();
    expect(within(onNow).queryByRole('button', { name: say('actions.change') })).not.toBeInTheDocument();

    const toCome = rowOf(table, 'John Kariuki');

    expect(toCome).toHaveTextContent(say('standing.scheduled'));
    expect(toCome).toHaveTextContent(say('presence.offline'));
    expect(within(toCome).getByRole('button', { name: say('actions.arrived') })).toBeInTheDocument();
    expect(within(toCome).getByRole('button', { name: say('actions.change') })).toBeInTheDocument();
    expect(within(toCome).getByRole('button', { name: say('actions.remove') })).toBeInTheDocument();
    noRawWords();

    // The editors are read when a shift is first made, not before
    expect(asked.filter((call) => call.url === '/users/editors-status')).toHaveLength(0);
  });

  it('another day is read when it is chosen or stepped to, and says nothing of now', async () => {
    const { asked } = shiftsServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(screen.getByRole('button', { name: say('day.next') }));

    await waitFor(() => expect(reads(asked).at(-1).params).toEqual({ event_id: 7, date: TOMORROW }));
    expect(await screen.findByText(say('empty.title'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('now.label') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('day.today') })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(say('day.label')), { target: { value: TODAY } });

    await waitFor(() => expect(reads(asked).at(-1).params).toEqual({ event_id: 7, date: TODAY }));
    // The table of the day before is gone with its empty state; the day's own is read again
    const again = await screen.findByRole('table', { name: say('title') });

    expect(await within(again).findByText('Peter Ouma')).toBeInTheDocument();
    expect(within(rowOf(again, 'Peter Ouma')).getByText(say('presence.online'))).toBeInTheDocument();
  });

  it('a shift is made: what is wrong is said before the server is asked, and a person already on is named by the server', async () => {
    let posts = 0;
    const { asked } = shiftsServer({ shiftsOf: { [TODAY]: [] }, onRequest: (call) => (call.url === '/shifts' && call.method === 'post' && ++posts === 1 ? { status: 422, data: { message: 'The person is already on that day.', errors: { end_time: ['John Kariuki is already on that day from 08:00 to 16:00.'] } } } : null) });
    renderAt();

    await screen.findByText(say('empty.title'));
    // The toolbar's button, the empty state's being the second of the same name
    fireEvent.click(screen.getAllByRole('button', { name: say('newShift') })[0]);
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });

    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needPerson'))).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'post')).toHaveLength(0);

    await waitFor(() => expect(within(dialog).getByLabelText(/^Who/)).not.toBeDisabled());
    fireEvent.change(within(dialog).getByLabelText(/^Who/), { target: { value: '52' } });
    fireEvent.change(within(dialog).getByLabelText(/^To/), { target: { value: '07:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needHours'))).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'post')).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/^To/), { target: { value: '12:00' } });
    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '4' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('John Kariuki is already on that day from 08:00 to 16:00.')).toBeInTheDocument();
    expect(asked.find((call) => call.method === 'post').url).toBe('/shifts');
    expect(asked.find((call) => call.method === 'post').body).toEqual({ event_id: 7, user_id: 52, group_id: 4, shift_date: TODAY, start_time: '08:00', end_time: '12:00', notes: null });

    // The hours corrected: the refusal is put away, and the server is asked again
    fireEvent.change(within(dialog).getByLabelText(/^From/), { target: { value: '16:00' } });
    fireEvent.change(within(dialog).getByLabelText(/^To/), { target: { value: '20:00' } });

    await waitFor(() => expect(within(dialog).queryByText('John Kariuki is already on that day from 08:00 to 16:00.')).not.toBeInTheDocument());
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('form.saved', { name: 'John Kariuki', start: '16:00', end: '20:00' }))).toBeInTheDocument();
    expect(await screen.findByText('16:00–20:00')).toBeInTheDocument();
    noRawWords();
  });

  it('a shift to come is changed, removed after being asked, and a person is marked arrived, and left after being asked', async () => {
    const { asked } = shiftsServer({ shiftsOf: { [TODAY]: [aShift({ id: 302, user_id: 52, user_name: 'John Kariuki', group_id: 4, group_code: 'G-02', group_name: 'West', start_time: '10:00', end_time: '18:00', status: 'scheduled', checked_in_at: null, notes: null, is_currently_active: false, is_online: false })] } });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'John Kariuki')).getByRole('button', { name: say('actions.change') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'John Kariuki' }) });

    expect(within(dialog).getByLabelText(/^From/)).toHaveValue('10:00');
    fireEvent.change(within(dialog).getByLabelText(/^From/), { target: { value: '11:00' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.notes')), { target: { value: 'Late start.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.saveEdit') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('form.savedEdit', { name: 'John Kariuki' }))).toBeInTheDocument();
    expect(asked.find((call) => call.method === 'put').url).toBe('/shifts/302');
    expect(asked.find((call) => call.method === 'put').body).toMatchObject({ user_id: 52, group_id: 4, start_time: '11:00', end_time: '18:00', notes: 'Late start.' });
    expect(await within(table).findByText('11:00–18:00')).toBeInTheDocument();

    fireEvent.click(within(rowOf(table, 'John Kariuki')).getByRole('button', { name: say('actions.arrived') }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/shifts/302/check-in')).toHaveLength(1));
    expect(await screen.findByText(say('arrived.done', { name: 'John Kariuki' }))).toBeInTheDocument();
    await waitFor(() => expect(within(rowOf(table, 'John Kariuki')).getByRole('button', { name: say('actions.left') })).toBeInTheDocument());
    expect(within(rowOf(table, 'John Kariuki')).queryByRole('button', { name: say('actions.remove') })).not.toBeInTheDocument();

    fireEvent.click(within(rowOf(table, 'John Kariuki')).getByRole('button', { name: say('actions.left') }));
    const leaving = await screen.findByRole('dialog', { name: say('left.title', { name: 'John Kariuki' }) });

    fireEvent.click(within(leaving).getByRole('button', { name: say('left.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('leftDone', { name: 'John Kariuki' }))).toBeInTheDocument();
    expect(asked.find((call) => call.url === '/shifts/302/check-out')).toBeTruthy();
    await waitFor(() => expect(within(rowOf(table, 'John Kariuki')).getByText(say('standing.completed'))).toBeInTheDocument());
    expect(within(rowOf(table, 'John Kariuki')).queryByRole('button')).not.toBeInTheDocument();

    // A shift still to come is removed after being asked
    fireEvent.change(screen.getByLabelText(say('day.label')), { target: { value: TOMORROW } });
    await screen.findByText(say('empty.title'));
    fireEvent.click(screen.getAllByRole('button', { name: say('newShift') })[0]);
    const add = await screen.findByRole('dialog', { name: say('form.addTitle') });

    await waitFor(() => expect(within(add).getByLabelText(/^Who/)).not.toBeDisabled());
    fireEvent.change(within(add).getByLabelText(/^Who/), { target: { value: '60' } });
    fireEvent.click(within(add).getByRole('button', { name: say('form.save') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const tomorrow = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(tomorrow, 'Peter Ouma')).getByRole('button', { name: say('actions.remove') }));
    const removing = await screen.findByRole('dialog', { name: say('remove.title', { name: 'Peter Ouma' }) });

    expect(asked.filter((call) => call.method === 'delete')).toHaveLength(0);
    fireEvent.click(within(removing).getByRole('button', { name: say('remove.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('remove.done', { name: 'Peter Ouma' }))).toBeInTheDocument();
    expect(asked.find((call) => call.method === 'delete').url).toBe('/shifts/400');
    expect(await screen.findByText(say('empty.title'))).toBeInTheDocument();
    noRawWords();
  });

  it('when there is no meeting yet it is said with the way to Events; when the day cannot be read, that is said too', async () => {
    shiftsServer({ meetings: [] });
    const view = renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    view.unmount();

    shiftsServer({ shiftsOf: {}, onRequest: (call) => (call.url === '/shifts' && call.method === 'get' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('Shifts, for the coordinator and for a group leader', () => {
  it('the coordinator may mark a person arrived or left, as an administrator does', async () => {
    shiftsServer({ who: COORDINATOR });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(within(rowOf(table, 'John Kariuki')).getByRole('button', { name: say('actions.arrived') })).toBeInTheDocument();
    expect(within(rowOf(table, 'Peter Ouma')).getByRole('button', { name: say('actions.left') })).toBeInTheDocument();
  });

  it('a group leader gives shifts in their own groups, to their own editors, and marks nobody', async () => {
    const { asked } = shiftsServer({ who: LEADER, onRequest: (call) => (call.url === '/shifts' && call.method === 'post' ? { status: 403, data: { error: 'You can only give shifts to the editors of your own groups, in those groups' } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByText(say('lead.leader'))).toBeInTheDocument();
    expect(within(table).queryByText('John Kariuki')).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: say('actions.arrived') })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('newShift') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });

    await waitFor(() => expect(within(dialog).getByLabelText(/^Who/)).not.toBeDisabled());
    expect(await within(dialog).findByRole('option', { name: 'Peter Ouma' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: 'John Kariuki' })).not.toBeInTheDocument();
    expect(await within(dialog).findByRole('option', { name: 'G-01 · East' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: 'G-02 · West' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('option', { name: say('form.groupNone') })).not.toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/^Who/), { target: { value: '60' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needGroup'))).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'post')).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('You can only give shifts to the editors of your own groups, in those groups')).toBeInTheDocument();
    noRawWords();
  });
});
