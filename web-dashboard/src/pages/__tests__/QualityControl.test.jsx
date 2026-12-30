import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime, calendarDay } from '../../ui';
import { api, server } from '../../services/api';
import qualityWords from '../../messages/quality';
import { words } from '../../messages';
import { dayMoved, todayAsDay } from '../shifts/shared';
import QualityControl from '../quality/QualityControl';

const say = words(qualityWords);
const TODAY = todayAsDay();
const NOW = '2026-12-30T11:02:12.000000Z';

const QA = { id: 5, name: 'Sam QA', email: 'sam@example.com', roles: ['qa'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: `${dayMoved(TODAY, -3)}T00:00:00.000000Z` };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };

/** The answer as the server gives it (backend/tests/Feature/Review/QualityControlTest.php makes the same meeting) */
const answerOf = (over = {}) => ({
  event: MEETING,
  form: { required: ['full_name', 'condition', 'region', 'consent_status'], template: '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}' },
  overview: { brought_in: 11, named: 8, to_name: 1, set_aside: 1, kept_unnamed: 1, problems: 3, complete: 5, complete_percentage: 62.5, consent_no: 1 },
  missing: [{ field: 'full_name', count: 1 }, { field: 'condition', count: 1 }, { field: 'region', count: 1 }, { field: 'consent_status', count: 1 }],
  to_review: [
    { media_id: 'MED-1', clip_tag: 'PETER-1', file: 'PETER-1.MP4', editor: { id: 2, name: 'Peter K.' }, group: 'Nairobi East', missing: ['full_name'], at: NOW },
    { media_id: 'MED-2', clip_tag: 'JANE-4', file: 'JANE-4.MP4', editor: { id: 1, name: 'Jane W.' }, group: 'Nairobi East', missing: ['condition', 'region'], at: NOW },
    { media_id: 'MED-3', clip_tag: 'JANE-3', file: 'JANE-3.MP4', editor: { id: 1, name: 'Jane W.' }, group: 'Nairobi East', missing: ['consent_status'], at: NOW },
  ],
  to_review_total: 3,
  by_editor: [
    { editor_id: 1, name: 'Jane W.', named: 4, problems: 2, complete_percentage: 50 },
    { editor_id: 3, name: 'Mary N.', named: 2, problems: 0, complete_percentage: 100 },
    { editor_id: 2, name: 'Peter K.', named: 2, problems: 1, complete_percentage: 50 },
  ],
  by_group: [
    { group_id: 1, group_code: 'GRP-EAST', name: 'Nairobi East', named: 6, problems: 3, complete_percentage: 50 },
    { group_id: 2, group_code: 'GRP-WEST', name: 'Coast', named: 2, problems: 0, complete_percentage: 100 },
  ],
  by_day: Array.from({ length: 7 }, (_, i) => ({ date: dayMoved(TODAY, i - 6), named: i === 6 ? 8 : i, problems: i === 6 ? 3 : 0 })),
  issues: { open: 2, by_type: { no_audio: 1, blurry: 1 } },
  generated_at: NOW,
  ...over,
});

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page: the meetings and the answer; `onRequest` may take an answer over */
function qualityServer({ answer: body = answerOf(), meetings = [MEETING, OLDER], onRequest } = {}) {
  const asked = [];

  const respond = async (config) => {
    const url = config.url;
    const call = { method: config.method, url, params: config.params || {} };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (url === '/auth/me') return answer(config, 200, { user: QA });
    if (url === '/events/active') return answer(config, 200, { event: MEETING });
    if (url === '/events') return answer(config, 200, { data: meetings });
    if (url === '/quality-control') return body instanceof Error ? refuse(config, 503, {}) : answer(config, 200, body);

    return answer(config, 200, {});
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(QA));

  api.defaults.adapter = async (config) => respond(config);
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, to: (url) => asked.filter((call) => call.url === url) };
}

const open = () => render(
  <MemoryRouter>
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<QualityControl />} />
          <Route path="/search" element={<WhereSearch />} />
          <Route path="/issues" element={<h1>Issues</h1>} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

/** The page Search opens, saying where it was opened */
const WhereSearch = () => <><h1>Search and playback</h1><output data-testid="address">{useLocation().search}</output></>;

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Quality control', () => {
  it('shows how completely the meeting in progress is named: the numbers, the share, and the rest in a line', async () => {
    const { to } = qualityServer();
    open();

    const counts = await screen.findByRole('region', { name: say('counts') });

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(screen.getByText(say('lead', { name: MEETING.name }))).toBeInTheDocument();
    expect(within(counts).getByText(say('named'))).toBeInTheDocument();
    expect(within(counts).getByText('8')).toBeInTheDocument();
    expect(within(counts).getByText(say('complete'))).toBeInTheDocument();
    expect(within(counts).getByText('5')).toBeInTheDocument();
    expect(within(counts).getByText(say('toLookAt'))).toBeInTheDocument();
    expect(within(counts).getByText('3')).toBeInTheDocument();
    expect(within(counts).getByText(say('broughtIn'))).toBeInTheDocument();
    expect(within(counts).getByText('11')).toBeInTheDocument();
    expect(screen.getByText(say('share', { complete: 5, named: 8 }))).toBeInTheDocument();
    expect(screen.getByText(say('rest', { toName: 1, setAside: 1, keptUnnamed: 1 }))).toBeInTheDocument();
    expect(screen.getByText(say('consentNoOne'))).toBeInTheDocument();
    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    expect(to('/quality-control')).toHaveLength(1);
    expect(to('/quality-control')[0].params.event_id).toBe(7);
    noRawWords();
  });

  it('lists the clips to look at, the newest first, each with what it lacks, and opens Search and playback', async () => {
    qualityServer();
    open();

    const review = await screen.findByRole('region', { name: say('review.heading') });

    expect(await within(review).findByText(say('review.lead'))).toBeInTheDocument();
    const rows = within(review).getAllByRole('row').slice(1);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('PETER-1.MP4');
    expect(rows[0]).toHaveTextContent('Peter K.');
    expect(rows[0]).toHaveTextContent(say('fields.full_name'));
    expect(rows[1]).toHaveTextContent(say('fields.condition'));
    expect(rows[1]).toHaveTextContent(say('fields.region'));
    expect(rows[2]).toHaveTextContent(say('fields.consent_status'));

    fireEvent.click(within(review).getByRole('button', { name: say('review.search') }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Search and playback' })).toBeInTheDocument();
    cleanup();
    qualityServer();
    open();

    const again = await screen.findByRole('region', { name: say('review.heading') });

    // Since 30 December 2026 each clip to look at opens in Search and playback by its code
    fireEvent.click(within(within(again).getAllByRole('row')[1]).getByRole('button', { name: say('review.columns.open') }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Search and playback' })).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('?clip=MED-1');
  });

  it('says when the newest shown are not all, and says so plainly when there is nothing to look at', async () => {
    qualityServer({ answer: answerOf({ to_review: answerOf().to_review.slice(0, 1), to_review_total: 140, overview: { ...answerOf().overview, problems: 140, complete: 0, complete_percentage: 0 } }) });
    open();

    const review = await screen.findByRole('region', { name: say('review.heading') });

    expect(await within(review).findByText(say('review.more', { shown: 1, total: 140 }))).toBeInTheDocument();
    cleanup();

    qualityServer({ answer: answerOf({ overview: { ...answerOf().overview, problems: 0, complete: 8, complete_percentage: 100, consent_no: 0 }, to_review: [], to_review_total: 0, missing: [] }) });
    open();

    expect(await screen.findByText(say('review.leadNone'))).toBeInTheDocument();
    expect(screen.getByText(say('review.empty'))).toBeInTheDocument();
    expect(screen.getByText(say('missing.none'))).toBeInTheDocument();
    expect(screen.queryByText(say('consentNoOne'))).not.toBeInTheDocument();
  });

  it('says what is missing against the form as it stands, field by field', async () => {
    qualityServer();
    open();

    const missing = await screen.findByRole('region', { name: say('missing.heading') });

    expect(await within(missing).findByText(say('missing.lead', { fields: `${say('fields.full_name')}, ${say('fields.condition')}, ${say('fields.region')} and ${say('fields.consent_status')}` }))).toBeInTheDocument();
    expect(within(missing).queryByText(say('fieldLabels.age'))).not.toBeInTheDocument();
    expect(within(missing).getByText(say('fieldLabels.full_name'))).toBeInTheDocument();
    expect(within(missing).getAllByText(say('missing.one'))).toHaveLength(4);
    cleanup();

    // A form that asks for nothing
    qualityServer({ answer: answerOf({ form: { required: [], template: '{FULLNAME}_{CLIPTAG}' }, missing: [], overview: { ...answerOf().overview, problems: 0, complete: 8, complete_percentage: 100 }, to_review: [], to_review_total: 0 }) });
    open();

    expect(await screen.findByText(say('missing.leadNothing'))).toBeInTheDocument();
    expect(screen.getByText(say('review.leadCleanForm'))).toBeInTheDocument();
  });

  it('lists the editors by name and the groups by code, with their share complete as a bar, and never ranks them', async () => {
    qualityServer();
    open();

    const editors = await screen.findByRole('region', { name: say('people.editors.heading') });

    expect(within(editors).getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Jane W.'), expect.stringContaining('Mary N.'), expect.stringContaining('Peter K.'),
    ]);
    expect(within(editors).getByText(say('people.editors.lead'))).toBeInTheDocument();

    const groups = screen.getByRole('region', { name: say('people.groups.heading') });

    expect(within(groups).getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual([expect.stringContaining('GRP-EAST'), expect.stringContaining('GRP-WEST')]);
    expect(within(groups).getByText('Coast')).toBeInTheDocument();
    expect(screen.queryByText(/needs training|quality score|error rate/i)).not.toBeInTheDocument();
  });

  it('counts the open issues by type and opens Issues; and draws the last seven days', async () => {
    qualityServer();
    open();

    const issues = await screen.findByRole('region', { name: say('issues.heading') });

    expect(await within(issues).findByText(say('issues.total', { count: 2 }))).toBeInTheDocument();
    expect(within(issues).getByText(say('issues.types.no_audio'))).toBeInTheDocument();
    expect(within(issues).getByText(say('issues.types.blurry'))).toBeInTheDocument();

    fireEvent.click(within(issues).getByRole('button', { name: say('issues.open') }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Issues' })).toBeInTheDocument();
    cleanup();

    qualityServer();
    open();

    const days = await screen.findByRole('region', { name: say('days.heading') });

    const lists = within(days).getAllByRole('list');

    expect(lists).toHaveLength(2);
    expect(lists.every((list) => list.querySelectorAll('li').length === 7)).toBe(true);
    expect(within(lists[0]).getByText(calendarDay(TODAY))).toBeInTheDocument();
    expect(within(lists[0]).getByText('8', { selector: '.text-ink' })).toBeInTheDocument();
  });

  it('choosing another meeting asks for it, and without any meeting the page says so', async () => {
    const { to } = qualityServer();
    open();

    await screen.findByRole('region', { name: say('counts') });

    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: '6' } });

    expect(await screen.findByText(say('lead', { name: OLDER.name }))).toBeInTheDocument();
    await waitFor(() => expect(to('/quality-control')).toHaveLength(2));
    expect(to('/quality-control')[1].params.event_id).toBe(6);
    cleanup();

    qualityServer({ meetings: [] });
    open();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('counts') })).not.toBeInTheDocument();
  });

  it('an answer that does not come says so and offers to try again', async () => {
    let body = new Error('down');
    const { to } = qualityServer({ answer: body, onRequest: (call) => (call.url === '/quality-control' && !(body instanceof Error) ? (config) => answer(config, 200, body) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByRole('region', { name: say('counts') })).not.toBeInTheDocument();

    body = answerOf();
    fireEvent.click(screen.getByRole('button', { name: say('retry') }));

    expect(await screen.findByRole('region', { name: say('counts') })).toBeInTheDocument();
    expect(to('/quality-control')).toHaveLength(2);
  });

  it('reads again every half minute while it is on screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = qualityServer();
    open();

    await screen.findByRole('region', { name: say('counts') });
    expect(to('/quality-control')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/quality-control')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/quality-control')).toHaveLength(3));
  });
});
