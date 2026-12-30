import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import analyticsWords from '../../messages/analytics';
import { words } from '../../messages';
import Analytics from '../AnalyticsDashboard';

const say = words(analyticsWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };

const MEETINGS = [{ id: 7, name: 'Nairobi 2026', code: 'EVT-2026-000001', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' }];

const COMPARATIVE = {
  editors: [
    { id: 3, name: 'Jane Doe', files_today: 200, files_yesterday: 150, files_this_week: 900 },
    { id: 4, name: 'Mary Njeri', files_today: 180, files_yesterday: 210, files_this_week: 1000 },
  ],
  groups: [
    { id: 1, group_code: 'G-01', name: 'East', member_count: 12, files_today: 200, files_yesterday: 150, files_this_week: 900, on_disks: 850, backup_percentage: 94.4 },
    { id: 2, group_code: 'G-02', name: 'West', member_count: 10, files_today: 180, files_yesterday: 210, files_this_week: 1000, on_disks: 800, backup_percentage: 80 },
  ],
  by_day: [
    { date: '2026-12-24', files: 100, backups: 90 },
    { date: '2026-12-25', files: 150, backups: 140 },
    { date: '2026-12-26', files: 120, backups: 100 },
    { date: '2026-12-27', files: 300, backups: 280 },
    { date: '2026-12-28', files: 360, backups: 300 },
    { date: '2026-12-29', files: 360, backups: 340 },
    { date: '2026-12-30', files: 380, backups: 300 },
  ],
  generated_at: '2026-12-30T12:00:00.000000Z',
};

const INCIDENTS = {
  summary: { deletions: 1, early_removals: 1, filename_issues: 1, total: 3 },
  deletions: [{ id: 11, user: 'Peter Ouma', file: 'C0001.MP4', created_at: '2026-12-30T08:00:00.000000Z' }],
  early_removals: [{ id: 5, user: 'John Kariuki', card: 'SD-014', camera: 14, files_pending: 15, created_at: '2026-12-30T07:00:00.000000Z' }],
  filename_issues: [{ id: 2, issue_id: 'ISS-0014', user: 'Rose Auma', file: 'C0002.MP4', description: 'Wrong name', status: 'resolved', created_at: '2026-12-30T06:00:00.000000Z' }],
  period_days: 7,
  generated_at: '2026-12-30T12:00:00.000000Z',
};

const PREDICTIVE = {
  pending_work: { copies: 30, backups: 8, verification: 2, total: 40 },
  processing_rate: { files_per_hour: 2, files_last_4h: 8 },
  eta: { copies_minutes: 900, copies_formatted: '15h', backups_minutes: 240, backups_formatted: '4h' },
  resources: { online_editors: 0, recommended_editors: 10, workload_per_editor: null, status: 'understaffed' },
  editor_workload: [
    { id: 3, name: 'Jane Doe', is_online: false, pending_files: 30, status: 'offline' },
    { id: 4, name: 'Mary Njeri', is_online: true, pending_files: 0, status: 'available' },
  ],
  generated_at: '2026-12-30T12:00:00.000000Z',
};

/** The server for the page: the meetings and the three answers, each overridable */
function analyticsServer({ who = ADMIN, meetings = MEETINGS, predictive = PREDICTIVE, onRequest } = {}) {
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
    if (call.url === '/dashboard/comparative') return answer(config, 200, COMPARATIVE);
    if (call.url === '/dashboard/incidents') return answer(config, 200, INCIDENTS);
    if (call.url === '/dashboard/predictive') return answer(config, 200, predictive);

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Analytics /></ToastProvider></AuthProvider></MemoryRouter>);

const to = (asked, url) => asked.filter((call) => call.url === url);

afterEach(cleanup);

describe('Analytics', () => {
  it('opens on the last seven days for the meeting in progress, and each part is read when it is shown', async () => {
    const { asked } = analyticsServer();
    renderAt();

    expect(await screen.findByRole('region', { name: say('day.counts.label') })).toHaveTextContent('380');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Analytics');
    expect(to(asked, '/dashboard/comparative')).toHaveLength(1);
    expect(to(asked, '/dashboard/comparative')[0].params).toEqual({ event_id: 7 });
    expect(screen.getByRole('region', { name: say('day.clips.heading') })).toHaveTextContent('29 Dec 2026');
    expect(screen.getByRole('region', { name: say('day.copies.heading') })).toHaveTextContent('300');

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.groups') }));

    const groups = await screen.findByRole('table', { name: say('groups.heading') });

    expect(within(groups).getByText('East').closest('tr')).toHaveTextContent('94%');
    expect(within(groups).getByText('West').closest('tr')).toHaveTextContent('10');

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.editors') }));

    const editors = await screen.findByRole('table', { name: say('editors.heading') });

    expect(within(editors).getAllByRole('row')[1]).toHaveTextContent('Jane Doe');
    expect(within(editors).getAllByRole('row')[2]).toHaveTextContent('Mary Njeri');

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.incidents') }));

    expect(await screen.findByRole('table', { name: say('incidents.early.heading') })).toHaveTextContent('SD-014');
    expect(screen.getByRole('table', { name: say('incidents.naming.heading') })).toHaveTextContent(say('incidents.standing.resolved'));
    expect(screen.getByRole('region', { name: say('incidents.counts.label') })).toHaveTextContent('3');

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.planning') }));

    expect(await screen.findByText(say('planning.eta.copies', { when: '15h' }))).toBeInTheDocument();
    expect(screen.getByText(say('planning.standing.understaffed'))).toBeInTheDocument();
    expect(screen.getByText(say('planning.eta.disks', { when: '4h' }))).toBeInTheDocument();
    expect(screen.getByText(say('planning.people.recommended', { n: 10 }))).toBeInTheDocument();
    const workload = screen.getByRole('table', { name: say('planning.workload.heading') });

    expect(within(workload).getByText('Jane Doe').closest('tr')).toHaveTextContent(say('planning.presence.offline'));
    expect(within(workload).getByText('Jane Doe').closest('tr')).toHaveTextContent(say('planning.editorStanding.offline'));
    expect(within(workload).getByText('Mary Njeri').closest('tr')).toHaveTextContent(say('planning.editorStanding.available'));
    expect(screen.getByRole('region', { name: say('planning.counts.label') })).toHaveTextContent('2');

    // Each part asks the server when shown, for the meeting, and the time and cards routes not at all
    expect(to(asked, '/dashboard/comparative')).toHaveLength(3);
    expect(to(asked, '/dashboard/incidents')[0].params).toEqual({ event_id: 7, days: 7 });
    expect(to(asked, '/dashboard/predictive')).toHaveLength(1);
    expect(to(asked, '/dashboard/time-analytics')).toHaveLength(0);
    expect(to(asked, '/dashboard/sd-card-lifecycle')).toHaveLength(0);
    noRawWords();
  });

  it('a quiet day is called quiet and says there is no pace to reckon by', async () => {
    analyticsServer({ predictive: { pending_work: { copies: 0, backups: 0, verification: 0, total: 0 }, processing_rate: { files_per_hour: 0, files_last_4h: 0 }, eta: { copies_minutes: null, copies_formatted: null, backups_minutes: null, backups_formatted: null }, resources: { online_editors: 3, recommended_editors: null, workload_per_editor: 0, status: 'quiet' }, editor_workload: [] } });
    renderAt();

    await screen.findByRole('region', { name: say('day.counts.label') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.planning') }));

    expect(await screen.findByText(say('planning.standing.quiet'))).toBeInTheDocument();
    expect(screen.getByText(say('planning.eta.noPace'))).toBeInTheDocument();
    expect(screen.getByText(say('planning.workload.none'))).toBeInTheDocument();
  });

  it('when a part cannot be read it is said, and the other parts are still there', async () => {
    analyticsServer({ onRequest: (call) => (call.url === '/dashboard/incidents' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    await screen.findByRole('region', { name: say('day.counts.label') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.incidents') }));

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.groups') }));

    expect(await screen.findByRole('table', { name: say('groups.heading') })).toBeInTheDocument();
  });

  it('when there is no meeting the way to Events is given', async () => {
    analyticsServer({ meetings: [] });
    renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();

    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
  });
});
