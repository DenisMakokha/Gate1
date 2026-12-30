import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import reportsWords from '../../messages/reports';
import { words } from '../../messages';
import { todayAsDay } from '../shifts/shared';
import Reports from '../Reports';

const say = words(reportsWords);
const TODAY = todayAsDay();

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const LEADER = { id: 9, name: 'Rose Auma', email: 'rose@example.com', roles: ['group-leader'], is_active: true };

const MEETINGS = [{ id: 7, name: 'Nairobi 2026', code: 'EVT-2026-000001', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' }];

const DAY_SUMMARY = {
  date: TODAY,
  copy_stats: { sessions: 12, completed_sessions: 10, files_detected: 400, files_copied: 380 },
  media_stats: { total: 380, total_size: '39.0 GB', valid: 370, warnings: 5, errors: 5, error_rate: 2.63 },
  backup_stats: { total: 300, verified: 280, total_size: '30 GB' },
  issue_stats: { reported: 3, critical: 1, resolved: 2 },
  editor_performance: [
    { name: 'Peter Ouma', sessions_completed: 5, files_copied: 200, media_synced: 200, errors: 0 },
    { name: 'Mary Njeri', sessions_completed: 5, files_copied: 180, media_synced: 180, errors: 2 },
  ],
  generated_at: '2026-12-30T12:00:00.000000Z',
};

const EVENT_REPORT = {
  event: { id: 7, name: 'Nairobi 2026', code: 'EVT-2026-000001', status: 'active' },
  summary: { total_media: 412, total_size: '40 GB', backed_up_media: 380, backup_coverage: 92.2, verified_backups: 380, total_sessions: 14, completed_sessions: 12, total_issues: 5, resolved_issues: 4 },
  quality: { valid: 400, warnings: 6, errors: 6, error_rate: 2.91 },
  by_group: [{ group_code: 'G-01', media_count: 300 }, { group_code: 'G-02', media_count: 112 }],
  by_editor: [{ name: 'Peter Ouma', media_count: 300 }, { name: 'Mary Njeri', media_count: 112 }],
  generated_at: '2026-12-30T12:00:00.000000Z',
};

const ADMIN_DOWNLOADS = ['editors', 'issues', 'cases', 'clips', 'record', 'backups'];

/** The server for the page: the meetings, what may be taken, the two numbers and the files */
function reportsServer({ who = ADMIN, meetings = MEETINGS, downloads, onRequest } = {}) {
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
    if (call.url === '/reports') return answer(config, 200, { reports: ['day', 'meeting', 'editors'], downloads: downloads ?? (who.roles.includes('admin') ? ADMIN_DOWNLOADS : ['editors', 'issues', 'cases']), generated_at: '2026-12-30T12:00:00.000000Z' });
    if (call.url === '/reports/daily-summary') return answer(config, 200, DAY_SUMMARY);
    if (call.url === '/reports/event/7') return answer(config, 200, EVENT_REPORT);
    if (call.url.startsWith('/export/')) return answer(config, 200, new Blob(['Clip ID,File\n']));

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Reports /></ToastProvider></AuthProvider></MemoryRouter>);

const to = (asked, url) => asked.filter((call) => call.url === url);

let clicked;

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:one');
  URL.revokeObjectURL = vi.fn();
  clicked = vi.fn();
  HTMLAnchorElement.prototype.click = function click() { clicked(this.download); };
});

afterEach(cleanup);

describe('Reports', () => {
  it('shows the day and the meeting in numbers for the meeting in progress and today, and only the downloads the server says an administrator may take', async () => {
    const { asked } = reportsServer();
    renderAt();

    const day = await screen.findByRole('region', { name: say('dayReport.counts.label') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reports');
    expect(to(asked, '/reports/daily-summary')[0].params).toMatchObject({ event_id: 7, date: TODAY });
    expect(to(asked, '/reports/event/7')).toHaveLength(1);
    expect(to(asked, '/reports')).toHaveLength(1);

    expect(day).toHaveTextContent('12');
    expect(within(day).getByText(say('dayReport.counts.withErrors'))).toBeInTheDocument();
    expect(screen.getByText(say('dayReport.line.size', { size: '39.0 GB' }), { exact: false })).toBeInTheDocument();
    const editors = screen.getByRole('table', { name: say('dayReport.editors.heading') });

    expect(within(editors).getByText('Mary Njeri').closest('tr')).toHaveTextContent('2');

    expect(screen.getByText(say('meetingReport.coverage', { percent: '92.2%' }))).toBeInTheDocument();
    expect(screen.getByRole('table', { name: say('meetingReport.byGroup.heading') })).toHaveTextContent('G-02');
    expect(screen.getByRole('table', { name: say('meetingReport.byEditor.heading') })).toHaveTextContent('Peter Ouma');

    const downloads = screen.getByRole('table', { name: say('downloads.heading') });

    for (const id of ADMIN_DOWNLOADS) {
      expect(within(downloads).getByRole('button', { name: say('downloads.take', { name: say(`downloads.items.${id}.name`) }) })).toBeInTheDocument();
    }

    expect(within(downloads).getAllByRole('row')).toHaveLength(ADMIN_DOWNLOADS.length + 1);
    expect(to(asked, '/reports/quick-stats')).toHaveLength(0);
    noRawWords();
  });

  it('a group leader is offered only what the server says, and taking a list asks the server for the file and saves it', async () => {
    const { asked } = reportsServer({ who: LEADER });
    renderAt();

    const downloads = await screen.findByRole('table', { name: say('downloads.heading') });

    expect(within(downloads).queryByRole('button', { name: say('downloads.take', { name: say('downloads.items.record.name') }) })).not.toBeInTheDocument();
    expect(within(downloads).queryByRole('button', { name: say('downloads.take', { name: say('downloads.items.clips.name') }) })).not.toBeInTheDocument();

    fireEvent.click(within(downloads).getByRole('button', { name: say('downloads.take', { name: say('downloads.items.issues.name') }) }));

    await waitFor(() => expect(clicked).toHaveBeenCalledTimes(1));
    expect(to(asked, '/export/issues')[0].params).toEqual({ event_id: 7 });
    expect(clicked.mock.calls[0][0]).toMatch(/^issues-EVT-2026-000001-\d{8}-\d{4}\.csv$/);
    expect((await screen.findAllByText(say('downloads.taken', { name: say('downloads.items.issues.name') }))).length).toBeGreaterThan(0);
    noRawWords();
  });

  it('a day is read as asked, and a part that cannot be read says so while the others stand', async () => {
    const { asked } = reportsServer({ onRequest: (call) => (call.url === '/reports/event/7' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    await screen.findByRole('region', { name: say('dayReport.counts.label') });

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.getByRole('table', { name: say('downloads.heading') })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(say('day.label')), { target: { value: '2026-12-29' } });

    await waitFor(() => expect(to(asked, '/reports/daily-summary')[1]?.params.date).toBe('2026-12-29'));
  });

  it('when there is no meeting the way to Events is given', async () => {
    reportsServer({ meetings: [] });
    renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
