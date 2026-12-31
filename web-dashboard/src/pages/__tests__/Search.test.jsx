import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { RouterProvider } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, formatBytes, relativeTime } from '../../ui';
import { api, server } from '../../services/api';
import { dialogAtOnce } from '../../test/auth';
import searchWords from '../../messages/search';
import { words } from '../../messages';
import Search from '../search/Search';

const say = words(searchWords);
const NOW = '2026-12-30T11:02:12.000000Z';
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const QA = { id: 5, name: 'Sam QA', email: 'sam@example.com', roles: ['qa'], is_active: true };
const ADMIN = { id: 1, name: 'Ada Admin', email: 'ada@example.com', roles: ['admin'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: '2026-12-27T00:00:00.000000Z' };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };
const EAST = { id: 1, group_code: 'GRP-EAST', name: 'Nairobi East' };
const JANE = { id: 1, name: 'Jane W.' };
const PETER = { id: 2, name: 'Peter K.' };
const SAM = { id: 5, name: 'Sam QA' };

const ISSUE = { issue_id: 'ISS-9RT5', type: 'no_audio', severity: 'high', status: 'open', description: null, reported_by: SAM, reported_at: ago(4) };

/** A clip as the server describes it (backend/tests/Feature/Media/MediaSearchTest.php makes the same meeting) */
const clipOf = (over = {}) => ({
  media_id: 'MED-2', clip_tag: 'PETER-1', file: 'MARY_WANJIKU_34_ASTHMA_NAIROBI__C0001.MP4', camera_number: 4, card: '14A',
  editor: PETER, group: EAST, person: { full_name: 'Mary Wanjiku', age: 34, condition: 'Asthma', region: 'Nairobi', consent: 'yes' },
  named: true, naming: 'named', on_server: true, removed: false, backed_up: false, flagged: false, consent_no: false, watching: 'ready',
  issues: { open: 0, list: [] }, brought_in: ago(20), size_bytes: 1_048_576, ...over,
});

const CLIPS = [
  clipOf({ media_id: 'MED-OFFLINE', clip_tag: 'MARY-2', file: 'MARY_NALIAKA_41_PNEUMONIA_MOMBASA__C0002.MP4', camera_number: 2, card: '07B', editor: { id: 3, name: 'Mary N.' }, group: { id: 2, group_code: 'GRP-WEST', name: 'Coast' }, person: { full_name: 'Mary Naliaka', age: 41, condition: 'Pneumonia', region: 'Mombasa', consent: 'unknown' }, on_server: false, watching: 'offline', flagged: true, brought_in: ago(5) }),
  clipOf({ media_id: 'MED-1', clip_tag: 'JANE-4', file: 'MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4', editor: JANE, issues: { open: 1, list: [ISSUE] }, brought_in: ago(12) }),
  clipOf({ media_id: 'MED-3', clip_tag: 'PETER-3', file: 'PETER-3.MP4', named: false, naming: 'to_name', brought_in: ago(30) }),
];

const answerOf = (over = {}) => ({ event_id: MEETING.id, clips: CLIPS, person: true, page: 1, per_page: 50, pages: 1, total: 3, generated_at: NOW, ...over });
const oneClip = (over = {}) => ({ ...clipOf({ media_id: 'MED-1', clip_tag: 'JANE-4', file: 'MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4', editor: JANE, issues: { open: 1, list: [ISSUE] }, brought_in: ago(12) }), meeting: MEETING, ...over });

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };
const preview = (config) => answer(config, 200, { source: { type: 'server_proxy', label: 'Preview from the server', url: 'http://localhost/api/clips/MED-1/file/proxy?sig=x', available: true } });

/** The server for the page: the meetings, the search, one clip and what may be done to it; `onRequest` may take an answer over */
function searchServer({ user = QA, onRequest } = {}) {
  const asked = [];

  const respond = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params || {}, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events/active') return answer(config, 200, { event: MEETING });
    if (config.url === '/events') return answer(config, 200, { data: [MEETING, OLDER] });
    if (config.url === '/media/search') return answer(config, 200, answerOf());
    if (config.url === '/media/MED-1') return answer(config, 200, { clip: oneClip() });
    if (config.url === '/media/MED-1/playback-source') return preview(config);
    if (config.url === '/media/MED-1/log-playback') return answer(config, 200, { status: 'logged' });

    return answer(config, 200, {});
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => respond(config);
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, to: (url) => asked.filter((call) => call.url === url) };
}

/** Where the page is, as the browser's address bar would show it */
const Address = () => <output data-testid="address">{useLocation().search}</output>;

/** The browser's own way back, as a button the test can press */
const Back = () => {
  const back = useNavigate();

  return <button type="button" onClick={() => back(-1)}>go back</button>;
};

const open = (url = '/search') => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <ToastProvider>
        <Address />
        <Back />
        <Routes>
          <Route path="/search" element={<Search />} />
          <Route path="/issues" element={<h1>Issues</h1>} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);
const rowOf = (code) => screen.getByRole('row', { name: new RegExp(code) });
const dialog = () => screen.getByRole('dialog');
const openClip = async (code = 'MED-1') => {
  fireEvent.click(within(rowOf(code)).getByRole('button', { name: say('columns.action') }));
  return screen.findByRole('dialog');
};
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Search and playback', () => {
  it('shows the meeting in progress’s clips, the newest first, each with whose it is and where it stands', async () => {
    const { to } = searchServer();
    open();

    const table = await screen.findByRole('table');

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(screen.getByText(say('results.count', { count: 3 }))).toBeInTheDocument();
    expect(to('/media/search')).toHaveLength(1);
    expect(to('/media/search')[0].params).toEqual({ event_id: MEETING.id, per_page: 50 });

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([`MARY_NALIAKA_41_PNEUMONIA_MOMBASA__C0002.MP4MED-OFFLINE · MARY-2Mary N. · GRP-WEST`, 'MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4MED-1 · JANE-4Jane W. · GRP-EAST', 'PETER-3.MP4MED-3 · PETER-3Peter K. · GRP-EAST']);

    const first = within(rows[0]).getAllByRole('cell');
    expect(first[1]).toHaveTextContent('Mary Naliaka');
    expect(first[1]).toHaveTextContent('41 · Pneumonia · Mombasa');
    expect(first[2]).toHaveTextContent('2 · 07B');
    expect(first[3]).toHaveTextContent(relativeTime(ago(5)));
    expect(first[4]).toHaveTextContent(say('watching.offline'));
    expect(first[4]).toHaveTextContent(say('standingPill.flagged'));

    // Six columns, so that the list fits a screen of 1440 with its Open in view (found in a browser)
    expect(within(rows[0]).getAllByRole('cell')).toHaveLength(6);
    const second = within(rows[1]).getAllByRole('cell');
    expect(second[4]).toHaveTextContent(say('standingPill.issuesOne'));
    expect(second[4]).not.toHaveTextContent(say('watching.offline'));
    expect(within(rows[2]).getAllByRole('cell')[4]).toHaveTextContent(say('standingPill.toName'));
    noRawWords();
  });

  it('a clip kept without a name and one set aside are said so: both are decided, and not still to name', async () => {
    searchServer({ onRequest: (call) => (call.url === '/media/search' ? (config) => answer(config, 200, answerOf({
      clips: [clipOf({ media_id: 'MED-K', named: false, naming: 'kept_unnamed' }), clipOf({ media_id: 'MED-S', named: false, naming: 'set_aside' }), clipOf({ media_id: 'MED-P', named: false, naming: 'to_name' })], total: 3,
    })) : null) });
    open();

    const table = await screen.findByRole('table');
    const pills = within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[4].textContent);

    expect(pills).toEqual([say('standingPill.keptUnnamed'), say('standingPill.setAside'), say('standingPill.toName')]);
    noRawWords();
  });

  it('the card asks the server for what was typed, the address carries the search, and Clear empties both', async () => {
    const { to } = searchServer();
    open();

    await screen.findByRole('table');
    expect(screen.queryByLabelText(say('card.age.label'))).not.toBeInTheDocument();

    type(say('card.find.label'), 'mary');
    type(say('card.condition.label'), 'asthma');
    fireEvent.change(screen.getByLabelText(say('card.issue.label')), { target: { value: 'open' } });
    fireEvent.click(screen.getByRole('button', { name: say('card.more') }));
    type(say('card.age.label'), '34');
    fireEvent.click(screen.getByRole('button', { name: say('card.search') }));

    await waitFor(() => expect(to('/media/search')).toHaveLength(2));
    expect(to('/media/search')[1].params).toEqual({ event_id: MEETING.id, q: 'mary', condition: 'asthma', issue: 'open', age: '34', per_page: 50 });
    expect(screen.getByTestId('address')).toHaveTextContent('?q=mary&condition=asthma&issue=open&age=34');

    fireEvent.click(screen.getByRole('button', { name: say('card.clear') }));

    await waitFor(() => expect(to('/media/search')).toHaveLength(3));
    expect(to('/media/search')[2].params).toEqual({ event_id: MEETING.id, per_page: 50 });
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);
    expect(screen.getByLabelText(say('card.find.label'))).toHaveValue('');
    expect(screen.queryByLabelText(say('card.age.label'))).not.toBeInTheDocument();
    noRawWords();
  });

  it('the address carries a search, so that one kept or shared is found again', async () => {
    const { to } = searchServer();
    open(`/search?q=wanjiku&region=Nairobi&event=${OLDER.id}`);

    await screen.findByRole('table');
    expect(to('/media/search')[0].params).toEqual({ event_id: OLDER.id, q: 'wanjiku', region: 'Nairobi', per_page: 50 });
    expect(screen.getByLabelText(say('card.find.label'))).toHaveValue('wanjiku');
    expect(screen.getByLabelText(say('meeting.label'))).toHaveValue(String(OLDER.id));
    expect(screen.getByRole('button', { name: say('card.more') })).toHaveAttribute('aria-expanded', 'false');
  });

  it('Next and Previous turn the page for real', async () => {
    let page = 1;
    const { to } = searchServer({ onRequest: (call) => (call.url === '/media/search' ? (config) => { page = Number(call.params.page || 1); return answer(config, 200, answerOf({ page, pages: 3, total: 130 })); } : null) });
    open();

    await screen.findByRole('table');
    expect(screen.getByText(say('results.page', { page: 1, pages: 3 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('results.previous') })).toBeDisabled();

    // Until 30 December 2026 Next asked for the page before again: it read the filters from before the turn
    fireEvent.click(screen.getByRole('button', { name: say('results.next') }));

    expect(await screen.findByText(say('results.page', { page: 2, pages: 3 }))).toBeInTheDocument();
    expect(to('/media/search')[1].params).toMatchObject({ page: '2', event_id: MEETING.id });

    fireEvent.click(screen.getByRole('button', { name: say('results.next') }));
    expect(await screen.findByText(say('results.page', { page: 3, pages: 3 }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('results.next') })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: say('results.previous') }));
    expect(await screen.findByText(say('results.page', { page: 2, pages: 3 }))).toBeInTheDocument();
  });

  it('another meeting is asked for, and every meeting’s only by whoever runs the meeting', async () => {
    const { to } = searchServer();
    open();

    await screen.findByRole('table');
    expect(screen.queryByRole('option', { name: say('meeting.every') })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: String(OLDER.id) } });
    await waitFor(() => expect(to('/media/search')[1].params.event_id).toBe(OLDER.id));
    cleanup();

    const admin = searchServer({ user: ADMIN });
    open();

    await screen.findByRole('table');
    expect(screen.getByRole('option', { name: say('meeting.every') })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(say('meeting.label')), { target: { value: 'every' } });

    await waitFor(() => expect(admin.to('/media/search').at(-1).params).toEqual({ per_page: 50 }));
    expect(screen.getByTestId('address')).toHaveTextContent('?event=every');
  });

  it('a clip opened from a row is watched, and says whose it is and where it stands', async () => {
    const { to } = searchServer();
    open();

    await screen.findByRole('table');
    expect(to('/media/MED-1')).toHaveLength(0);
    const shown = await openClip('MED-1');

    expect(shown).toHaveTextContent('MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4');
    await waitFor(() => expect(document.querySelector('video')).toBeInTheDocument());
    expect(to('/media/MED-1')).toHaveLength(1);
    expect(to('/media/search')).toHaveLength(1), 'opening a clip does not ask the search again, so the list stays under the dialog';
    expect(to('/media/MED-1/playback-source')).toHaveLength(1);
    expect(shown).toHaveTextContent('MED-1 · JANE-4');
    expect(shown).toHaveTextContent('4 · 14A');
    expect(shown).toHaveTextContent('Jane W. · GRP-EAST');
    expect(shown).toHaveTextContent(MEETING.name);
    expect(shown).toHaveTextContent(relativeTime(ago(12)));
    expect(shown).toHaveTextContent('1.0 MB');
    expect(shown).toHaveTextContent('Mary Wanjiku');
    expect(shown).toHaveTextContent('34 years · Asthma · Nairobi');
    expect(within(shown).getByText(say('clip.naming.named'))).toBeInTheDocument();
    expect(within(shown).getByText(say('clip.onServer'))).toBeInTheDocument();
    expect(within(shown).getByText(say('clip.notOnDisk'))).toBeInTheDocument();
    expect(within(shown).getByText('No sound')).toBeInTheDocument();
    expect(within(shown).getByText('High')).toBeInTheDocument();
    expect(within(shown).getByText('Open', { selector: 'span' })).toBeInTheDocument();
    expect(shown).toHaveTextContent(say('clip.reportedBy', { name: 'Sam QA', when: relativeTime(ago(4)) }));

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('table')).toBeInTheDocument();
    noRawWords();
  });

  it('a clip named in the address is opened at once, as Quality control opens one, and a code that is not theirs says so', async () => {
    const { to } = searchServer({ onRequest: (call) => (call.url === '/media/MED-NOPE' ? (config) => refuse(config, 404, { error: 'Not found' }) : null) });
    const view = open('/search?clip=MED-1');

    const shown = await screen.findByRole('dialog');
    expect(shown).toHaveTextContent('MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4');
    expect(to('/media/MED-1')).toHaveLength(1);
    view.unmount();

    open('/search?clip=MED-NOPE');
    expect(await screen.findByRole('alert')).toHaveTextContent(say('clipNone'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a step taken the moment a clip opens from the address is kept: nothing resets the dialog after its first render', async () => {
    const { to } = searchServer();

    // As the healing cases' dialog did (run 52827095859): the dialog reset its form in an effect, which runs after the
    // first render, and a click in between had its form wiped. The click here comes the moment the dialog is in the page
    const opened = dialogAtOnce();

    open('/search?clip=MED-1');
    await opened;

    const shown = screen.getByRole('dialog');

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.report') }));

    expect(shown).toHaveTextContent(say('clip.reportTitle'));
    expect(to('/issues/report')).toHaveLength(0);
  });

  it('an issue is reported from the clip, and the clip then lists it', async () => {
    let clip = oneClip();
    const { to } = searchServer({ onRequest: (call) => (call.url === '/issues/report' ? (config) => {
      const made = { issue_id: 'ISS-NEW1', type: call.body.type, severity: call.body.severity, status: 'open', description: call.body.description, reported_by: SAM, reported_at: NOW };
      clip = { ...clip, issues: { open: 2, list: [made, ...clip.issues.list] } };
      return answer(config, 201, { status: 'reported', issue_id: made.issue_id, issue: made });
    } : call.url === '/media/MED-1' ? (config) => answer(config, 200, { clip }) : null) });
    open();

    await screen.findByRole('table');
    const shown = await openClip();

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.report') }));
    expect(shown).toHaveTextContent(say('clip.reportTitle'));

    fireEvent.change(within(shown).getByLabelText(say('clip.typeLabel')), { target: { value: 'no_audio' } });
    fireEvent.change(within(shown).getByLabelText(say('clip.severityLabel')), { target: { value: 'high' } });
    fireEvent.change(within(shown).getByLabelText(say('clip.saidLabel')), { target: { value: 'No sound after the second minute.' } });
    fireEvent.click(within(shown).getByRole('button', { name: say('clip.doReport') }));

    expect(await screen.findByText(say('clip.reported', { code: 'ISS-NEW1' }))).toBeInTheDocument();
    expect(to('/issues/report')).toHaveLength(1);
    expect(to('/issues/report')[0].body).toEqual({ media_id: 'MED-1', type: 'no_audio', severity: 'high', description: 'No sound after the second minute.' });
    await within(shown).findByText('No sound after the second minute.');
    expect(within(shown).getByText(say('clip.openIssues'))).toBeInTheDocument();
    noRawWords();
  });

  it('Open in Issues goes to the issue', async () => {
    searchServer();
    open();

    await screen.findByRole('table');
    const shown = await openClip();

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.openIssues') }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Issues' })).toBeInTheDocument();
  });

  it('a clip is flagged for Broadcast and unflagged, and a refusal is said in the words of that page', async () => {
    const { to } = searchServer({ onRequest: (call) => (call.url === '/clips/MED-1/flag' && call.method === 'post' ? (config) => answer(config, 200, { ok: true }) : call.url === '/clips/MED-1/flag' && call.method === 'delete' ? (config) => answer(config, 200, { ok: true }) : null) });
    open();

    await screen.findByRole('table');
    let shown = await openClip();

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.flag') }));

    expect(await screen.findByText(say('clip.flagged'))).toBeInTheDocument();
    expect(within(shown).getByRole('button', { name: say('clip.unflag') })).toBeInTheDocument();
    expect(within(shown).getByText(say('standingPill.flagged'))).toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.unflag') }));

    expect(await screen.findByText(say('clip.unflagged'))).toBeInTheDocument();
    expect(to('/clips/MED-1/flag').map((call) => call.method)).toEqual(['post', 'delete']);
    expect(within(shown).queryByText(say('standingPill.flagged'))).not.toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    cleanup();

    searchServer({ onRequest: (call) => (call.url === '/clips/MED-1/flag' ? (config) => refuse(config, 409, { error: 'consent_no', message: 'The person in this clip did not agree to be filmed.' }) : null) });
    open();

    await screen.findByRole('table');
    shown = await openClip();
    fireEvent.click(within(shown).getByRole('button', { name: say('clip.flag') }));

    expect(await within(shown).findByRole('alert')).toHaveTextContent('The person in this clip did not agree to be filmed.');
    expect(screen.queryByText(say('clip.flagged'))).not.toBeInTheDocument();
  });

  it('the link to the preview is copied when the server gave one, and is not offered when it gave none', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    searchServer();
    open();

    await screen.findByRole('table');
    const shown = await openClip();

    fireEvent.click(await within(shown).findByRole('button', { name: say('clip.copyLink') }));

    expect(await screen.findByText(say('clip.linkCopied'))).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('http://localhost/api/clips/MED-1/file/proxy?sig=x');

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    cleanup();

    searchServer({ onRequest: (call) => (call.url === '/media/MED-1/playback-source' ? (config) => answer(config, 200, { source: { type: 'preparing', label: 'The preview is being made', url: null, available: false } }) : null) });
    open();

    await screen.findByRole('table');
    const waiting = await openClip();

    await within(waiting).findByText('The preview is being made');
    expect(within(waiting).queryByRole('button', { name: say('clip.copyLink') })).not.toBeInTheDocument();
  });

  it('taking a clip out is whoever runs the meeting’s, through the link the server signs; a clip not on the server offers none', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let clip = oneClip();
    searchServer({ user: ADMIN, onRequest: (call) => (call.url === '/clips/MED-1/download-url' ? (config) => answer(config, 200, { media_id: 'MED-1', url: 'http://localhost/api/clips/MED-1/file/original?sig=y', expires_at: NOW, filename: clip.file, size_bytes: 1_048_576, sha256: 'abc' }) : call.url === '/media/MED-1' ? (config) => answer(config, 200, { clip }) : null) });
    open();

    await screen.findByRole('table');
    let shown = await openClip();

    fireEvent.click(within(shown).getByRole('button', { name: say('clip.download') }));

    expect(await screen.findByText(say('clip.downloadStarted', { file: clip.file }))).toBeInTheDocument();
    expect(click).toHaveBeenCalled();
    expect(click.mock.instances[0]).toHaveAttribute('href', 'http://localhost/api/clips/MED-1/file/original?sig=y');
    expect(click.mock.instances[0]).toHaveAttribute('download', clip.file);

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    clip = oneClip({ on_server: false, watching: 'offline' });

    await screen.findByRole('table');
    shown = await openClip();
    await within(shown).findByText(say('clip.notOnServer'));
    expect(within(shown).queryByRole('button', { name: say('clip.download') })).not.toBeInTheDocument();
    cleanup();

    searchServer({ user: QA });
    open();

    await screen.findByRole('table');
    shown = await openClip();
    await waitFor(() => expect(within(shown).getByRole('button', { name: say('clip.report') })).toBeInTheDocument());
    expect(within(shown).queryByRole('button', { name: say('clip.download') })).not.toBeInTheDocument();
  });

  it('a group leader reads no value of a person, in the list or in the clip', async () => {
    const hidden = { ...clipOf(), person: null };
    searchServer({ onRequest: (call) => (call.url === '/media/search' ? (config) => answer(config, 200, answerOf({ clips: [hidden], person: false })) : call.url === '/media/MED-2' ? (config) => answer(config, 200, { clip: { ...hidden, meeting: MEETING } }) : null) });
    open();

    await screen.findByRole('table');
    expect(within(rowOf('MED-2')).getAllByRole('cell')[1]).toHaveTextContent(say('results.person'));
    expect(screen.queryByText('Mary Wanjiku')).not.toBeInTheDocument();

    const shown = await openClip('MED-2');
    expect(shown).toHaveTextContent(say('results.person'));
    expect(shown).not.toHaveTextContent('34 years');
  });

  it('an answer that does not come says so and offers to try again; without a meeting the page says so', async () => {
    let down = true;
    const { to } = searchServer({ onRequest: (call) => (call.url === '/media/search' && down ? (config) => refuse(config, 503, {}) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    down = false;
    fireEvent.click(screen.getByRole('button', { name: say('retry') }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(to('/media/search')).toHaveLength(2);
    cleanup();

    searchServer({ onRequest: (call) => (call.url === '/events' ? (config) => answer(config, 200, { data: [] }) : null) });
    open();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
    noRawWords();
  });
});

describe('Search, as the person types', () => {
  it('the words are asked a quarter of a second after the typing stops, from two letters, and the address is replaced rather than added to', async () => {
    const { to } = searchServer();
    open();

    await screen.findByRole('table', { name: say('results.caption') });
    expect(to('/media/search')).toHaveLength(1);
    expect(screen.getByText(say('card.find.help'))).toBeInTheDocument();

    // One letter is no search: said under the field, nothing asked and the address left as it is
    type(say('card.find.label'), 'w');
    expect(screen.getByText(say('card.find.tooShort'))).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(to('/media/search')).toHaveLength(1);
    expect(screen.getByTestId('address')).toHaveTextContent('');

    // Two letters: asked a quarter of a second later, and the address is replaced rather than added to, so the
    // way back is not a letter at a time: after two more words were asked, going back stays on the words
    type(say('card.find.label'), 'wa');
    expect(screen.queryByText(say('card.find.tooShort'))).not.toBeInTheDocument();
    await waitFor(() => expect(to('/media/search').at(-1).params).toMatchObject({ q: 'wa' }));
    expect(screen.getByTestId('address')).toHaveTextContent('?q=wa');

    type(say('card.find.label'), 'wanj');
    await waitFor(() => expect(to('/media/search').at(-1).params).toMatchObject({ q: 'wanj' }));
    expect(to('/media/search')).toHaveLength(3);
    expect(screen.getByTestId('address')).toHaveTextContent('?q=wanj');

    fireEvent.click(screen.getByRole('button', { name: 'go back' }));
    expect(screen.getByTestId('address')).toHaveTextContent('?q=wanj');
    expect(to('/media/search')).toHaveLength(3);

    // The spacing typed is kept while the address has the words trimmed
    type(say('card.find.label'), 'wanj ');
    expect(screen.getByLabelText(say('card.find.label'))).toHaveValue('wanj ');
    expect(to('/media/search')).toHaveLength(3);
    expect(screen.getByTestId('address')).toHaveTextContent('?q=wanj');

    // Clearing the words takes the search away
    type(say('card.find.label'), '');
    await waitFor(() => expect(to('/media/search').at(-1).params.q).toBeUndefined());
    expect(screen.getByTestId('address')).toHaveTextContent('');
    expect(to('/media/search').at(-1).params.page).toBeUndefined();
  });

  it('what was found stays on screen while the next answer is on its way', async () => {
    let reads = 0;
    const { to } = searchServer({ onRequest: (call) => {
      if (call.url !== '/media/search' || (reads += 1) === 1) return null;

      return async (config) => {
        await new Promise((resolve) => setTimeout(resolve, 300));

        return answer(config, 200, answerOf({ clips: [CLIPS[2]], total: 1 }));
      };
    } });
    open('/search?q=wan');

    const table = await screen.findByRole('table', { name: say('results.caption') });
    expect(within(table).getAllByRole('row')).toHaveLength(4);

    type(say('card.find.label'), 'wanj');
    await waitFor(() => expect(to('/media/search').at(-1).params).toMatchObject({ q: 'wanj' }));

    // Asked and not yet answered: the rows are still there, and the list says it is waiting
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(table.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true');

    await waitFor(() => expect(within(screen.getByRole('table', { name: say('results.caption') })).getAllByRole('row')).toHaveLength(2));
    expect(screen.getByRole('table', { name: say('results.caption') }).closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false');
  });

  it('a near match is said in words, the words are marked where they are found, and the arrows walk from the words to the clips', async () => {
    searchServer({ onRequest: (call) => (call.url === '/media/search' && call.params.q
      ? (config) => answer(config, 200, answerOf({ near: true, clips: [CLIPS[1], CLIPS[0]], total: 2 }))
      : null) });
    open('/search?q=wanj');

    // The address carries the words from the start, so the page is asked with them
    const table = await screen.findByRole('table', { name: say('results.caption') });
    await waitFor(() => expect(screen.getByText(say('results.near'))).toBeInTheDocument());
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    // The word is marked where it is found, whatever its case: in the file's name and in the person's; the other clip has it not
    expect([...table.querySelectorAll('mark')].map((one) => one.textContent)).toEqual(['WANJ', 'Wanj']);
    expect(within(rowOf('MED-1')).getAllByText(/wanj/i)).toHaveLength(2);

    const find = screen.getByLabelText(say('card.find.label'));
    const opens = () => within(screen.getByRole('table', { name: say('results.caption') })).getAllByRole('button', { name: say('columns.action') });

    find.focus();
    fireEvent.keyDown(find, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(opens()[0]);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(opens()[1]);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(opens()[1], 'the last clip is as far as the arrows go');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(opens()[0]);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(document.activeElement).toBe(find);
    noRawWords();
  });
});
