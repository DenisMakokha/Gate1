import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import camerasWords from '../../messages/cameras';
import { words } from '../../messages';
import Cameras from '../Cameras';
import { cardWord, numberOf } from '../cameras/shared';

const say = words(camerasWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const COORDINATOR = { id: 9, name: 'Coordinator', email: 'coordinator@example.com', roles: ['team-lead'], is_active: true };

const MEETINGS = [
  { id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' },
  { id: 8, name: 'Kisumu 2026', status: 'completed', start_date: '2026-10-05T00:00:00.000000Z' },
];

const GROUPS = [
  { id: 3, group_code: 'G-01', name: 'East', event_id: 7, leader_id: 51, is_active: true, members_count: 2, open_issues: 0 },
  { id: 4, group_code: 'G-02', name: 'West', event_id: 7, leader_id: null, is_active: true, members_count: 0, open_issues: 0 },
  { id: 9, group_code: 'G-03', name: 'North', event_id: 8, leader_id: null, is_active: true, members_count: 0, open_issues: 0 },
];

const aCard = (over) => ({ id: 31, sd_label: 'SD-015', card_status: 'copying', camera_number: 1, current_event_id: 7, last_seen_at: '2026-12-29T08:10:00.000000Z', ...over });

const aCamera = (over) => ({
  id: 11, camera_id: 'CAM-001', camera_number: 1, group_id: 3, event_id: 7, model: 'Sony FX3', serial_number: 'SN-001', status: 'active', notes: 'The mount is loose on the left.',
  group: { id: 3, group_code: 'G-01', name: 'East' },
  cards_of_the_meeting: [aCard({}), aCard({ id: 30, sd_label: 'SD-014', card_status: 'cleared', last_seen_at: '2026-12-29T11:40:00.000000Z' })],
  cards_of_the_meeting_count: 2,
  ...over,
});

const CAMERAS = () => [
  aCamera({}),
  aCamera({ id: 12, camera_id: 'CAM-002', camera_number: 2, model: null, serial_number: null, status: 'maintenance', notes: null, cards_of_the_meeting: [], cards_of_the_meeting_count: 0 }),
  aCamera({ id: 13, camera_id: 'CAM-010', camera_number: 10, model: null, serial_number: null, status: 'inactive', notes: null, group_id: 4, group: { id: 4, group_code: 'G-02', name: 'West' }, cards_of_the_meeting: [], cards_of_the_meeting_count: 0 }),
  // The same code and the same number, in another meeting: free there
  aCamera({ id: 21, camera_id: 'CAM-001', camera_number: 1, event_id: 8, model: null, serial_number: null, notes: null, group_id: 9, group: { id: 9, group_code: 'G-03', name: 'North' }, cards_of_the_meeting: [], cards_of_the_meeting_count: 0 }),
];

/** The server for the page: the meetings, the groups of one, the cameras with their cards and numbers, and every change, each overridable. */
function camerasServer({ who = ADMIN, meetings = MEETINGS, active = MEETINGS[0], cameras = CAMERAS(), onRequest } = {}) {
  const asked = [];
  let rows = cameras;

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
    if (call.url === '/groups' && call.method === 'get') {
      const ofMeeting = GROUPS.filter((one) => String(one.event_id) === String(call.params.event_id));

      return answer(config, 200, { data: ofMeeting, current_page: 1, last_page: 1, total: ofMeeting.length, per_page: 100 });
    }

    if (call.url === '/cameras/stats') {
      const mine = rows.filter((one) => String(one.event_id) === String(call.params.event_id));
      const withCards = mine.filter((one) => one.cards_of_the_meeting.length > 0).length;

      return answer(config, 200, { total: mine.length, active: mine.filter((one) => one.status === 'active').length, inactive: mine.filter((one) => one.status === 'inactive').length, maintenance: mine.filter((one) => one.status === 'maintenance').length, with_cards: withCards, without_cards: mine.length - withCards });
    }
    if (call.url === '/cameras' && call.method === 'get') {
      const word = String(call.params.search ?? '').toLowerCase();
      const found = rows.filter((one) => String(one.event_id) === String(call.params.event_id))
        .filter((one) => (call.params.status ? one.status === call.params.status : true))
        .filter((one) => (call.params.group_id ? String(one.group_id) === String(call.params.group_id) : true))
        .filter((one) => (word ? [one.camera_id, one.model, one.serial_number].some((part) => String(part ?? '').toLowerCase().includes(word)) : true));

      return answer(config, 200, { data: found, current_page: 1, last_page: 1, total: found.length, per_page: 100 });
    }
    if (call.url === '/cameras' && call.method === 'post') {
      const group = GROUPS.find((one) => one.id === call.body.group_id);
      const made = { ...call.body, id: 40, camera_number: numberOf(call.body.camera_id), event_id: group.event_id, group, cards_of_the_meeting: [], cards_of_the_meeting_count: 0 };

      rows = [...rows, made];

      return answer(config, 201, { message: 'Camera created successfully', camera: made });
    }
    if (call.url.startsWith('/cameras/') && call.method === 'put') {
      const one = rows.find((row) => String(row.id) === call.url.split('/')[2]);

      Object.assign(one, call.body);

      return answer(config, 200, { message: 'Camera updated successfully', camera: one });
    }
    if (call.url.startsWith('/cameras/') && call.method === 'delete') {
      rows = rows.filter((row) => String(row.id) !== call.url.split('/')[2]);

      return answer(config, 200, { message: 'Camera deleted successfully' });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("counts.total"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Cameras /></ToastProvider></AuthProvider></MemoryRouter>);

const lists = (asked) => asked.filter((call) => call.url === '/cameras' && call.method === 'get');
const rowOf = (table, code) => within(table).getByText(code).closest('tr');

afterEach(cleanup);

describe('the helpers of Cameras', () => {
  it('a camera’s number is read from its code as the server reads it, and a card’s standing is said in words', () => {
    expect(numberOf('CAM-003')).toBe(3);
    expect(numberOf('A7-12')).toBe(7);
    expect(numberOf('CAM')).toBeNull();
    expect(numberOf(undefined)).toBeNull();
    expect(cardWord('clear_ready')).toBe('Ready for the camera');
    expect(cardWord('something_new')).toBe('something_new');
  });
});

describe('Cameras, for an administrator', () => {
  it('lists the cameras of the meeting in progress, each with its number, its group, its standing and the cards seen in it; the filters go to the server, the empty ones unsent', async () => {
    const { asked } = camerasServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Cameras');
    expect(screen.getByText(say('lead.admin'))).toBeInTheDocument();

    const numbers = screen.getByRole('region', { name: say('counts.label') });

    expect(numbers).toHaveTextContent('3');
    expect(numbers).toHaveTextContent('1');

    const rows = within(table).getAllByRole('row');

    expect(rows).toHaveLength(4);
    const first = rowOf(table, 'CAM-001');

    expect(first).toHaveTextContent('Number 1');
    expect(first).toHaveTextContent('Sony FX3');
    expect(first).toHaveTextContent('SN-001');
    expect(first).toHaveTextContent('East');
    expect(first).toHaveTextContent('G-01');
    expect(first).toHaveTextContent('In use');
    expect(first).toHaveTextContent('2 cards');
    expect(first).toHaveTextContent('SD-015');
    expect(first).toHaveTextContent('Copying');
    expect(first).toHaveTextContent('SD-014');
    expect(first).toHaveTextContent('Cleared');
    expect(first).toHaveTextContent('The mount is loose on the left.');
    expect(rowOf(table, 'CAM-002')).toHaveTextContent('Under care');
    expect(rowOf(table, 'CAM-002')).toHaveTextContent('No card seen yet');
    expect(rowOf(table, 'CAM-010')).toHaveTextContent('Set aside');
    expect(screen.getByRole('status')).toHaveTextContent('3 cameras');
    noRawWords();

    expect(lists(asked).at(-1).params).toEqual({ event_id: 7, per_page: 100 });
    expect(asked.filter((call) => call.url === '/cameras/stats')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText(say('filters.standing.label')), { target: { value: 'maintenance' } });

    await waitFor(() => expect(lists(asked).at(-1).params).toEqual({ event_id: 7, status: 'maintenance', per_page: 100 }));
    expect(await within(table).findAllByRole('row')).toHaveLength(2);

    fireEvent.change(screen.getByLabelText(say('filters.group.label')), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(say('filters.search.label')), { target: { value: ' sony ' } });

    await waitFor(() => expect(lists(asked).at(-1).params).toEqual({ event_id: 7, status: 'maintenance', group_id: '3', search: 'sony', per_page: 100 }));
    expect(await screen.findByText(say('none.title'))).toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/cameras/stats')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: say('filters.clear') }));

    await waitFor(() => expect(lists(asked).at(-1).params).toEqual({ event_id: 7, per_page: 100 }));
    expect(screen.queryByRole('button', { name: say('filters.clear') })).not.toBeInTheDocument();

    // Another meeting: its cameras, the same code free there; its numbers read once more
    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: '8' } });

    await waitFor(() => expect(lists(asked).at(-1).params).toEqual({ event_id: 8, per_page: 100 }));
    const other = await screen.findByRole('table', { name: say('title') });

    expect(within(other).getAllByRole('row')).toHaveLength(2);
    expect(rowOf(other, 'CAM-001')).toHaveTextContent('North');
    expect(within(other).queryByText('CAM-002')).not.toBeInTheDocument();
    expect(await screen.findByText('1 camera')).toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/cameras/stats')).toHaveLength(2);
    noRawWords();
  });

  it('a camera is added: what is wrong is said before the server is asked, and what the server refuses is said at the field', async () => {
    let posts = 0;
    const { asked } = camerasServer({ onRequest: (call) => (call.url === '/cameras' && call.method === 'post' && ++posts === 1 ? { status: 422, data: { message: 'The camera is already in this meeting.', errors: { camera_id: ['Another camera of this meeting has this code.'] } } } : null) });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(screen.getByRole('button', { name: say('newCamera') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });
    // The two needed fields are marked with an asterisk in their labels, so they are found by how their names begin

    expect(await within(dialog).findByText(say('form.forMeeting', { name: 'Nairobi 2026' }))).toBeInTheDocument();

    // A code needs a number, and a group is needed: neither reaches the server
    fireEvent.change(within(dialog).getByLabelText(/^Code/), { target: { value: 'CAM' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needNumber'))).toBeInTheDocument();
    expect(within(dialog).getByText(say('form.needGroup'))).toBeInTheDocument();
    expect(lists(asked).length).toBeGreaterThan(0);
    expect(asked.filter((call) => call.method === 'post')).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(/^Code/), { target: { value: 'CAM-003' } });

    // The number is read from the code and said
    expect(within(dialog).getByText(say('number', { n: 3 }))).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.model')), { target: { value: ' Sony FX6 ' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.standing')), { target: { value: 'inactive' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('Another camera of this meeting has this code.')).toBeInTheDocument();
    expect(asked.find((call) => call.method === 'post').body).toEqual({ camera_id: 'CAM-003', group_id: 3, model: 'Sony FX6', serial_number: null, status: 'inactive', notes: null });

    // The code changed: what was wrong with it is no longer said, and the number is read again
    fireEvent.change(within(dialog).getByLabelText(/^Code/), { target: { value: 'CAM-004' } });

    await waitFor(() => expect(within(dialog).queryByText('Another camera of this meeting has this code.')).not.toBeInTheDocument());
    expect(within(dialog).getByText(say('number', { n: 4 }))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('form.saved', { code: 'CAM-004' }))).toBeInTheDocument();
    expect(await within(table).findByText('CAM-004')).toBeInTheDocument();
    expect(rowOf(table, 'CAM-004')).toHaveTextContent('Number 4');
    expect(rowOf(table, 'CAM-004')).toHaveTextContent('Set aside');
    noRawWords();
  });

  it('a camera is changed with what was filled in, and removed after being asked', async () => {
    const { asked } = camerasServer();
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    fireEvent.click(within(rowOf(table, 'CAM-002')).getByRole('button', { name: say('actions.change') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.editTitle', { code: 'CAM-002' }) });

    expect(within(dialog).getByLabelText(/^Code/)).toHaveValue('CAM-002');
    expect(within(dialog).getByLabelText(/^Group/)).toHaveValue('3');
    expect(within(dialog).getByLabelText(say('form.standing'))).toHaveValue('maintenance');

    fireEvent.change(within(dialog).getByLabelText(say('form.model')), { target: { value: 'Sony FX6' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.notes')), { target: { value: 'Back from the repair.' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.standing')), { target: { value: 'active' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.saveEdit') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('form.savedEdit', { code: 'CAM-002' }))).toBeInTheDocument();

    const put = asked.find((call) => call.method === 'put');

    expect(put.url).toBe('/cameras/12');
    expect(put.body).toEqual({ camera_id: 'CAM-002', group_id: 3, model: 'Sony FX6', serial_number: null, status: 'active', notes: 'Back from the repair.' });
    expect(await within(table).findByText('Back from the repair.')).toBeInTheDocument();
    expect(rowOf(table, 'CAM-002')).toHaveTextContent('In use');

    fireEvent.click(within(rowOf(table, 'CAM-010')).getByRole('button', { name: say('actions.remove') }));
    const asking = await screen.findByRole('dialog', { name: say('remove.title', { code: 'CAM-010' }) });

    expect(within(asking).getByText(say('remove.text'))).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'delete')).toHaveLength(0);

    fireEvent.click(within(asking).getByRole('button', { name: say('remove.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText(say('remove.done', { code: 'CAM-010' }))).toBeInTheDocument();
    expect(asked.find((call) => call.method === 'delete').url).toBe('/cameras/13');
    await waitFor(() => expect(within(table).queryByText('CAM-010')).not.toBeInTheDocument());
    noRawWords();
  });

  it('when there is no meeting yet, it is said with the way to Events; when the cameras cannot be read, that is said too', async () => {
    camerasServer({ meetings: [], active: null });
    const view = renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    view.unmount();

    camerasServer({ onRequest: (call) => (call.url === '/cameras' && call.method === 'get' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('Cameras, for the coordinator', () => {
  it('every camera is shown, and nothing is offered to change: an administrator does that', async () => {
    const { asked } = camerasServer({ who: COORDINATOR });
    renderAt();

    const table = await screen.findByRole('table', { name: say('title') });

    expect(screen.getByText(say('lead.reader'))).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('newCamera') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('actions.change') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('actions.remove') })).not.toBeInTheDocument();
    expect(asked.filter((call) => call.method !== 'get')).toHaveLength(0);
    noRawWords();
  });
});
