import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../../services/api';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import events from '../../messages/events';
import { words } from '../../messages';
import Events from '../Events';

const say = words(events);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const COORDINATOR = { id: 9, name: 'Coordinator', email: 'coordinator@example.com', roles: ['team-lead'], is_active: true };

const aMeeting = (over) => ({
  id: 7, name: 'Nairobi 2026', code: 'EVT-2026-K4Q2ZM', description: '', location: 'The hall', start_date: '2026-12-01T00:00:00.000000Z', end_date: '2026-12-04T00:00:00.000000Z',
  status: 'active', closeout_state: 'in_progress', closed_at: null, archived_at: null, media_count: 412, groups_count: 6, healing_cases_count: 0, creator: { id: 1, name: 'Denis' }, ...over,
});

const MEETINGS = [
  aMeeting({}),
  aMeeting({ id: 8, name: 'Nairobi 2027', code: 'EVT-2027-A1B2C3', location: null, start_date: '2027-02-03T00:00:00.000000Z', end_date: '2027-02-06T00:00:00.000000Z', status: 'draft', closeout_state: 'not_started', media_count: 0, groups_count: 0 }),
  aMeeting({ id: 6, name: 'Kisumu 2026', code: 'EVT-2026-Z9Y8X7', status: 'completed', closeout_state: 'closed', closed_at: '2026-11-30T12:00:00.000000Z', start_date: '2026-11-17T00:00:00.000000Z', end_date: null, media_count: 1180, groups_count: 4 }),
  aMeeting({ id: 5, name: 'Mombasa 2025', code: 'EVT-2025-M5N6P7', status: 'archived', closeout_state: 'closed', closed_at: '2025-09-02T18:00:00.000000Z', archived_at: '2025-10-15T09:00:00.000000Z', media_count: 2210, groups_count: 5 }),
];

/** The server for the page: the meetings, the one in progress, and every change, each overridable. */
function eventsServer({ who = COORDINATOR, meetings = [...MEETINGS], activeId = 7, onRequest } = {}) {
  const asked = [];
  let rows = meetings;
  let active = activeId;

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params ?? {} };

    asked.push(call);

    const taken = onRequest?.(call, { rows: () => rows });

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: who });
    if (call.url === '/events/active') return answer(config, 200, { event: rows.find((one) => one.id === active) ?? null });
    if (call.url === '/events' && call.method === 'get') {
      const standing = call.params.status ?? '';
      const found = rows.filter((one) => standing === '' || one.status === standing);

      return answer(config, 200, { data: found, current_page: 1, last_page: 1, total: found.length, per_page: 20 });
    }
    if (call.url === '/events' && call.method === 'post') {
      const made = aMeeting({ id: 30, name: call.body.name, code: 'EVT-2027-NEWONE', location: call.body.location, start_date: `${call.body.start_date}T00:00:00.000000Z`, end_date: call.body.end_date ? `${call.body.end_date}T00:00:00.000000Z` : null, status: 'draft', closeout_state: 'not_started' });

      rows = [...rows, made];

      return answer(config, 201, { status: 'created', event: made });
    }
    if (call.method === 'put' && /^\/events\/\d+$/.test(call.url)) {
      rows = rows.map((one) => (String(one.id) === call.url.split('/')[2] ? { ...one, name: call.body.name, location: call.body.location, description: call.body.description } : one));

      return answer(config, 200, { status: 'updated', event: rows.find((one) => String(one.id) === call.url.split('/')[2]) });
    }
    if (/^\/events\/\d+\/activate$/.test(call.url)) {
      const id = Number(call.url.split('/')[2]);
      const other = rows.find((one) => one.status === 'active' && one.id !== id);

      if (other && !call.body?.force) {
        refuse(config, 409, { error: 'Another event is already active', code: 'ACTIVE_EVENT_EXISTS', active_event: { id: other.id, name: other.name, code: other.code, start_date: other.start_date, end_date: other.end_date, status: other.status, closeout_state: other.closeout_state, closed_at: other.closed_at } });

        return undefined;
      }

      rows = rows.map((one) => (one.id === other?.id ? { ...one, status: 'completed' } : (one.id === id ? { ...one, status: 'active' } : one)));
      active = id;

      return answer(config, 200, { status: 'activated', event: rows.find((one) => one.id === id) });
    }
    if (/^\/events\/\d+\/complete$/.test(call.url)) {
      const id = Number(call.url.split('/')[2]);

      rows = rows.map((one) => (one.id === id ? { ...one, status: 'completed' } : one));
      active = null;

      return answer(config, 200, { status: 'completed' });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("start.doneSwitch"): a path left in the page is a word missing. An address ("example.com") is not a path. */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Events /></ToastProvider></AuthProvider></MemoryRouter>);

const rowOf = (table, name) => within(table).getByText(name).closest('tr');
const tableNow = () => screen.getByRole('table', { name: 'Events' });
/** What a meeting's row says, once the list has been read again */
const rowSays = (name, text) => expect(rowOf(tableNow(), name)).toHaveTextContent(text);

afterEach(cleanup);

describe('Events, for the coordinator and an administrator', () => {
  it('lists the meetings with the one in progress first, as its own headline, and each with its standing and its close-out in words; the standing filter goes to the server', async () => {
    const { asked } = eventsServer();
    renderAt();

    const table = await screen.findByRole('table', { name: 'Events' });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Events');
    expect(screen.getByRole('heading', { name: say('now.heading') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Nairobi 2026 · EVT-2026-K4Q2ZM' })).toBeInTheDocument();
    expect(screen.getByText('1 Dec 2026 – 4 Dec 2026 · The hall')).toBeInTheDocument();
    const headline = screen.getByRole('heading', { name: say('now.heading') }).closest('section');

    expect(within(headline).getByText(/^Close-out: under way/)).toHaveTextContent('Made by Denis');
    // In the list the close-out stands under the meeting's standing
    expect(rowOf(table, 'Nairobi 2026')).toHaveTextContent(say('closeout.short', { state: say('closeout.in_progress') }));
    expect(screen.getByRole('button', { name: say('now.toCloseout') })).toBeInTheDocument();

    const rows = within(table).getAllByRole('row');

    expect(rows).toHaveLength(5);
    expect(rowOf(table, 'Nairobi 2027')).toHaveTextContent('3 Feb 2027 – 6 Feb 2027');
    expect(rowOf(table, 'Kisumu 2026')).toHaveTextContent(say('closeout.closed', { day: '30 Nov 2026' }));
    expect(rowOf(table, 'Mombasa 2025')).toHaveTextContent(say('standing.archived'));
    expect(screen.getByRole('status')).toHaveTextContent('4 meetings');

    // What each standing may do
    expect(within(rowOf(table, 'Nairobi 2027')).getByRole('button', { name: say('actions.start') })).toBeInTheDocument();
    expect(within(rowOf(table, 'Nairobi 2027')).queryByRole('button', { name: say('actions.complete') })).not.toBeInTheDocument();
    expect(within(rowOf(table, 'Nairobi 2026')).getByRole('button', { name: say('actions.complete') })).toBeInTheDocument();
    expect(within(rowOf(table, 'Nairobi 2026')).queryByRole('button', { name: say('actions.start') })).not.toBeInTheDocument();

    // An archived meeting is a record: it is neither started nor changed, only read
    expect(within(rowOf(table, 'Mombasa 2025')).queryByRole('button', { name: say('actions.start') })).not.toBeInTheDocument();
    expect(within(rowOf(table, 'Mombasa 2025')).queryByRole('button', { name: say('actions.change') })).not.toBeInTheDocument();
    expect(within(rowOf(table, 'Mombasa 2025')).getByRole('button', { name: say('actions.details') })).toBeInTheDocument();

    // Nothing promises a deletion from the editors' computers: that rule is the Data protection policy's
    expect(document.body.textContent).not.toMatch(/delete/i);
    noRawWords();

    fireEvent.change(screen.getByLabelText(say('standing.label')), { target: { value: 'draft' } });

    await waitFor(() => expect(asked.filter((call) => call.url === '/events' && call.method === 'get').at(-1).params).toEqual({ status: 'draft', page: 1 }));
  });

  it('a meeting is made in a dialog that says what is wrong before the server is asked and what the server refuses at the field; the list is read again', async () => {
    let tries = 0;
    const { asked } = eventsServer({ onRequest: (call) => (call.url === '/events' && call.method === 'post' && ++tries === 1 ? { status: 422, data: { message: 'The name has already been taken.', errors: { name: ['The name has already been taken.'] } } } : null) });
    renderAt();
    await screen.findByRole('table', { name: 'Events' });

    fireEvent.click(screen.getByRole('button', { name: say('newMeeting') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });

    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needName'))).toBeInTheDocument();
    noRawWords();
    expect(within(dialog).getByText(say('form.needFirst'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/events' && call.method === 'post')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(say('form.firstDay')), { target: { value: '2027-02-03' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.lastDay')), { target: { value: '2027-02-01' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.lastBeforeFirst'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/events' && call.method === 'post')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(say('form.name')), { target: { value: 'Kisumu 2027' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.lastDay')), { target: { value: '2027-02-06' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.where')), { target: { value: 'Kisumu' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('The name has already been taken.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    // Days, not hours, and no standing and no deletion rule: what the server keeps and nothing more
    expect(asked.filter((call) => call.url === '/events' && call.method === 'post').at(-1).body).toEqual({ name: 'Kisumu 2027', description: '', location: 'Kisumu', start_date: '2027-02-03', end_date: '2027-02-06' });
    expect(await screen.findByText(say('form.saved', { name: 'Kisumu 2027' }))).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(within(tableNow()).getByText('Kisumu 2027')).toBeInTheDocument());
    rowSays('Kisumu 2027', say('standing.draft'));
  });

  it('changing a meeting sends its name, days, where and about, and the change is shown', async () => {
    const { asked } = eventsServer();
    renderAt();
    const table = await screen.findByRole('table', { name: 'Events' });

    fireEvent.click(within(rowOf(table, 'Nairobi 2027')).getByRole('button', { name: say('actions.change') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'Nairobi 2027' }) });

    expect(within(dialog).getByLabelText(say('form.firstDay'))).toHaveValue('2027-02-03');

    fireEvent.change(within(dialog).getByLabelText(say('form.where')), { target: { value: 'The tent' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.saveEdit') }));

    await waitFor(() => expect(asked.filter((call) => call.method === 'put' && call.url === '/events/8').at(-1)?.body).toEqual({ name: 'Nairobi 2027', description: '', location: 'The tent', start_date: '2027-02-03', end_date: '2027-02-06' }));
    expect(await screen.findByText(say('form.savedEdit', { name: 'Nairobi 2027' }))).toBeInTheDocument();
    await waitFor(() => expect(within(tableNow()).getByText('The tent')).toBeInTheDocument());
  });

  it('starting a meeting while another is in progress: the first ask is refused, the dialog says the other and how its close-out stands, and the switch is a second decision; the shell reads the meeting in progress again', async () => {
    const { asked } = eventsServer();
    renderAt();
    const table = await screen.findByRole('table', { name: 'Events' });
    const readsBefore = asked.filter((call) => call.url === '/events/active').length;

    fireEvent.click(within(rowOf(table, 'Nairobi 2027')).getByRole('button', { name: say('actions.start') }));
    const dialog = await screen.findByRole('dialog', { name: say('start.title', { name: 'Nairobi 2027' }) });

    expect(within(dialog).getByText(say('start.text'))).toBeInTheDocument();
    expect(within(dialog).queryByText(/Another meeting/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: say('start.confirm') }));

    await waitFor(() => expect(asked.filter((call) => /\/activate$/.test(call.url)).at(-1)?.body).toEqual({ force: false }));
    expect(await within(dialog).findByText(say('start.otherText', { other: 'Nairobi 2026', state: say('closeout.in_progress') }))).toBeInTheDocument();
    expect(within(dialog).getByText(say('start.switchText', { name: 'Nairobi 2027', other: 'Nairobi 2026' }))).toBeInTheDocument();
    noRawWords();

    fireEvent.click(within(dialog).getByRole('button', { name: say('start.switchConfirm', { other: 'Nairobi 2026' }) }));

    await waitFor(() => expect(asked.filter((call) => /\/activate$/.test(call.url)).at(-1)?.body).toEqual({ force: true }));
    expect(await screen.findByText(say('start.doneSwitch', { name: 'Nairobi 2027', other: 'Nairobi 2026' }))).toBeInTheDocument();
    await waitFor(() => rowSays('Nairobi 2027', say('standing.active')));
    await waitFor(() => rowSays('Nairobi 2026', say('standing.completed')));
    await waitFor(() => expect(asked.filter((call) => call.url === '/events/active').length).toBeGreaterThan(readsBefore));
  });

  it('the server’s refusal to start an archived meeting again is said in the dialog, which stays', async () => {
    eventsServer({ onRequest: (call) => (/\/activate$/.test(call.url) ? { status: 409, data: { error: 'An archived meeting is a record and cannot be started again', code: 'MEETING_ARCHIVED' } } : null) });
    renderAt();
    const table = await screen.findByRole('table', { name: 'Events' });

    fireEvent.click(within(rowOf(table, 'Nairobi 2027')).getByRole('button', { name: say('actions.start') }));
    const dialog = await screen.findByRole('dialog', { name: say('start.title', { name: 'Nairobi 2027' }) });

    fireEvent.click(within(dialog).getByRole('button', { name: say('start.confirm') }));

    expect(await within(dialog).findByText(say('start.archived'))).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: say('start.confirm') })).toBeInTheDocument();
  });

  it('marking a meeting completed asks first, says when its close-out is not finished, and the shell reads the meeting in progress again', async () => {
    const { asked } = eventsServer();
    renderAt();
    await screen.findByRole('table', { name: 'Events' });
    const readsBefore = asked.filter((call) => call.url === '/events/active').length;

    fireEvent.click(screen.getAllByRole('button', { name: say('actions.complete') })[0]);
    const dialog = await screen.findByRole('dialog', { name: say('complete.title', { name: 'Nairobi 2026' }) });

    expect(within(dialog).getByText(say('complete.unfinished', { state: say('closeout.in_progress') }))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('complete.confirm') }));

    await waitFor(() => expect(asked.some((call) => call.url === '/events/7/complete')).toBe(true));
    expect(await screen.findByText(say('complete.done', { name: 'Nairobi 2026' }))).toBeInTheDocument();
    expect(await screen.findByText(say('now.none'))).toBeInTheDocument();
    await waitFor(() => rowSays('Nairobi 2026', say('standing.completed')));
    await waitFor(() => expect(asked.filter((call) => call.url === '/events/active').length).toBeGreaterThan(readsBefore));
  });

  it('a meeting whose close-out is done is marked completed without a warning, and its details are read in one place', async () => {
    const { asked } = eventsServer({ meetings: [aMeeting({ closeout_state: 'closed', closed_at: '2026-12-04T12:00:00.000000Z' }), MEETINGS[1]], activeId: 7 });
    renderAt();
    await screen.findByRole('table', { name: 'Events' });

    fireEvent.click(screen.getAllByRole('button', { name: say('actions.complete') })[0]);
    const dialog = await screen.findByRole('dialog', { name: say('complete.title', { name: 'Nairobi 2026' }) });

    expect(within(dialog).queryByText(/not finished/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('cancel') }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(asked.some((call) => /\/complete$/.test(call.url))).toBe(false);

    fireEvent.click(within(rowOf(tableNow(), 'Nairobi 2026')).getByRole('button', { name: say('actions.details') }));
    const about = await screen.findByRole('dialog', { name: say('details.aboutTitle', { name: 'Nairobi 2026' }) });

    expect(within(about).getByText('EVT-2026-K4Q2ZM')).toBeInTheDocument();
    expect(within(about).getByText(say('closeout.closed', { day: '4 Dec 2026' }))).toBeInTheDocument();
    expect(within(about).getByText('412')).toBeInTheDocument();
    noRawWords();
  });
});
