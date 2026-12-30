import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, calendarDay } from '../../ui';
import { api } from '../../services/api';
import activityWords from '../../messages/activity';
import { words } from '../../messages';
import { dayMoved, todayAsDay } from '../shifts/shared';
import Activity from '../ActivityFeed';

const say = words(activityWords);
const TODAY = todayAsDay();
const YESTERDAY = dayMoved(TODAY, -1);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const MEETINGS = [{ id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' }];

const at = (hour) => `2026-12-30T${String(hour).padStart(2, '0')}:00:00.000000Z`;

/** Sixty entries of the day, the newest first, as the server pages them: fifty, then ten */
const DAY = Array.from({ length: 60 }, (_, i) => {
  const n = 60 - i;

  return { id: `${i % 2 ? 'a' : 'c'}${n}`, at: at(23 - Math.floor(i / 3)), cursor: `${n * 60}|${i % 2 ? 'a' : 'c'}${n}`, kind: ['meeting', 'cards', 'issues', 'shifts'][i % 4], action: 'x', who: i === 59 ? null : { id: 3, name: 'Jane Doe' }, about: null, sentence: i === 59 ? 'started the meeting' : `did the ${n}th thing` };
});

const COUNTS = { cards: 15, issues: 15, shifts: 15, meeting: 15, all: 60 };
const OTHER_DAY = { cards: 1, issues: 0, shifts: 0, meeting: 0, all: 1 };
const dayLabel = (day) => calendarDay(`${day}T12:00:00`);

/** The server for the page, with the day's pages as the server cuts them */
function activityServer({ who = ADMIN, meetings = MEETINGS, onRequest } = {}) {
  const asked = [];

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params ?? {} };

    asked.push(call);

    const taken = onRequest?.(call);

    if (taken) {
      if (taken.status >= 400) { const error = new Error(taken.data?.message ?? 'failed'); error.status = taken.status; throw error; }

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: who });
    if (call.url === '/events/active') return answer(config, 200, { event: meetings[0] ?? null });
    if (call.url === '/events') return answer(config, 200, { data: meetings, current_page: 1, last_page: 1, total: meetings.length, per_page: 50 });
    if (call.url === '/activity-feed') {
      const rows = call.params.day === TODAY ? DAY : DAY.slice(0, 1);
      const start = call.params.before ? rows.findIndex((one) => one.cursor === call.params.before) + 1 : 0;
      const page = rows.slice(start, start + (call.params.limit ?? 50));

      return answer(config, 200, { day: call.params.day, counts: call.params.day === TODAY ? COUNTS : OTHER_DAY, activities: page, more: start + page.length < rows.length, event_id: 7, generated_at: '2026-12-30T12:00:00.000000Z' });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Activity /></ToastProvider></AuthProvider></MemoryRouter>);

const to = (asked, url) => asked.filter((call) => call.url === url);

afterEach(cleanup);

describe('Activity', () => {
  it('opens on today for the meeting in progress, the newest first, with the counts per kind in the choice of what to show', async () => {
    const { asked } = activityServer();
    renderAt();

    const list = await screen.findByRole('table', { name: say('heading') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Activity');
    expect(to(asked, '/activity-feed')).toHaveLength(1);
    expect(to(asked, '/activity-feed')[0].params).toMatchObject({ event_id: 7, day: TODAY, limit: 50 });
    expect(within(list).getAllByRole('row')).toHaveLength(51);
    expect(within(list).getByText('did the 60th thing').closest('tr')).toHaveTextContent('Jane Doe');
    expect(within(list).getByText('did the 60th thing').closest('tr')).toHaveTextContent(say('kinds.meeting'));
    expect(screen.getByText(say('live'))).toBeInTheDocument();
    expect(screen.getByText(say('count', { n: 60, day: dayLabel(TODAY) }))).toBeInTheDocument();
    expect(within(screen.getByRole('combobox', { name: say('kind.label') })).getByRole('option', { name: 'Cards and copies (15)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('more') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('day.today') })).not.toBeInTheDocument();
    noRawWords();
  });

  it('showing more asks for what comes after the last entry shown, and reading again returns to the newest fifty', async () => {
    const { asked } = activityServer();
    renderAt();

    const list = await screen.findByRole('table', { name: say('heading') });

    fireEvent.click(screen.getByRole('button', { name: say('more') }));

    await waitFor(() => expect(within(list).getAllByRole('row')).toHaveLength(61));
    expect(to(asked, '/activity-feed')[1].params).toMatchObject({ before: DAY[49].cursor, limit: 50 });
    expect(within(list).getByText('started the meeting').closest('tr')).toHaveTextContent(say('server'));
    expect(screen.queryByRole('button', { name: say('more') })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('refresh') }));

    await waitFor(() => expect(within(list).getAllByRole('row')).toHaveLength(51));
    expect(to(asked, '/activity-feed')[2].params.before).toBeNull();
    expect(to(asked, '/events')).toHaveLength(2);
  });

  it('a kind on its own and another day are each read as asked, and another day is not read again by itself', async () => {
    const { asked } = activityServer();
    renderAt();

    await screen.findByRole('table', { name: say('heading') });

    fireEvent.change(screen.getByRole('combobox', { name: say('kind.label') }), { target: { value: 'issues' } });

    await waitFor(() => expect(to(asked, '/activity-feed')[1]?.params).toMatchObject({ kind: 'issues', day: TODAY }));

    fireEvent.click(screen.getByRole('button', { name: say('day.previous') }));

    await waitFor(() => expect(to(asked, '/activity-feed')[2]?.params).toMatchObject({ day: YESTERDAY, kind: 'issues' }));
    expect(await screen.findByText(say('countOne', { n: 1, day: dayLabel(YESTERDAY) }))).toBeInTheDocument();
    expect(screen.queryByText(say('live'))).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('day.today') })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('day.today') }));

    await waitFor(() => expect(to(asked, '/activity-feed')[3]?.params.day).toBe(TODAY));
  });

  it('when the day cannot be read it is said, and when there is no meeting the way to Events is given', async () => {
    activityServer({ onRequest: (call) => (call.url === '/activity-feed' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    cleanup();
    activityServer({ meetings: [] });
    renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });
});
