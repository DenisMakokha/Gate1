import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api, server } from '../../services/api';
import libraryWords from '../../messages/library';
import searchWords from '../../messages/search';
import { words } from '../../messages';
import Library from '../library/Library';

const say = words(libraryWords);
const saySearch = words(searchWords);
const NOW = '2026-12-30T11:02:12.000000Z';
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const ADMIN = { id: 1, name: 'Ada Admin', email: 'ada@example.com', roles: ['admin'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: '2026-12-27T00:00:00.000000Z' };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };

/** Clips as the server describes them (backend/tests/Feature/Media/MediaSearchTest.php makes the same meeting) */
const clipOf = (over = {}) => ({
  media_id: 'MED-1', clip_tag: 'JANE-4', file: 'MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4', camera_number: 4, card: '14A', editor: { id: 1, name: 'Jane W.' }, group: { id: 1, group_code: 'GRP-EAST', name: 'Nairobi East' },
  person: { full_name: 'Mary Wanjiku', age: 34, condition: 'Asthma', region: 'Nairobi', consent: 'yes' }, named: true, naming: 'named', on_server: true, removed: false, backed_up: true, flagged: false, consent_no: false, watching: 'ready',
  issues: { open: 0, list: [] }, brought_in: ago(12), size_bytes: 1_048_576, ...over,
});
const CLIPS = [
  clipOf({ media_id: 'MED-OFFLINE', clip_tag: 'MARY-2', file: 'MARY_NALIAKA_41_PNEUMONIA_MOMBASA__C0002.MP4', editor: { id: 3, name: 'Mary N.' }, group: { id: 2, group_code: 'GRP-WEST', name: 'Coast' }, person: { full_name: 'Mary Naliaka', age: 41, condition: 'Pneumonia', region: 'Mombasa', consent: 'unknown' }, on_server: false, backed_up: false, watching: 'offline', flagged: true, brought_in: ago(5) }),
  clipOf({ issues: { open: 1, list: [{ issue_id: 'ISS-9RT5', type: 'no_audio', severity: 'high', status: 'open', description: null, reported_by: { id: 5, name: 'Sam QA' }, reported_at: ago(4) }] } }),
  clipOf({ media_id: 'MED-REMOVED', file: 'GONE.MP4', named: false, naming: 'to_name', on_server: false, removed: true, backed_up: false, watching: 'removed', brought_in: ago(50) }),
];
const COUNTS = { all: 2, named: 2, to_name: 0, on_server: 1, backed_up: 1, open_issue: 1, flagged: 1, removed: 1 };

/** What the server answers for a standing: the clips that stand so, with the counts whole */
const answerOf = (params) => {
  const standing = params.standing ?? 'all';
  const list = standing === 'removed' ? CLIPS.filter((one) => one.removed) : CLIPS.filter((one) => !one.removed);

  return { event_id: Number(params.event_id ?? MEETING.id), clips: list, counts: COUNTS, person: true, page: 1, per_page: 50, pages: 1, total: list.length, generated_at: NOW };
};

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page: the meetings, the library and one clip; `onRequest` may take an answer over */
function libraryServer({ user = ADMIN, onRequest, clips = CLIPS } = {}) {
  const asked = [];

  const respond = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params || {}, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events/active') return answer(config, 200, { event: MEETING });
    if (config.url === '/events') return answer(config, 200, { data: [MEETING, OLDER] });
    if (config.url === '/media/search') {
      const params = call.params;

      return answer(config, 200, { ...answerOf({ standing: params.removed === '1' ? 'removed' : undefined }), event_id: Number(params.event_id ?? MEETING.id) });
    }
    if (config.url === '/media/MED-1') return answer(config, 200, { clip: { ...clips.find((one) => one.media_id === 'MED-1'), meeting: MEETING } });
    if (config.url === '/media/MED-1/playback-source') return answer(config, 200, { source: { type: 'server_proxy', label: 'Preview from the server', url: 'http://localhost/api/clips/MED-1/file/proxy?sig=x', available: true } });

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

const open = (url = '/media') => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <ToastProvider>
        <Address />
        <Routes>
          <Route path="/media" element={<Library />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);
const tab = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Media library', () => {
  it('counts the meeting’s clips by where they stand, whole, and lists them', async () => {
    const { to } = libraryServer();
    open();

    const table = await screen.findByRole('table');
    const counted = screen.getByRole('region', { name: say('numbers') });

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(to('/media/search')).toHaveLength(1);
    expect(to('/media/search')[0].params).toEqual({ event_id: MEETING.id, per_page: 50 });

    for (const [word, value] of [[say('count.all'), '2'], [say('count.named'), '2'], [say('count.onServer'), '1'], [say('count.backedUp'), '1'], [say('count.openIssue'), '1'], [say('count.flagged'), '1'], [say('count.toName'), '0'], [say('count.removed'), '1']]) {
      expect(within(counted).getByText(word).parentElement, `${word} is ${value}`).toHaveTextContent(value);
    }

    expect(tab(say('tabs.all'))).toHaveTextContent('2');
    expect(tab(say('tabs.all'))).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab')).toHaveLength(8);
    expect(tab(say('tabs.onServer'))).toHaveTextContent('1');
    expect(tab(say('tabs.removed'))).toHaveTextContent('1');

    // The removed are a list of their own: not among all the clips
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getAllByRole('cell')[4]).toHaveTextContent(saySearch('standingPill.flagged'));
    expect(within(rows[1]).getAllByRole('cell')[4]).toHaveTextContent(saySearch('standingPill.issuesOne'));
    expect(screen.queryByText(say('removedNote'))).not.toBeInTheDocument();
    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    noRawWords();
  });

  it('a tab asks for its standing and the address carries it; the removed say what they are', async () => {
    const { to } = libraryServer();
    open();

    await screen.findByRole('table');

    fireEvent.click(tab(say('tabs.onServer')));
    await waitFor(() => expect(to('/media/search')[1].params).toEqual({ event_id: MEETING.id, per_page: 50, on_server: '1' }));
    expect(screen.getByTestId('address')).toHaveTextContent('?standing=on_server');

    fireEvent.click(tab(say('tabs.toName')));
    await waitFor(() => expect(to('/media/search')[2].params).toEqual({ event_id: MEETING.id, per_page: 50, named: '0' }));

    fireEvent.click(tab(say('tabs.backedUp')));
    await waitFor(() => expect(to('/media/search')[3].params).toEqual({ event_id: MEETING.id, per_page: 50, backed_up: '1' }));

    fireEvent.click(tab(say('tabs.openIssue')));
    await waitFor(() => expect(to('/media/search')[4].params).toEqual({ event_id: MEETING.id, per_page: 50, issue: 'open' }));

    fireEvent.click(tab(say('tabs.removed')));
    await waitFor(() => expect(to('/media/search')[5].params).toEqual({ event_id: MEETING.id, per_page: 50, removed: '1' }));
    expect(screen.getByText(say('removedNote'))).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);

    fireEvent.click(tab(say('tabs.all')));
    await waitFor(() => expect(to('/media/search')[6].params).toEqual({ event_id: MEETING.id, per_page: 50 }));
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);
  });

  it('the address carries a standing and a search, so that one kept or shared is found again', async () => {
    const { to } = libraryServer();
    open('/media?standing=flagged&q=mary&event=6');

    await screen.findByRole('table');
    expect(to('/media/search')[0].params).toEqual({ event_id: 6, q: 'mary', per_page: 50, flagged: '1' });
    expect(tab(say('tabs.flagged'))).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText(say('find.label'))).toHaveValue('mary');

    fireEvent.click(screen.getByRole('button', { name: say('clear') }));
    await waitFor(() => expect(to('/media/search')[1].params).toEqual({ event_id: 6, per_page: 50, flagged: '1' }));
    expect(screen.getByLabelText(say('find.label'))).toHaveValue('');
    cleanup();

    const again = libraryServer();
    open();

    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText(say('find.label')), { target: { value: 'wanjiku' } });
    fireEvent.click(screen.getByRole('button', { name: saySearch('card.search') }));

    await waitFor(() => expect(again.to('/media/search')[1].params).toEqual({ event_id: MEETING.id, q: 'wanjiku', per_page: 50 }));
  });

  it('Next and Previous turn the page for real', async () => {
    let page = 1;
    libraryServer({ onRequest: (call) => (call.url === '/media/search' ? (config) => { page = Number(call.params.page || 1); return answer(config, 200, { ...answerOf({}), page, pages: 3, total: 130 }); } : null) });
    open();

    await screen.findByRole('table');
    expect(screen.getByRole('button', { name: say('previous') })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: say('next') }));

    expect(await screen.findByText(say('page', { page: 2, pages: 3 }))).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('?page=2');
    noRawWords();
  });

  it('a clip opened is the clip of Search and playback: watched, with its facts and what may be done', async () => {
    const { to } = libraryServer();
    open();

    await screen.findByRole('table');
    fireEvent.click(within(screen.getByRole('row', { name: /MED-1/ })).getByRole('button', { name: saySearch('columns.action') }));

    const shown = await screen.findByRole('dialog');

    expect(shown).toHaveTextContent('MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4');
    expect(to('/media/MED-1')).toHaveLength(1);
    expect(to('/media/search'), 'opening a clip does not ask the list again').toHaveLength(1);
    await waitFor(() => expect(within(shown).getByRole('button', { name: saySearch('clip.download') })).toBeInTheDocument());
    expect(within(shown).getByText(saySearch('clip.report'))).toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);
  });

  it('a clip named in the address is opened at once', async () => {
    const { to } = libraryServer();
    open('/media?standing=named&clip=MED-1');

    const shown = await screen.findByRole('dialog');
    expect(shown).toHaveTextContent('MARY_WANJIKU_34_ASTHMA_NAIROBI__5C4B3A21.MP4');
    expect(to('/media/MED-1')).toHaveLength(1);
  });

  it('reads itself again every half minute while on screen, and again when asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = libraryServer();
    open();

    await screen.findByRole('table');
    expect(to('/media/search')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/media/search')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/media/search')).toHaveLength(3));
  });

  it('an answer that does not come says so and offers to try again; without a meeting the page says so', async () => {
    let down = true;
    const { to } = libraryServer({ onRequest: (call) => (call.url === '/media/search' && down ? (config) => refuse(config, 503, {}) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(saySearch('loadFailed'));

    down = false;
    fireEvent.click(screen.getByRole('button', { name: saySearch('retry') }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(to('/media/search')).toHaveLength(2);
    cleanup();

    libraryServer({ onRequest: (call) => (call.url === '/events' ? (config) => answer(config, 200, { data: [] }) : null) });
    open();

    expect(await screen.findByText(saySearch('noMeeting.title'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('numbers') })).not.toBeInTheDocument();
  });
});
