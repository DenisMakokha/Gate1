import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api, server } from '../../services/api';
import { dialogAtOnce } from '../../test/auth';
import healing from '../../messages/healing';
import search from '../../messages/search';
import { words } from '../../messages';
import HealingCases from '../healing/HealingCases';

const say = words(healing);
const saySearch = words(search);
const NOW = '2026-12-30T11:02:12.000000Z';
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

const ofRole = (role) => ({ id: 1, name: 'Ada Admin', email: 'ada@example.com', roles: [role], is_active: true });
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: '2026-12-27T00:00:00.000000Z' };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };
const GROUPS = [
  { id: 1, group_code: 'GRP-EAST', name: 'Nairobi East' },
  { id: 2, group_code: 'GRP-WEST', name: 'Coast' },
];

/** Cases as the server describes them (backend/tests/Feature/HealingCases/HealingCaseListTest.php makes the same meeting) */
const caseOf = (over = {}) => ({
  id: 11, case_id: 'HC-MARY0001', event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, group: { id: 1, group_code: 'GRP-EAST', name: 'Nairobi East' },
  person: { name: 'Mary Wanjiku', age: 34, condition: 'Asthma', region: 'Nairobi' }, description: 'Healed of asthma', healing_date: '2027-01-05', status: 'pending', verification: null, published_at: null,
  before: { media_id: 'MED-BEFORE1', file: 'MARY_BEFORE.MP4' }, after: { media_id: 'MED-AFTER01', file: 'MARY_AFTER.MP4' }, recorded_at: ago(3), updated_at: ago(3), ...over,
});
const seedCases = () => [
  caseOf(),
  caseOf({ id: 12, case_id: 'HC-JOHN0002', group: { id: 2, group_code: 'GRP-WEST', name: 'Coast' }, person: { name: 'John Doe', age: null, condition: null, region: null }, description: null, healing_date: '2027-01-03', status: 'verified', verification: { by: { id: 5, name: 'Ada Admin' }, at: ago(2), notes: 'Watched both clips', finding: 'confirmed' }, before: null, after: null }),
  caseOf({ id: 13, case_id: 'HC-ADA00003', group: null, person: { name: 'Ada Lovelace', age: 41, condition: 'Pneumonia', region: 'Mombasa' }, healing_date: null, status: 'pending', verification: { by: { id: 5, name: 'Ada Admin' }, at: ago(1), notes: 'The after clip shows someone else', finding: 'not_confirmed' }, before: null, after: null }),
  caseOf({ id: 14, case_id: 'HC-FAITH004', status: 'published', verification: { by: { id: 5, name: 'Ada Admin' }, at: ago(30), notes: null, finding: 'confirmed' }, published_at: ago(20) }),
];

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page: the meetings, the groups, the cases and what may be done to one; `onRequest` may take an answer over */
function healingServer({ user = ofRole('admin'), onRequest, cases = seedCases() } = {}) {
  const asked = [];
  let store = cases;

  const respond = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params || {}, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events') return answer(config, 200, { data: [MEETING, OLDER] });
    if (config.url === '/groups') return answer(config, 200, { data: GROUPS });

    if (config.url === '/healing-cases' && config.method === 'get') {
      const p = call.params;
      const list = store.filter((one) => (!p.status || p.status === 'all' || one.status === p.status)
        && (!p.q || one.person.name.toLowerCase().includes(String(p.q).toLowerCase()) || one.case_id.toLowerCase().includes(String(p.q).toLowerCase()))
        && (!p.group_id || one.group?.id === Number(p.group_id)));
      const page = Number(p.page ?? 1);
      const perPage = Number(p.per_page ?? 20);

      return answer(config, 200, {
        event_id: p.event_id, cases: list.slice((page - 1) * perPage, page * perPage), counts: { all: store.length, pending: store.filter((one) => one.status === 'pending').length, verified: store.filter((one) => one.status === 'verified').length, published: store.filter((one) => one.status === 'published').length },
        page, per_page: perPage, pages: Math.ceil(list.length / perPage), total: list.length, generated_at: NOW,
      });
    }

    const one = /^\/healing-cases\/(\d+)$/.exec(config.url);
    const step = /^\/healing-cases\/(\d+)\/(verify|publish)$/.exec(config.url);

    if (one && config.method === 'get') {
      const found = store.find((c) => c.id === Number(one[1]));
      return found ? answer(config, 200, { case: found }) : refuse(config, 404, { message: 'Not found' });
    }

    if (step && config.method === 'post') {
      const found = store.find((c) => c.id === Number(step[1]));
      const next = step[2] === 'publish'
        ? { ...found, status: 'published', published_at: NOW }
        : { ...found, status: call.body.verification_status === 'confirmed' ? 'verified' : 'pending', published_at: call.body.verification_status === 'confirmed' ? found.published_at : null, verification: { by: { id: 1, name: 'Ada Admin' }, at: NOW, notes: call.body.verification_notes ?? null, finding: call.body.verification_status } };
      store = store.map((c) => (c.id === found.id ? next : c));

      return answer(config, 200, { message: 'ok', case: next });
    }

    if (one && config.method === 'put') {
      const found = store.find((c) => c.id === Number(one[1]));
      const next = { ...found, description: call.body.description ?? found.description, person: { ...found.person, condition: call.body.condition ?? found.person.condition } };
      store = store.map((c) => (c.id === found.id ? next : c));

      return answer(config, 200, { message: 'ok', case: next });
    }

    if (one && config.method === 'delete') {
      store = store.filter((c) => c.id !== Number(one[1]));

      return answer(config, 200, { message: 'deleted' });
    }

    if (config.url === '/healing-cases' && config.method === 'post') {
      const made = caseOf({ id: 15, case_id: 'HC-NEW000005', group: call.body.group_id ? GROUPS.find((g) => g.id === Number(call.body.group_id)) : null, person: { name: call.body.person_name, age: call.body.age, condition: call.body.condition, region: call.body.region }, description: call.body.description, healing_date: call.body.healing_date, before: call.body.before_clip ? { media_id: call.body.before_clip, file: 'BEFORE.MP4' } : null });
      store = [...store, made];

      return answer(config, 201, { message: 'created', case: made });
    }

    if (/^\/media\/MED-[A-Z0-9]+\/playback-source$/.test(config.url)) return answer(config, 200, { source: { type: 'server_proxy', label: 'Preview from the server', url: 'http://localhost/api/clips/x/file/proxy?sig=x', available: true } });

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

const open = (url = '/healing-cases') => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <ToastProvider>
        <Address />
        <Routes>
          <Route path="/healing-cases" element={<HealingCases />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/ (?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);
const tab = (name) => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Healing cases', () => {
  it('lists one meeting’s cases by standing with the counts whole, and each case said as the page needs', async () => {
    const { to } = healingServer();
    open();

    const table = await screen.findByRole('table');
    const counted = screen.getByRole('region', { name: say('numbers') });

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(to('/healing-cases')).toHaveLength(1);
    expect(to('/healing-cases')[0].params).toEqual({ event_id: MEETING.id, per_page: 50 });

    for (const [word, value] of [[say('count.all'), '4'], [say('count.pending'), '2'], [say('count.verified'), '1'], [say('count.published'), '1']]) {
      expect(within(counted).getByText(word).parentElement, `${word} is ${value}`).toHaveTextContent(value);
    }
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(tab(say('tabs.pending'))).toHaveTextContent('2');

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent('HC-MARY0001');
    expect(rows[0]).toHaveTextContent('Mary Wanjiku');
    expect(rows[0]).toHaveTextContent('34 years · Asthma · Nairobi');
    expect(rows[1]).toHaveTextContent('John Doe');
    expect(rows[2]).toHaveTextContent(say('noGroup'));
    expect(within(rows[2]).getAllByRole('cell')[4]).toHaveTextContent(say('standing.pending'));
    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: say('record') })).toBeInTheDocument();
    noRawWords();
  });

  it('a tab, a search and a group narrow the list, and the address carries them', async () => {
    const { to } = healingServer();
    open();

    await screen.findByRole('table');

    fireEvent.click(tab(say('tabs.pending')));
    await waitFor(() => expect(to('/healing-cases')[1].params).toEqual({ event_id: MEETING.id, per_page: 50, status: 'pending' }));
    expect(screen.getByTestId('address')).toHaveTextContent('?status=pending');

    fireEvent.change(screen.getByLabelText(say('card.find.label')), { target: { value: 'ada' } });
    fireEvent.click(screen.getByRole('button', { name: say('card.search') }));
    await waitFor(() => expect(to('/healing-cases')[2].params).toEqual({ event_id: MEETING.id, per_page: 50, status: 'pending', q: 'ada' }));

    fireEvent.change(screen.getByLabelText(say('card.group.label')), { target: { value: '1' } });
    await waitFor(() => expect(to('/healing-cases')[3].params).toEqual({ event_id: MEETING.id, per_page: 50, status: 'pending', q: 'ada', group_id: 1 }));

    fireEvent.click(screen.getByRole('button', { name: say('card.clear') }));
    await waitFor(() => expect(to('/healing-cases')[4].params).toEqual({ event_id: MEETING.id, per_page: 50, status: 'pending' }));
  });

  it('an administrator opens a case, watches its clips, records a finding, and publishes it', async () => {
    const { to } = healingServer();
    open();

    await screen.findByRole('table');
    fireEvent.click(within(screen.getByRole('row', { name: /HC-MARY0001/ })).getByRole('button', { name: say('columns.action') }));

    const shown = await screen.findByRole('dialog');
    expect(to('/healing-cases/11')).toHaveLength(1);
    expect(shown).toHaveTextContent('Healed of asthma');
    expect(shown).toHaveTextContent('MARY_BEFORE.MP4');
    expect(shown).toHaveTextContent('GRP-EAST · Nairobi East');
    expect(within(shown).queryByRole('button', { name: say('detail.publish') })).not.toBeInTheDocument();

    fireEvent.click(within(shown).getAllByRole('button', { name: say('detail.watch') })[0]);
    await waitFor(() => expect(to('/media/MED-BEFORE1/playback-source')).toHaveLength(1));

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.review') }));
    fireEvent.change(screen.getByLabelText(say('detail.reviewFinding')), { target: { value: 'confirmed' } });
    fireEvent.change(screen.getByLabelText(say('detail.reviewNotes')), { target: { value: 'Watched both clips: her breathing is easy in the second' } });
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.doReview') }));

    await waitFor(() => expect(to('/healing-cases/11/verify')).toHaveLength(1));
    expect(to('/healing-cases/11/verify')[0].body).toEqual({ verification_status: 'confirmed', verification_notes: 'Watched both clips: her breathing is easy in the second' });
    await waitFor(() => expect(within(shown).getByRole('button', { name: say('detail.publish') })).toBeInTheDocument());
    expect(to('/healing-cases'), 'the list is read again after a step, quietly').toHaveLength(2);
    expect(screen.getByRole('table')).toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.publish') }));
    await waitFor(() => expect(to('/healing-cases/11/publish')).toHaveLength(1));
    await waitFor(() => expect(within(shown).getByText(say('detail.nothingToDo'))).toBeInTheDocument());
    expect(within(shown).queryByRole('button', { name: say('detail.review') })).not.toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);
  });

  it('a finding short of confirmed keeps the case to be looked at again, and the finding says who and what', async () => {
    const { to } = healingServer();
    open('/healing-cases?case=13');

    const shown = await screen.findByRole('dialog');
    expect(shown).toHaveTextContent(say('detail.findings.not_confirmed'));
    expect(shown).toHaveTextContent('The after clip shows someone else');
    expect(within(shown).getAllByText(say('detail.noClip'))).toHaveLength(2);

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.review') }));
    fireEvent.change(screen.getByLabelText(say('detail.reviewFinding')), { target: { value: 'partial' } });
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.doReview') }));

    await waitFor(() => expect(to('/healing-cases/13/verify')).toHaveLength(1));
    expect(to('/healing-cases/13/verify')[0].body).toEqual({ verification_status: 'partial', verification_notes: 'The after clip shows someone else' });
    expect(screen.getByTestId('address')).toHaveTextContent('?case=13');
  });

  it('a step taken the moment a case opens from the address is kept: nothing resets the dialog after its first render', async () => {
    const { to } = healingServer();

    // Found on CI (run 52827095859): the dialog reset its form in an effect keyed on the case, and that effect runs
    // after the first render; a click in between had its form wiped. The click here comes the moment the dialog is
    // in the page, before any effect of its first render could have run
    const opened = dialogAtOnce();

    open('/healing-cases?case=13');
    await opened;

    const shown = screen.getByRole('dialog');

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.review') }));

    expect(within(shown).getByLabelText(say('detail.reviewFinding'))).toBeInTheDocument();
    expect(to('/healing-cases/13/verify')).toHaveLength(0);
  });

  it('a leader of a group records a case with its clips, edits one and takes one out, and neither confirms nor publishes', async () => {
    const { to } = healingServer({ user: ofRole('group-leader') });
    open();

    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: say('record') }));

    const form = await screen.findByRole('dialog');
    fireEvent.change(within(form).getByLabelText(say('form.name')), { target: { value: 'Peter Kamau' } });
    fireEvent.change(within(form).getByLabelText(say('form.age')), { target: { value: '41' } });
    fireEvent.change(within(form).getByLabelText(say('form.condition')), { target: { value: 'Pneumonia' } });
    fireEvent.change(within(form).getByLabelText(say('form.region')), { target: { value: 'Mombasa' } });
    fireEvent.change(within(form).getByLabelText(say('form.healed')), { target: { value: '2027-01-04' } });
    fireEvent.change(within(form).getByLabelText(say('form.what')), { target: { value: 'Healed of pneumonia' } });
    fireEvent.change(within(form).getByLabelText(say('form.group')), { target: { value: '2' } });
    fireEvent.change(within(form).getByLabelText(say('form.before')), { target: { value: 'MED-BEFORE1' } });
    fireEvent.click(within(form).getByRole('button', { name: say('form.save') }));

    await waitFor(() => expect(to('/healing-cases')[1]).toMatchObject({ method: 'post' }));
    expect(to('/healing-cases')[1].body).toEqual({ group_id: 2, person_name: 'Peter Kamau', age: 41, condition: 'Pneumonia', region: 'Mombasa', healing_date: '2027-01-04', description: 'Healed of pneumonia', before_clip: 'MED-BEFORE1', after_clip: null, event_id: MEETING.id });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(5));

    // Open the new case: a leader edits it and may take it out, but neither confirms nor publishes
    fireEvent.click(within(screen.getByRole('row', { name: /HC-NEW000005/ })).getByRole('button', { name: say('columns.action') }));
    const shown = await screen.findByRole('dialog');
    expect(within(shown).queryByRole('button', { name: say('detail.review') })).not.toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.publish') })).not.toBeInTheDocument();

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.edit') }));
    fireEvent.change(screen.getByLabelText(say('form.what')), { target: { value: 'Healed, with a cough left' } });
    fireEvent.click(screen.getByRole('button', { name: say('form.saveEdit') }));
    await waitFor(() => expect(to('/healing-cases/15')).toHaveLength(2));
    expect(to('/healing-cases/15')[1]).toMatchObject({ method: 'put', body: { description: 'Healed, with a cough left', before_clip: 'MED-BEFORE1', person_name: 'Peter Kamau' } });
    await waitFor(() => expect(within(shown).getByText('Healed, with a cough left')).toBeInTheDocument());

    fireEvent.click(within(shown).getByRole('button', { name: say('detail.takeOut') }));
    expect(shown).toHaveTextContent(say('detail.takeOutText'));
    fireEvent.click(within(shown).getByRole('button', { name: say('detail.doTakeOut') }));
    await waitFor(() => expect(to('/healing-cases/15')).toHaveLength(3));
    expect(to('/healing-cases/15')[2]).toMatchObject({ method: 'delete' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('the coordinator records and edits but neither takes out, confirms nor publishes; a refusal is said in the server’s words', async () => {
    const { to } = healingServer({ user: ofRole('team-lead'), onRequest: (call) => (call.url === '/healing-cases' && call.method === 'post' ? (config) => refuse(config, 422, { error: 'clip_not_found', message: 'No clip has the code MED-NOTHERE.' }) : null) });
    open('/healing-cases?case=11');

    const shown = await screen.findByRole('dialog');
    expect(within(shown).getByRole('button', { name: say('detail.edit') })).toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.takeOut') })).not.toBeInTheDocument();
    expect(within(shown).queryByRole('button', { name: say('detail.review') })).not.toBeInTheDocument();
    fireEvent.click(within(shown).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: say('record') }));
    const form = await screen.findByRole('dialog');
    fireEvent.change(within(form).getByLabelText(say('form.name')), { target: { value: 'No one' } });
    fireEvent.change(within(form).getByLabelText(say('form.before')), { target: { value: 'MED-NOTHERE' } });
    fireEvent.click(within(form).getByRole('button', { name: say('form.save') }));

    expect(await within(form).findByRole('alert')).toHaveTextContent('No clip has the code MED-NOTHERE.');
    expect(form).toBeInTheDocument();
  });

  it('Next and Previous turn the page for real, and the meeting chosen is asked for', async () => {
    let page = 1;
    const { to } = healingServer({ onRequest: (call) => (call.url === '/healing-cases' ? (config) => { page = Number(call.params.page || 1); return answer(config, 200, { event_id: call.params.event_id, cases: seedCases(), counts: { all: 4, pending: 2, verified: 1, published: 1 }, page, per_page: 50, pages: 3, total: 130, generated_at: NOW }); } : null) });
    open('/healing-cases?event=6');

    await screen.findByRole('table');
    expect(to('/healing-cases')[0].params).toEqual({ event_id: 6, per_page: 50 });
    fireEvent.click(screen.getByRole('button', { name: say('results.next') }));
    expect(await screen.findByText(say('results.page', { page: 2, pages: 3 }))).toBeInTheDocument();
    expect(screen.getByTestId('address')).toHaveTextContent('?event=6&page=2');
  });

  it('reads itself again every half minute while on screen, and again when asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = healingServer();
    open();

    await screen.findByRole('table');
    expect(to('/healing-cases')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/healing-cases')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/healing-cases')).toHaveLength(3));
  });

  it('an answer that does not come says so and offers to try again; without a meeting the page says so; a case that is not there is said', async () => {
    let down = true;
    const { to } = healingServer({ onRequest: (call) => (call.url === '/healing-cases' && down ? (config) => refuse(config, 503, {}) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));

    down = false;
    fireEvent.click(screen.getByRole('button', { name: saySearch('retry') }));

    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(to('/healing-cases')).toHaveLength(2);
    cleanup();

    const quiet = healingServer({ onRequest: (call) => (call.url === '/events' ? (config) => answer(config, 200, { data: [] }) : null) });
    open();

    expect(await screen.findByText(saySearch('noMeeting.title'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('numbers') })).not.toBeInTheDocument();
    expect(quiet.to('/healing-cases')).toHaveLength(0);
    cleanup();

    healingServer({ onRequest: (call) => (/^\/healing-cases\/\d+$/.test(call.url) ? (config) => refuse(config, 404, {}) : null) });
    open('/healing-cases?case=99');

    expect(await screen.findByRole('alert')).toHaveTextContent(say('caseNone'));
    fireEvent.click(screen.getByRole('button', { name: say('detail.close') }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);
  });
});
