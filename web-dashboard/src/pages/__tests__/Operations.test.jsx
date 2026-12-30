import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import operationsWords from '../../messages/operations';
import backupWords from '../../messages/backup';
import { words } from '../../messages';
import Operations from '../Operations';

const say = words(operationsWords);
const sayBackup = words(backupWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };
const COORDINATOR = { id: 9, name: 'Coordinator', email: 'coordinator@example.com', roles: ['team-lead'], is_active: true };

const MEETINGS = [{ id: 7, name: 'Nairobi 2026', status: 'active', start_date: '2026-12-01T00:00:00.000000Z' }];

const ALERTS = {
  summary: { total: 3, critical: 1, warning: 2, info: 0 },
  alerts: [
    { type: 'stalled_session', severity: 'warning', title: 'Stalled Session', message: 'No progress for 42 min - 6 files pending', user: 'Peter Ouma', created_at: '2026-12-30T08:10:00.000000Z', time_ago: '42 minutes ago' },
    { type: 'offline_editor', severity: 'warning', title: 'Editor Offline', message: 'John Kariuki went offline with active session', user: 'John Kariuki', created_at: '2026-12-30T08:05:00.000000Z', time_ago: '1 hour ago' },
    { type: 'critical_issue', severity: 'critical', title: 'Critical Issue Open', message: 'The clip has no sound', user: 'Mary Njeri', created_at: '2026-12-30T07:50:00.000000Z', time_ago: '1 hour ago' },
  ],
  generated_at: '2026-12-30T09:00:00.000000Z',
};

const WORN_CARD = { id: 31, sd_label: 'SD-014', camera_number: 14, card_status: 'copying', last_seen_at: '2026-12-30T08:40:00.000000Z', last_editor: 'Peter Ouma', total_sessions: 3, completed_sessions: 2, active_sessions: 1, early_removals: 1, reliability_score: 66.7, total_files_processed: 41, avg_session_minutes: 12.5, last_used: '2026-12-30T08:30:00.000000Z', status: 'in_use' };

const CARDS = {
  summary: { total_cards: 2, in_use: 1, available: 1, problematic: 1, total_sessions_all_time: 5, avg_reliability: 83 },
  cards: [
    WORN_CARD,
    { id: 9, sd_label: 'SD-009', camera_number: 9, card_status: 'cleared', last_seen_at: '2026-12-29T16:05:00.000000Z', last_editor: 'John Kariuki', total_sessions: 2, completed_sessions: 2, active_sessions: 0, early_removals: 0, reliability_score: 100, total_files_processed: 22, avg_session_minutes: 10, last_used: '2026-12-29T15:00:00.000000Z', status: 'available' },
  ],
  problematic_cards: [WORN_CARD],
  in_use: [WORN_CARD],
  generated_at: '2026-12-30T09:00:00.000000Z',
};

/** The share as BackupDisksController::coverage answers it: the team's numbers by the Backup page's rule, each disk as that page says it */
const COVERAGE = {
  event: { id: 7, code: 'NAIROBI-2026', name: 'Nairobi 2026' },
  team: { clips: 412, on_disk: 380, not_yet: 32, percent: 92 },
  disks: [
    { id: 1, label: 'A1', state: 'in_service', purpose: 'primary', capacity_bytes: 4000000000000, used_bytes: 0, free_bytes: 3000000000000, clips: 380, bytes: 380000, location: 'Server room cupboard', custodian: 'Backup desk', last_used_at: null, last_verified_at: null, verification_due: false },
    { id: 2, label: 'B2', state: 'lost', purpose: 'secondary', capacity_bytes: 4000000000000, used_bytes: 0, free_bytes: null, clips: 0, bytes: 0, location: null, custodian: null, last_used_at: '2026-12-29T16:05:00.000000Z', last_verified_at: null, verification_due: false },
  ],
};

const TIME = {
  summary: { avg_session_minutes: 11.4, avg_files_per_session: 13.2, files_per_hour_24h: 6.5, total_files_24h: 156 },
  editor_efficiency: [{ id: 60, name: 'Peter Ouma', files_last_8h: 44, sessions_last_8h: 3, files_per_hour: 5.5, is_online: true }, { id: 52, name: 'John Kariuki', files_last_8h: 0, sessions_last_8h: 0, files_per_hour: 0, is_online: false }],
  hourly_breakdown: [{ hour: '21:00', files: 2 }, { hour: '22:00', files: 0 }, { hour: '23:00', files: 7 }],
  peak_hours: [{ hour: '09:00', avg_files: 12.3 }, { hour: '14:00', avg_files: 9.1 }],
  bottlenecks: [{ session_id: 'S-1', editor: 'Peter Ouma', camera: 14, files_detected: 40, files_copied: 10, progress: 25, duration_minutes: 48, status: 'critical' }],
  generated_at: '2026-12-30T09:00:00.000000Z',
};

/** The server for the page: the meetings and the four answers, each overridable. */
function operationsServer({ who = ADMIN, meetings = MEETINGS, coverage = COVERAGE, onRequest } = {}) {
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
    if (call.url === '/dashboard/alerts') return answer(config, 200, ALERTS);
    if (call.url === '/dashboard/sd-card-lifecycle') return answer(config, 200, CARDS);
    if (call.url === '/backup/coverage') return answer(config, 200, who.roles.includes('admin') ? coverage : { ...coverage, disks: null });
    if (call.url === '/dashboard/time-analytics') return answer(config, 200, TIME);

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("cards.columns.card"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<MemoryRouter><AuthProvider><ToastProvider><Operations /></ToastProvider></AuthProvider></MemoryRouter>);

const to = (asked, url) => asked.filter((call) => call.url === url);

afterEach(cleanup);

describe('the Operations center, for an administrator', () => {
  it('opens on what needs a person now, and each part reads the server once, for the meeting in progress', async () => {
    const { asked } = operationsServer();
    renderAt();

    const queue = await screen.findByRole('table', { name: say('attention.heading') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Operations center');
    expect(to(asked, '/dashboard/alerts')).toHaveLength(1);
    expect(to(asked, '/dashboard/alerts')[0].params).toEqual({ event_id: 7 });
    expect(to(asked, '/dashboard/sd-card-lifecycle')).toHaveLength(0);

    const numbers = screen.getByRole('region', { name: say('attention.counts.label') });

    expect(numbers).toHaveTextContent('3');
    const rows = within(queue).getAllByRole('row');

    expect(rows).toHaveLength(4);
    expect(within(queue).getByText(say('attention.kinds.stalled_session')).closest('tr')).toHaveTextContent('No progress for 42 min - 6 files pending');
    expect(within(queue).getByText(say('attention.kinds.stalled_session')).closest('tr')).toHaveTextContent('Peter Ouma');
    expect(within(queue).getByText(say('attention.kinds.critical_issue')).closest('tr')).toHaveTextContent(say('attention.severity.critical'));
    noRawWords();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.cards') }));
    const cards = await screen.findByRole('table', { name: say('cards.heading') });

    expect(to(asked, '/dashboard/sd-card-lifecycle')).toHaveLength(1);
    expect(to(asked, '/dashboard/sd-card-lifecycle')[0].params).toEqual({ event_id: 7 });
    expect(within(cards).getByText('SD-014').closest('tr')).toHaveTextContent('Copying');
    expect(within(cards).getByText('SD-014').closest('tr')).toHaveTextContent('Peter Ouma');
    expect(within(cards).getByText('SD-014').closest('tr')).toHaveTextContent('41');
    expect(within(cards).getByText('SD-014').closest('tr')).toHaveTextContent(say('cards.lookAt', { n: 1, total: 3 }));
    expect(within(cards).getByText('SD-009').closest('tr')).not.toHaveTextContent('Taken out early');
    expect(within(cards).getByText('SD-009').closest('tr')).toHaveTextContent('Cleared');
    expect(screen.getByRole('region', { name: say('cards.counts.label') })).toHaveTextContent('1');
    noRawWords();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.backup') }));
    const disks = await screen.findByRole('table', { name: say('backup.disks.heading') });

    expect(to(asked, '/backup/coverage')[0].params).toEqual({ event_id: 7 });
    expect(screen.getByText(say('backup.coverage', { percent: '92%' }))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: say('backup.counts.label') })).toHaveTextContent('412');
    expect(screen.getByRole('region', { name: say('backup.counts.label') })).toHaveTextContent('32');
    // Each disk as the Backup page says it: a lost disk is said to be lost, never in service
    const a1 = within(disks).getByText('A1').closest('tr');
    const b2 = within(disks).getByText('B2').closest('tr');

    expect(a1).toHaveTextContent(sayBackup('states.in_service'));
    expect(a1).toHaveTextContent(sayBackup('purposes.primary'));
    expect(a1).toHaveTextContent('Server room cupboard');
    expect(b2).toHaveTextContent(sayBackup('states.lost'));
    expect(b2).not.toHaveTextContent(sayBackup('states.in_service'));
    noRawWords();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.productivity') }));
    const editors = await screen.findByRole('table', { name: say('productivity.editors.heading') });

    expect(to(asked, '/dashboard/time-analytics')[0].params).toEqual({ event_id: 7 });
    expect(within(editors).getByText('Peter Ouma').closest('tr')).toHaveTextContent('5.5');
    expect(within(editors).getByText('John Kariuki').closest('tr')).toHaveTextContent(say('productivity.presence.offline'));
    expect(screen.getByRole('heading', { name: say('productivity.hours.heading') })).toBeInTheDocument();
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('48 min')).toBeInTheDocument();
    // The averages keep their decimal; a count rounded would say 7 clips an hour
    expect(screen.getByRole('region', { name: say('productivity.counts.label') })).toHaveTextContent('6.5');
    expect(screen.getByRole('region', { name: say('productivity.counts.label') })).toHaveTextContent('11.4');
    noRawWords();

    // Reading again reads the part shown, and nothing else
    const before = to(asked, '/dashboard/time-analytics').length;

    fireEvent.click(screen.getByRole('button', { name: say('refresh') }));

    await waitFor(() => expect(to(asked, '/dashboard/time-analytics')).toHaveLength(before + 1));
    expect(to(asked, '/dashboard/alerts')).toHaveLength(1);
  });

  it('when the queue is longer than the fifty the server sends, it is said how many there are', async () => {
    operationsServer({ onRequest: (call) => (call.url === '/dashboard/alerts' ? { status: 200, data: { ...ALERTS, summary: { ...ALERTS.summary, total: 73 } } } : null) });
    renderAt();

    expect(await screen.findByText(say('attention.more', { shown: 3, n: 73 }))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: say('attention.counts.label') })).toHaveTextContent('73');
  });

  it('when a part cannot be read it is said, and the other parts are still there', async () => {
    operationsServer({ onRequest: (call) => (call.url === '/dashboard/alerts' ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.cards') }));
    expect(await screen.findByRole('table', { name: say('cards.heading') })).toBeInTheDocument();
  });

  it('when there is no meeting yet it is said with the way to Events', async () => {
    operationsServer({ meetings: [] });
    renderAt();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('noMeeting.toEvents') })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});

describe('the Operations center, for the coordinator', () => {
  it('the share on disks is read with its numbers, and the disks are said to be the backup team’s', async () => {
    const { asked } = operationsServer({ who: COORDINATOR });
    renderAt();

    await screen.findByRole('table', { name: say('attention.heading') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.backup') }));

    expect(await screen.findByText(say('backup.notYours'))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: say('backup.counts.label') })).toHaveTextContent('412');
    expect(screen.queryByRole('table', { name: say('backup.disks.heading') })).not.toBeInTheDocument();
    expect(to(asked, '/backup/coverage')).toHaveLength(1);
    noRawWords();
  });
});
