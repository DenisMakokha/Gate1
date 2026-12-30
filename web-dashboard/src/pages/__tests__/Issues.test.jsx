import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime, relativeTime } from '../../ui';
import { api, server } from '../../services/api';
import { dialogAtOnce } from '../../test/auth';
import issuesWords from '../../messages/issues';
import { t, words } from '../../messages';
import Issues from '../issues/Issues';

const say = words(issuesWords);
const NOW = '2026-12-30T11:02:12.000000Z';
const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const QA = { id: 5, name: 'Sam QA', email: 'sam@example.com', roles: ['qa'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: '2026-12-27T00:00:00.000000Z' };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };
const EAST = { id: 1, group_code: 'GRP-EAST', name: 'Nairobi East' };
const JANE = { id: 1, name: 'Jane W.' };
const PETER = { id: 2, name: 'Peter K.' };
const SAM = { id: 5, name: 'Sam QA' };

/** Issues as the server describes them (backend/tests/Feature/Issues/IssueQueueTest.php makes the same queue) */
const issueOf = (over = {}) => ({
  issue_id: 'ISS-X', type: 'blurry', severity: 'medium', status: 'open', description: null,
  reported_by: SAM, reported_at: minutesAgo(5),
  clip: { media_id: 'MED-2', clip_tag: 'PETER-1', file: 'PETER-1.MP4', camera_number: 2, editor: PETER },
  group: EAST, acknowledged_at: null, in_hand_with: null, escalation: null, resolved_at: null, resolved_by: null, resolution_notes: null, updated_at: NOW,
  ...over,
});

const STANDING = [
  issueOf({ issue_id: 'ISS-E', type: 'no_audio', severity: 'high', status: 'escalated', description: 'No sound at all.', clip: { media_id: 'MED-1', clip_tag: 'JANE-4', file: 'JANE-4.MP4', camera_number: 4, editor: JANE }, escalation: { by: SAM, at: minutesAgo(3), reason: 'The only take of the interview.' } }),
  issueOf({ issue_id: 'ISS-B', description: 'Soft on the left.' }),
  issueOf({ issue_id: 'ISS-A', type: 'no_audio', severity: 'high', description: 'No sound at all.', clip: { media_id: 'MED-3', clip_tag: 'JANE-3', file: 'JANE-3.MP4', camera_number: 3, editor: JANE } }),
  issueOf({ issue_id: 'ISS-C', type: 'filename_error', status: 'acknowledged', reported_by: PETER, acknowledged_at: minutesAgo(2), in_hand_with: { id: 8, name: 'Leader East' } }),
];
const RESOLVED = [issueOf({ issue_id: 'ISS-D', type: 'duplicate', severity: 'low', status: 'resolved', resolved_at: minutesAgo(1), resolved_by: SAM, resolution_notes: 'Named again.' })];

const answerOf = (over = {}) => ({
  event_id: MEETING.id, standing: 'open',
  counts: { open: 4, escalated: 1, resolved: 1, closed: 0, all: 5 },
  issues: STANDING, page: 1, per_page: 100, pages: 1, total: 4, generated_at: NOW, ...over,
});

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page: the meetings and the queue; `onRequest` may take an answer over */
function issuesServer({ onRequest } = {}) {
  const asked = [];

  const respond = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params || {}, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user: QA });
    if (config.url === '/events/active') return answer(config, 200, { event: MEETING });
    if (config.url === '/events') return answer(config, 200, { data: [MEETING, OLDER] });
    if (config.url === '/issues') return answer(config, 200, answerOf({ standing: call.params.status, issues: call.params.status === 'resolved' ? RESOLVED : STANDING, total: call.params.status === 'resolved' ? 1 : 4 }));

    return answer(config, 200, {});
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(QA));

  api.defaults.adapter = async (config) => respond(config);
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, to: (url) => asked.filter((call) => call.url === url) };
}

const open = (url = '/') => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <ToastProvider>
        <Routes>
          <Route path="/" element={<Issues />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const tab = (name) => screen.getByRole('tab', { name: new RegExp(name) });
const dialog = () => screen.getByRole('dialog');
const openIssue = async (code) => {
  fireEvent.click(within(screen.getByRole('row', { name: new RegExp(code) })).getByRole('button', { name: say('columns.action') }));
  return dialog();
};

describe('Issues', () => {
  it('shows the meeting in progress by standing, the escalated first, each issue with whose clip it is and who reported it', async () => {
    const { to } = issuesServer();
    open();

    const table = await screen.findByRole('table');

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(screen.getByText(say('lead', { name: MEETING.name }))).toBeInTheDocument();
    expect(to('/issues')).toHaveLength(1);
    expect(to('/issues')[0].params).toMatchObject({ event_id: MEETING.id, status: 'open', per_page: 100 });
    expect(to('/issues')[0].params.severity).toBeUndefined();
    expect(to('/issues')[0].params.type).toBeUndefined();

    // What there is of each standing, said on the tabs
    expect(tab('^Still standing')).toHaveTextContent('4');
    expect(tab('^Escalated')).toHaveTextContent('1');
    expect(tab('^Resolved')).toHaveTextContent('1');
    expect(tab('^Closed')).toHaveTextContent('0');
    expect(tab('^All')).toHaveTextContent('5');
    expect(tab('^Still standing')).toHaveAttribute('aria-selected', 'true');

    // The queue in the server's order: escalated, then waiting, then in hand
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual(['ISS-EJANE-4.MP4', 'ISS-BPETER-1.MP4', 'ISS-AJANE-3.MP4', 'ISS-CPETER-1.MP4']);

    const first = within(rows[0]).getAllByRole('cell');
    expect(first[1]).toHaveTextContent('No sound');
    expect(first[1]).toHaveTextContent('High');
    expect(first[2]).toHaveTextContent('Escalated');
    expect(first[3]).toHaveTextContent('Jane W.');
    expect(first[3]).toHaveTextContent('GRP-EAST');
    expect(first[4]).toHaveTextContent('Sam QA');
    expect(first[4]).toHaveTextContent('5 min ago');
    expect(within(rows[2]).getAllByRole('cell')[2]).toHaveTextContent('Open');
    expect(within(rows[3]).getAllByRole('cell')[2]).toHaveTextContent('Seen');

    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    expect(screen.getByText(say('live'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('readAgain') })).toBeInTheDocument();
    expect(screen.queryByText(/first \d+ of/)).not.toBeInTheDocument();
    noRawWords();
  });

  it('a standing, a severity, a type and another meeting are each asked of the server', async () => {
    const { to } = issuesServer();
    open();

    await screen.findByRole('table');

    fireEvent.click(tab('^Resolved'));
    expect(await screen.findByText('ISS-D')).toBeInTheDocument();
    expect(to('/issues')[1].params.status).toBe('resolved');
    expect(within(screen.getByRole('row', { name: /ISS-D/ })).getAllByRole('cell')[2]).toHaveTextContent('Resolved');

    fireEvent.change(screen.getByLabelText(say('filters.severity')), { target: { value: 'high' } });
    await waitFor(() => expect(to('/issues')[2].params).toMatchObject({ status: 'resolved', severity: 'high' }));

    fireEvent.change(screen.getByLabelText(say('filters.type')), { target: { value: 'no_audio' } });
    await waitFor(() => expect(to('/issues')[3].params).toMatchObject({ severity: 'high', type: 'no_audio' }));

    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: String(OLDER.id) } });
    expect(await screen.findByText(say('lead', { name: OLDER.name }))).toBeInTheDocument();
    await waitFor(() => expect(to('/issues')[4].params).toMatchObject({ event_id: OLDER.id, status: 'resolved', severity: 'high', type: 'no_audio' }));
    noRawWords();
  });

  it('an issue opened says its facts, who escalated it and why, and watches its clip', async () => {
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/media/MED-1/playback-source' ? (config) => answer(config, 200, { source: { type: 'server_proxy', label: 'Preview from the server', url: 'http://localhost/api/clips/MED-1/file/proxy?sig=x', available: true } }) : null) });
    open();

    await screen.findByRole('table');
    const shown = await openIssue('ISS-E');

    expect(shown).toHaveTextContent('ISS-E · No sound');
    expect(within(shown).getByText('Escalated')).toBeInTheDocument();
    expect(within(shown).getByText('High')).toBeInTheDocument();
    expect(within(shown).getByText('JANE-4.MP4')).toBeInTheDocument();
    expect(within(shown).getByText('MED-1')).toBeInTheDocument();
    const facts = within(shown).getByText(say('detail.clip')).nextElementSibling;
    expect(facts).toHaveTextContent('JANE-4.MP4');
    expect(shown).toHaveTextContent('No sound at all.');
    expect(shown).toHaveTextContent('Sam QA, 3 min ago');
    expect(shown).toHaveTextContent('The only take of the interview.');
    expect(shown).toHaveTextContent('GRP-EAST · Nairobi East');

    expect(to('/media/MED-1/playback-source')).toHaveLength(0);
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.watch') }));

    await waitFor(() => expect(document.querySelector('video')).toBeInTheDocument());
    expect(to('/media/MED-1/playback-source')).toHaveLength(1);
    noRawWords();
  });

  it('an open issue is acknowledged, then resolved with what was done; each step is told and the queue read again', async () => {
    let status = 'open';
    const { to } = issuesServer({ onRequest: (call) => {
      if (call.url === '/issues/ISS-A/acknowledge') return (config) => { status = 'acknowledged'; return answer(config, 200, { status, issue_id: 'ISS-A', issue: issueOf({ issue_id: 'ISS-A', status, in_hand_with: { id: 5, name: 'Sam QA' }, acknowledged_at: new Date().toISOString() }) }); };
      if (call.url === '/issues/ISS-A/resolve') return (config) => { status = 'resolved'; return answer(config, 200, { status, issue_id: 'ISS-A', issue: issueOf({ issue_id: 'ISS-A', status, resolved_by: SAM, resolved_at: NOW, resolution_notes: call.body.resolution_notes }) }); };
      return null;
    } });
    open();

    await screen.findByRole('table');
    const shown = await openIssue('ISS-A');

    expect(within(shown).getByRole('button', { name: say('detail.acknowledge') })).toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: say('detail.resolve') })).toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: say('detail.escalate') })).toBeInTheDocument();
    expect(within(shown).queryByText(/Nothing is asked of you/)).not.toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.acknowledge') }));

    await waitFor(() => expect(to('/issues/ISS-A/acknowledge')).toHaveLength(1));
    expect(await screen.findByText(say('detail.done', { code: 'ISS-A', standing: 'seen' }))).toBeInTheDocument();
    await within(shown).findByText(`Sam QA, ${say('detail.since', { when: relativeTime(new Date()) })}`);
    expect(within(shown).queryByRole('button', { name: say('detail.acknowledge') })).not.toBeInTheDocument();
    await waitFor(() => expect(to('/issues')).toHaveLength(2), 'the queue is read again after a step');

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.resolve') }));

    const notes = within(shown).getByLabelText(say('detail.notesLabel'));
    fireEvent.change(notes, { target: { value: 'Named again.' } });
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.doResolve') }));

    await waitFor(() => expect(to('/issues/ISS-A/resolve')).toHaveLength(1));
    expect(to('/issues/ISS-A/resolve')[0].body).toEqual({ resolution_notes: 'Named again.' });
    expect(await screen.findByText(say('detail.done', { code: 'ISS-A', standing: 'resolved' }))).toBeInTheDocument();
    await within(shown).findByText('Named again.');
    expect(within(shown).getByText(say('detail.resolvedBy'))).toBeInTheDocument();
    expect(within(shown).getByText(say('detail.nothingToDo', { standing: 'resolved' }))).toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.resolve') })).not.toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.escalate') })).not.toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: t('kit.close') })).toBeInTheDocument();
    noRawWords();
  });

  it('an issue is escalated with a reason that stays on it, and an escalated issue offers only to resolve', async () => {
    let issue = issueOf({ issue_id: 'ISS-B' });
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/issues/ISS-B/escalate' ? (config) => { issue = { ...issue, status: 'escalated', escalation: { by: SAM, at: NOW, reason: call.body.reason } }; return answer(config, 200, { status: 'escalated', issue_id: 'ISS-B', issue }); } : null) });
    open();

    await screen.findByRole('table');
    const shown = await openIssue('ISS-B');

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.escalate') }));
    expect(shown).toHaveTextContent(say('detail.escalateText'));

    fireEvent.change(within(shown).getByLabelText(say('detail.reasonLabel')), { target: { value: 'The only take of the interview.' } });
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.doEscalate') }));

    await waitFor(() => expect(to('/issues/ISS-B/escalate')[0]?.body).toEqual({ reason: 'The only take of the interview.' }));
    expect(await screen.findByText(say('detail.done', { code: 'ISS-B', standing: 'escalated' }))).toBeInTheDocument();
    await within(shown).findByText(say('detail.why'));
    expect(within(shown).getByText('The only take of the interview.')).toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.escalate') })).not.toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: say('detail.resolve') })).toBeInTheDocument();

    // The kit's own Close shuts it
    fireEvent.click(within(shown).getByRole('button', { name: t('kit.close') }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const escalated = await openIssue('ISS-E');
    expect(within(escalated).queryByRole('button', { name: say('detail.escalate') })).not.toBeInTheDocument();
    expect(within(escalated).queryByRole('button', { name: say('detail.acknowledge') })).not.toBeInTheDocument();
    expect(within(escalated).getAllByRole('button').map((button) => button.getAttribute('aria-label') || button.textContent)).toEqual([t('kit.close'), say('detail.watch'), say('detail.resolve')]);
    noRawWords();
  });

  it('a refusal is said in the server’s own words and the issue is read as it stands; a server that cannot be reached is said in the page’s', async () => {
    const said = { error: 'Only an open issue can be acknowledged: this one is already acknowledged.' };
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/issues/ISS-A/acknowledge' ? (config) => refuse(config, 422, said) : call.url === '/issues/ISS-B/acknowledge' ? () => { throw new AxiosError('Network Error', 'ERR_NETWORK', config); } : call.url === '/issues/ISS-A' ? (config) => answer(config, 200, { issue: issueOf({ issue_id: 'ISS-A', status: 'acknowledged', acknowledged_at: new Date().toISOString(), in_hand_with: { id: 8, name: 'Leader East' } }) }) : null) });
    open();

    await screen.findByRole('table');
    let shown = await openIssue('ISS-A');

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.acknowledge') }));

    expect(await within(shown).findByRole('alert')).toHaveTextContent('Only an open issue can be acknowledged: this one is already acknowledged.');
    expect(screen.queryByText(say('detail.done', { code: 'ISS-A', standing: 'seen' }))).not.toBeInTheDocument();

    // Somebody else got there first: the issue is read as it stands, and offers what that standing allows
    await waitFor(() => expect(to('/issues/ISS-A')).toHaveLength(1));
    await within(shown).findByText('Leader East, ' + say('detail.since', { when: relativeTime(new Date()) }));
    expect(within(shown).queryByRole('button', { name: say('detail.acknowledge') })).not.toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: say('detail.resolve') })).toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: t('kit.close') }));
    shown = await openIssue('ISS-B');
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.acknowledge') }));

    expect(await within(shown).findByRole('alert')).toHaveTextContent(say('detail.refused'));
    expect(to('/issues/ISS-B')).toHaveLength(0, 'a server that cannot be reached has nothing to add');
    expect(within(shown).getByRole('button', { name: say('detail.acknowledge') })).toBeInTheDocument();
    noRawWords();
  });

  it('says when what is shown is not all, and says so plainly when there is nothing there', async () => {
    issuesServer({ onRequest: (call) => (call.url === '/issues' ? (config) => answer(config, 200, answerOf({ total: 140 })) : null) });
    open();

    await screen.findByRole('table');
    expect(screen.getByText(say('more', { shown: 4, total: 140 }))).toBeInTheDocument();
    cleanup();

    issuesServer({ onRequest: (call) => (call.url === '/issues' ? (config) => answer(config, 200, answerOf({ issues: [], total: 0, counts: { open: 0, escalated: 0, resolved: 0, closed: 0, all: 0 } })) : null) });
    open();

    await screen.findByText(say('empty'));
    expect(screen.queryByText(/first \d+ of/)).not.toBeInTheDocument();
    noRawWords();
  });

  it('without a meeting the page says so and asks for nothing; an answer that does not come offers to try again', async () => {
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/events' ? (config) => answer(config, 200, { data: [] }) : null) });
    open();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(to('/issues')).toHaveLength(0);
    cleanup();

    let down = true;
    const second = issuesServer({ onRequest: (call) => (call.url === '/issues' && down ? (config) => refuse(config, 503, {}) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    down = false;
    fireEvent.click(screen.getByRole('button', { name: say('retry') }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(second.to('/issues')).toHaveLength(2);
  });

  it('an issue named in the address is opened as it stands, as Search and playback opens it from a clip', async () => {
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/issues/ISS-C' ? (config) => answer(config, 200, { issue: issueOf({ issue_id: 'ISS-C', type: 'filename_error', status: 'acknowledged', acknowledged_at: new Date().toISOString(), in_hand_with: { id: 8, name: 'Leader East' } }) }) : null) });
    open('/?issue=ISS-C');

    const shown = await screen.findByRole('dialog');

    expect(shown).toHaveTextContent('ISS-C · File name wrong');
    expect(to('/issues/ISS-C')).toHaveLength(1);
    expect(within(shown).getByRole('button', { name: say('detail.resolve') })).toBeInTheDocument();
    noRawWords();
  });

  it('a step taken the moment an issue opens from the address is kept: nothing resets the dialog after its first render', async () => {
    const { to } = issuesServer({ onRequest: (call) => (call.url === '/issues/ISS-C' ? (config) => answer(config, 200, { issue: issueOf({ issue_id: 'ISS-C', type: 'filename_error', status: 'acknowledged', acknowledged_at: new Date().toISOString(), in_hand_with: { id: 8, name: 'Leader East' } }) }) : null) });

    // As the healing cases' dialog did (run 52827095859): the dialog reset its form in an effect, which runs after the
    // first render, and a click in between had its form wiped. The click here comes the moment the dialog is in the page
    const opened = dialogAtOnce();

    open('/?issue=ISS-C');
    await opened;

    const shown = screen.getByRole('dialog');

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.escalate') }));

    expect(shown).toHaveTextContent(say('detail.escalateText'));
    expect(to('/issues/ISS-C/escalate')).toHaveLength(0);
  });

  it('reads itself again every half minute while on screen, and again when asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = issuesServer();
    open();

    await screen.findByRole('table');
    expect(to('/issues')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/issues')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/issues')).toHaveLength(3));
    expect(to('/events')).toHaveLength(2);
    noRawWords();
  });
});
