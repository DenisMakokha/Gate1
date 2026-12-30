import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api, server } from '../../services/api';
import storage from '../../messages/storage';
import backup from '../../messages/backup';
import search from '../../messages/search';
import { words } from '../../messages';
import StorageForecast from '../storage/StorageForecast';

const say = words(storage);
const sayBackup = words(backup);
const saySearch = words(search);
const NOW = '2026-12-30T11:02:12.000000Z';
const GB = 1024 ** 3;

const ADMIN = { id: 1, name: 'Ada Admin', email: 'ada@example.com', roles: ['admin'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', status: 'active', start_date: '2026-12-27T00:00:00.000000Z' };
const OLDER = { id: 6, code: 'NAIROBI-2026', name: 'Nairobi 2026', status: 'completed', start_date: '2026-12-01T00:00:00.000000Z' };

/** The answer as the server gives it (backend/tests/Feature/Storage/StorageForecastTest.php holds its shape) */
const answerOf = (over = {}) => ({
  event: { id: MEETING.id, code: MEETING.code, name: MEETING.name },
  brought_in: {
    clips: 412, bytes: 5400 * GB,
    by_day: [{ date: '2026-12-27', clips: 120, bytes: 1500 * GB }, { date: '2026-12-28', clips: 160, bytes: 2200 * GB }, { date: '2026-12-29', clips: 132, bytes: 1700 * GB }],
  },
  pace: { bytes_per_hour: 180 * GB, over_hours: 12.5 },
  server: { free_bytes: 2000 * GB, total_bytes: 4000 * GB, free_share: 0.5, hours_left: 36 },
  disks: [
    { id: 1, label: 'ARCHIVE-1', state: 'in_service', purpose: 'primary', capacity_bytes: 2000 * GB, used_bytes: 500 * GB, free_bytes: 1500 * GB, clips: 120, bytes: 1500 * GB, hours_left: 8.3 },
    { id: 2, label: 'ARCHIVE-2', state: 'in_service', purpose: 'secondary', capacity_bytes: 2000 * GB, used_bytes: 2000 * GB, free_bytes: 0, clips: 160, bytes: 2000 * GB, hours_left: 0 },
    { id: 3, label: 'ARCHIVE-3', state: 'unmarked', purpose: 'offsite', capacity_bytes: null, used_bytes: null, free_bytes: null, clips: 0, bytes: 0, hours_left: null },
    { id: 4, label: 'ARCHIVE-4', state: 'lost', purpose: 'primary', capacity_bytes: 2000 * GB, used_bytes: 900 * GB, free_bytes: 1100 * GB, clips: 0, bytes: 0, hours_left: null },
    { id: 5, label: 'OLD-1', state: 'retired', purpose: 'primary', capacity_bytes: 1000 * GB, used_bytes: 1000 * GB, free_bytes: 0, clips: 0, bytes: 0, hours_left: null },
  ],
  to_copy: { clips: 132, bytes: 1700 * GB },
  room: { free_bytes: 1500 * GB, enough: false, disks_needed: 1 },
  by_group: [
    { group_id: 1, group_code: 'GRP-EAST', name: 'Nairobi East', clips: 252, bytes: 3400 * GB, on_disk: 120, on_disk_bytes: 1500 * GB, editors: 2 },
    { group_id: null, group_code: null, name: null, clips: 160, bytes: 2000 * GB, on_disk: 160, on_disk_bytes: 2000 * GB, editors: 1 },
  ],
  by_editor: [
    { editor_id: 1, name: 'Jane Wanjiru', group_id: 1, group_code: 'GRP-EAST', group_name: 'Nairobi East', clips: 132, bytes: 1700 * GB, on_disk: 0, on_disk_bytes: 0 },
    { editor_id: 2, name: 'Peter Kamau', group_id: 1, group_code: 'GRP-EAST', group_name: 'Nairobi East', clips: 120, bytes: 1700 * GB, on_disk: 120, on_disk_bytes: 1700 * GB },
    { editor_id: 3, name: 'Mary Naliaka', group_id: null, group_code: null, group_name: null, clips: 160, bytes: 2000 * GB, on_disk: 160, on_disk_bytes: 2000 * GB },
  ],
  generated_at: NOW,
  ...over,
});

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the page: the meetings and the forecast; `onRequest` may take an answer over */
function storageServer({ user = ADMIN, onRequest, report = answerOf() } = {}) {
  const asked = [];

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, params: config.params || {}, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events') return answer(config, 200, { data: [MEETING, OLDER] });
    if (config.url === '/storage') return answer(config, 200, typeof report === 'function' ? report(call) : report);

    return answer(config, 200, {});
  };

  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });
  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  return { asked, to: (url) => asked.filter((call) => call.url === url) };
}

/** Where the page is, as the browser's address bar would show it */
const Address = () => <output data-testid="address">{useLocation().search}</output>;

const open = (url = '/storage-forecast') => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <ToastProvider>
        <Address />
        <Routes>
          <Route path="/storage-forecast" element={<StorageForecast />} />
        </Routes>
      </ToastProvider>
    </AuthProvider>
  </MemoryRouter>,
);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/ (?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);
const region = (name) => screen.getByRole('region', { name });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Storage forecast', () => {
  // Until 31 December 2026 the kit drew every one of these bars primary, whatever the page asked for
  it('a server with almost no room draws its bar red and a disk with little room amber, each still saying its size in words', async () => {
    const tight = [{ id: 1, label: 'ARCHIVE-1', state: 'in_service', purpose: 'primary', capacity_bytes: 2000 * GB, used_bytes: 1900 * GB, free_bytes: 100 * GB, clips: 120, bytes: 1900 * GB, hours_left: 0.3 }];
    storageServer({ report: answerOf({ server: { free_bytes: 100 * GB, total_bytes: 4000 * GB, free_share: 0.025, hours_left: 1 }, disks: tight, room: { free_bytes: 100 * GB, enough: false, disks_needed: 1 } }) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    const [serverBar, disksBar] = within(region(say('room.title'))).getAllByRole('progressbar');

    expect(serverBar.firstElementChild.className).toContain('bg-danger');
    expect(serverBar).toHaveAttribute('aria-valuetext', '3.8 TB of 3.9 TB');
    expect(disksBar.firstElementChild.className).toContain('bg-warning');
    expect(disksBar).toHaveAttribute('aria-valuetext', '1.9 TB of 2.0 TB');

    const room = within(within(region(say('disks.title'))).getByRole('table').querySelectorAll('tbody tr')[0]).getByRole('progressbar', { name: say('disks.room') });

    expect(room.firstElementChild.className).toContain('bg-warning');
    expect(room).toHaveAttribute('aria-valuetext', sayBackup('roomOf', { used: '1.9 TB', size: '2.0 TB' }));
  });

  it('says what the meeting brought in, the room on the server and on the disks, and whose footage it is', async () => {
    const { to } = storageServer();
    open();

    const counted = await screen.findByRole('region', { name: say('numbers') });

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(to('/storage')).toHaveLength(1);
    expect(to('/storage')[0].params).toEqual({ event_id: MEETING.id });
    expect(screen.getByTestId('address')).toHaveTextContent(/^$/);

    // The numbers: each value under its label
    for (const [label, value] of [
      [say('fact.broughtIn'), '5.3 TB'], [say('fact.pace'), '180.0 GB'], [say('fact.server'), '2.0 TB'], [say('fact.toCopy'), '1.7 TB'], [say('fact.room'), '1.5 TB'], [say('fact.inService'), '2'],
    ]) {
      expect(within(counted).getByText(label).parentElement, `${label} is ${value}`).toHaveTextContent(value);
    }
    expect(within(counted).getByText(say('fact.broughtInNoteMany', { clips: '412' }))).toBeInTheDocument();
    expect(within(counted).getByText(say('fact.paceHours', { hours: '12.5' }))).toBeInTheDocument();
    expect(within(counted).getByText(say('fact.roomShortOne'))).toBeInTheDocument();
    expect(within(counted).getByText([say('fact.inServiceLost', { lost: '1' }), say('fact.inServiceRetired', { retired: '1' }), say('fact.inServiceUnmarked', { unmarked: '1' })].join(' · '))).toBeInTheDocument();

    // The server and the room: bars with their sentences, and the shortfall said in words
    const room = region(say('room.title'));
    expect(within(room).getByText(say('room.serverFree', { free: '2.0 TB', size: '3.9 TB' }))).toBeInTheDocument();
    expect(within(room).getByText(say('room.serverHours', { hours: '36' }))).toBeInTheDocument();
    expect(within(room).getByText(say('room.disksFreeMany', { free: '1.5 TB', size: '3.9 TB', count: '2' }))).toBeInTheDocument();
    expect(within(room).getByText(say('room.leftMany', { size: '1.7 TB', clips: '132' }))).toBeInTheDocument();
    expect(within(room).getByRole('alert')).toHaveTextContent(say('room.shortOne'));
    expect(within(room).getAllByRole('progressbar')).toHaveLength(2);
    // Each bar tells a reader its size in words, never its bytes, and is grey while there is nothing to say
    const [serverBar, disksBar] = within(room).getAllByRole('progressbar');
    expect(serverBar).toHaveAttribute('aria-valuetext', '2.0 TB of 3.9 TB');
    expect(disksBar).toHaveAttribute('aria-valuetext', '2.4 TB of 3.9 TB');
    expect(serverBar.firstElementChild.className).toContain('bg-ink-secondary');

    // The disks: each with its standing, what is on it, its room and when it is full
    const disks = within(region(say('disks.title'))).getByRole('table');
    expect(within(disks).getAllByRole('row')).toHaveLength(6);
    const rows = within(disks).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText(say('disks.aboutHours', { hours: '8.3' }))).toBeInTheDocument();
    expect(within(rows[1]).getByText(say('disks.full'))).toBeInTheDocument();
    expect(within(rows[2]).getByText(sayBackup('states.unmarked'))).toBeInTheDocument();
    expect(within(rows[2]).getByText(say('disks.notWritten'))).toBeInTheDocument();
    expect(within(rows[3]).getByText(sayBackup('states.lost'))).toBeInTheDocument();
    expect(within(rows[4]).getByText(sayBackup('states.retired'))).toBeInTheDocument();
    expect(within(rows[0]).getByText(sayBackup('roomOf', { used: '500.0 GB', size: '2.0 TB' }))).toBeInTheDocument();

    // By day, by group and by editor: never a rank, by name and by code
    expect(within(region(say('byDay.title'))).getAllByRole('listitem')).toHaveLength(3);
    expect(within(region(say('byDay.title'))).getByText('2.1 TB')).toBeInTheDocument();
    const groups = within(region(say('byGroup.title'))).getByRole('table');
    expect(within(groups).getAllByRole('row')).toHaveLength(3);
    expect(within(groups).getByText(say('byGroup.noGroup'))).toBeInTheDocument();
    expect(within(groups).getByText(say('onDiskMany', { on: '120', clips: '252' }))).toBeInTheDocument();
    const editors = within(region(say('byEditor.title'))).getByRole('table');
    expect(within(editors).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual(['Jane Wanjiru', 'Peter Kamau', 'Mary Naliaka']);
    expect(within(editors).getByText(say('onDiskMany', { on: '120', clips: '120' }))).toBeInTheDocument();
    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    noRawWords();
  });

  it('says the room as it stands: enough, short by more than one disk, short with no size to count by, or nothing left to copy', async () => {
    const roomOf = (over) => ({ room: over, to_copy: { clips: 132, bytes: 1700 * GB } });

    storageServer({ report: answerOf(roomOf({ free_bytes: 3000 * GB, enough: true, disks_needed: 0 })) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(within(region(say('room.title'))).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(say('fact.roomEnough'))).toBeInTheDocument();
    cleanup();

    storageServer({ report: answerOf(roomOf({ free_bytes: 500 * GB, enough: false, disks_needed: 2 })) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(within(region(say('room.title'))).getByRole('alert')).toHaveTextContent(say('room.shortMany', { count: '2' }));
    expect(screen.getByText(say('fact.roomShortMany', { count: '2' }))).toBeInTheDocument();
    cleanup();

    storageServer({ report: answerOf(roomOf({ free_bytes: 0, enough: false, disks_needed: null })) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(within(region(say('room.title'))).getByRole('alert')).toHaveTextContent(say('room.shortUnsized'));
    expect(screen.getByText(say('fact.roomShortUnsized'))).toBeInTheDocument();
    cleanup();

    storageServer({ report: answerOf({ room: { free_bytes: 1500 * GB, enough: true, disks_needed: 0 }, to_copy: { clips: 0, bytes: 0 } }) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(within(region(say('room.title'))).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(say('room.leftNone'))).toBeInTheDocument();
    expect(screen.getByText(say('fact.toCopyNone'))).toBeInTheDocument();
  });

  it('says when the server’s room cannot be read, when no rate is known, and when no disk is in service', async () => {
    const disks = answerOf().disks.map((one) => ({ ...one, state: one.state === 'in_service' ? 'unmarked' : one.state }));
    storageServer({ report: answerOf({ server: { free_bytes: null, total_bytes: null, free_share: null, hours_left: null }, pace: { bytes_per_hour: 0, over_hours: 0 }, disks, room: { free_bytes: 0, enough: true, disks_needed: 0 } }) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    const room = region(say('room.title'));

    expect(within(room).getByText(say('room.serverUnknown'))).toBeInTheDocument();
    expect(within(room).getByText(say('room.disksNone'))).toBeInTheDocument();
    expect(within(room).queryAllByRole('progressbar')).toHaveLength(0);
    expect(screen.getByText(say('fact.serverUnknown'))).toBeInTheDocument();
    expect(screen.getByText(say('fact.paceNone'))).toBeInTheDocument();
    expect(screen.getByText([say('fact.inServiceLost', { lost: '1' }), say('fact.inServiceRetired', { retired: '1' }), say('fact.inServiceUnmarked', { unmarked: '3' })].join(' · '))).toBeInTheDocument();
    expect(within(within(region(say('disks.title'))).getAllByRole('row').slice(1)[0]).getByText(say('disks.notWritten'))).toBeInTheDocument();
    cleanup();

    storageServer({ report: answerOf({ server: { free_bytes: 100 * GB, total_bytes: 200 * GB, free_share: 0.5, hours_left: null }, pace: { bytes_per_hour: 10 * GB, over_hours: 0.5 } }) });
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(within(region(say('room.title'))).getByText(say('room.serverNoRate'))).toBeInTheDocument();
    expect(screen.getByText(say('fact.paceMinutes', { minutes: '30' }))).toBeInTheDocument();
  });

  it('carries the meeting in the address and asks for the one chosen', async () => {
    const { to } = storageServer();
    open('/storage-forecast?event=6');

    await screen.findByRole('region', { name: say('numbers') });
    expect(to('/storage')[0].params).toEqual({ event_id: 6 });

    fireEvent.change(screen.getByLabelText(saySearch('meeting.label')), { target: { value: String(MEETING.id) } });

    await waitFor(() => expect(to('/storage')[1].params).toEqual({ event_id: MEETING.id }));
    expect(screen.getByTestId('address')).toHaveTextContent('?event=7');
    expect(screen.queryByRole('option', { name: saySearch('meeting.every') })).not.toBeInTheDocument();
  });

  it('reads itself again every half minute while on screen, and again when asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = storageServer();
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(to('/storage')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/storage')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/storage')).toHaveLength(3));
  });

  it('an answer that does not come says so and offers to try again; without a meeting the page says so', async () => {
    let down = true;
    const { to } = storageServer({ onRequest: (call) => (call.url === '/storage' && down ? (config) => refuse(config, 503, {}) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));

    down = false;
    fireEvent.click(screen.getByRole('button', { name: saySearch('retry') }));

    expect(await screen.findByRole('region', { name: say('numbers') })).toBeInTheDocument();
    expect(to('/storage')).toHaveLength(2);
    cleanup();

    const quiet = storageServer({ onRequest: (call) => (call.url === '/events' ? (config) => answer(config, 200, { data: [] }) : null) });
    open();

    expect(await screen.findByText(saySearch('noMeeting.title'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('numbers') })).not.toBeInTheDocument();
    expect(quiet.to('/storage')).toHaveLength(0);
  });
});
