import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider, absoluteTime } from '../../ui';
import { api, server } from '../../services/api';
import mydayWords from '../../messages/myday';
import { words } from '../../messages';
import { dayMoved, todayAsDay } from '../shifts/shared';
import MyDay from '../myday/MyDay';

const say = words(mydayWords);
const TODAY = todayAsDay();
const TOMORROW = dayMoved(TODAY, 1);
const NOW = '2026-12-30T11:02:12.000000Z';

const EDITOR = { id: 1, name: 'Jane W.', email: 'jane@example.com', roles: ['editor'], is_active: true };
const MEETING = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', start_date: TODAY };

/** Jane's day as the server counts it: the seed of backend/tests/Feature/Home/MyDayTest.php */
const dayOf = (over = {}) => ({
  meeting: MEETING,
  updated_at: NOW,
  counts: { loaded: 7, copying: 0, verified: 7, copy_failed: 1, renamed: 3, corrected: 0, discarded: 1, undecided: 2, sync_queued: 1, syncing: 0, on_nas: 1, sync_failed: 1, sync_stuck: 1, deleted_locally: 0, backlog_bytes: 5000 },
  card: { label: 'SD-014', minutes: 25, overdue: true },
  alerts: ['card_overdue', 'sync_stuck', 'copy_failed'],
  presence: 'online',
  last_seen_at: '2026-12-30T11:02:02.000000Z',
  disk: { type: 'ssd', free_mb: 389_120, encryption: true },
  closeout: { state: 'not_started', started_at: null, signoff: null, undecided: 2, sync_pending: 1 },
  issues: [{ id: 3, issue_id: 'ISS-0003', type: 'no_audio', severity: 'critical', status: 'open', file: 'C0001.MP4', created_at: '2026-12-30T10:30:00.000000Z' }],
  generated_at: NOW,
  ...over,
});

const shiftOf = (over) => ({ id: 11, event_id: 7, event_name: 'Nairobi 2027', user_id: 1, user_name: 'Jane W.', group_id: 1, group_code: 'GRP-EAST', group_name: 'Nairobi East', shift_date: TODAY, start_time: '08:00', end_time: '16:00', status: 'scheduled', checked_in_at: null, checked_out_at: null, notes: null, is_currently_active: true, is_starting_soon: false, is_online: true, ...over });

const SCHEDULED = shiftOf({ id: 11 });
const TOMORROWS = shiftOf({ id: 12, shift_date: TOMORROW, is_currently_active: false });

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for an editor's Home: the day and the shifts; `onRequest` may take an answer over */
function homeServer({ day = dayOf(), shifts = [SCHEDULED, TOMORROWS], onRequest } = {}) {
  const asked = [];

  const respond = async (config) => {
    const url = config.url;
    const call = { method: config.method, url };

    asked.push(call);

    const taken = onRequest?.(call);
    if (taken) return taken(config);

    if (url === '/auth/me') return answer(config, 200, { user: EDITOR });
    if (url === '/events/active') return answer(config, 200, { event: MEETING });
    if (url === '/dashboard/my-day') return day instanceof Error ? refuse(config, 503, {}) : answer(config, 200, day);
    if (url === '/shifts/my-shifts') return shifts instanceof Error ? refuse(config, 503, {}) : answer(config, 200, { shifts, next_shift: shifts[0] ?? null });
    if (url === '/shifts/11/check-in') return answer(config, 200, { message: 'Checked in successfully', shift: { ...SCHEDULED, status: 'active', checked_in_at: NOW } });
    if (url === '/shifts/11/check-out') return answer(config, 200, { message: 'Checked out successfully', shift: { ...SCHEDULED, status: 'completed', checked_in_at: NOW, checked_out_at: NOW } });

    return answer(config, 200, {});
  };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(EDITOR));

  api.defaults.adapter = async (config) => respond(config);
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, to: (url) => asked.filter((call) => call.url === url) };
}

const open = () => render(<MemoryRouter><AuthProvider><ToastProvider><MyDay /></ToastProvider></AuthProvider></MemoryRouter>);

const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('My day', () => {
  it('shows the person their own numbers as the board counts them, for the meeting in progress, with the time they were true', async () => {
    const { to } = homeServer();
    open();

    const numbers = await screen.findByRole('region', { name: say('numbers') });

    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(screen.getByText(say('lead', { name: MEETING.name }))).toBeInTheDocument();
    expect(within(numbers).getByText(say('loaded'))).toBeInTheDocument();
    expect(within(numbers).getByText('7')).toBeInTheDocument();
    expect(within(numbers).getByText(say('renamed'))).toBeInTheDocument();
    expect(within(numbers).getByText('3')).toBeInTheDocument();
    expect(within(numbers).getByText(say('undecided'))).toBeInTheDocument();
    expect(within(numbers).getByText('2')).toBeInTheDocument();
    expect(within(numbers).getByText(say('onNas'))).toBeInTheDocument();
    expect(within(numbers).getByText('1', { selector: 'span.tabular' })).toBeInTheDocument();
    expect(screen.getByText(say('decided', { named: 4, decided: 6 }))).toBeInTheDocument();
    expect(screen.getByText(say('trueAt', { when: absoluteTime(NOW) }))).toBeInTheDocument();
    expect(to('/dashboard/my-day')).toHaveLength(1);
    noRawWords();
  });

  it('says what asks for them, the most serious first, each in words with what to do about it', async () => {
    homeServer();
    open();

    const act_ = await screen.findByRole('region', { name: say('act.title') });

    expect(await within(act_).findByText(say('act.many', { count: 3 }))).toBeInTheDocument();
    const items = within(act_).getAllByRole('listitem');

    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(say('alerts.card_overdue.name'));
    expect(items[0]).toHaveTextContent(say('alerts.card_overdue.sentenceOne', { card: 'SD-014', minutes: 25 }));
    expect(items[0]).toHaveTextContent(say('act.look'));
    expect(items[1]).toHaveTextContent(say('alerts.sync_stuck.name'));
    expect(items[1]).toHaveTextContent(say('alerts.sync_stuck.sentenceOne', { count: 1 }));
    expect(items[2]).toHaveTextContent(say('alerts.copy_failed.sentenceOne', { count: 1 }));
    noRawWords();
  });

  it('a clip deleted on the computer comes first and is red; a hard disk is a fact, said without a colour', async () => {
    homeServer({ day: dayOf({ alerts: ['hard_disk', 'deleted_locally', 'low_disk'], counts: { ...dayOf().counts, deleted_locally: 1 }, card: null, disk: { type: 'hdd', free_mb: 15_000, encryption: false } }) });
    open();

    const items = await within(await screen.findByRole('region', { name: say('act.title') })).findAllByRole('listitem');

    expect(items.map((one) => one.textContent.slice(0, 40))).toEqual(expect.arrayContaining([expect.stringContaining(say('act.now'))]));
    expect(items[0]).toHaveTextContent(say('alerts.deleted_locally.sentenceOne', { count: 1 }));
    expect(items[1]).toHaveTextContent(say('alerts.low_disk.sentenceOne', { free: 15 }));
    expect(items[2]).toHaveTextContent(say('alerts.hard_disk.name'));
    expect(items[2]).not.toHaveTextContent(say('act.look'));

    // The computer is said in a line: its disk, its room, its lock
    const computer = screen.getByRole('region', { name: say('computer.title') });

    expect(await within(computer).findByText(say('computer.online'))).toBeInTheDocument();
    expect(within(computer).getByText(`${say('computer.hdd')} · ${say('computer.free', { free: '15 GB' })} · ${say('computer.lockOff')}`)).toBeInTheDocument();
  });

  it('says the card in the computer and when it may be cleared, or that there is none', async () => {
    homeServer();
    open();

    const card = await screen.findByRole('region', { name: say('card.title') });

    expect(await within(card).findByText(say('card.inHand', { label: 'SD-014', minutes: 25 }))).toBeInTheDocument();
    expect(within(card).getByText(say('card.overdue'))).toBeInTheDocument();
    expect(within(card).getByText(say('card.clearWhen'))).toBeInTheDocument();
    cleanup();

    homeServer({ day: dayOf({ card: null }) });
    open();

    expect(await screen.findByText(say('card.none'))).toBeInTheDocument();
    expect(screen.queryByText(say('card.overdue'))).not.toBeInTheDocument();
  });

  it('shows their shift, and lets them arrive and leave from here', async () => {
    // The server's own memory of the shift: it changes as the steps are taken, before the page reads again
    let status = 'scheduled';
    const { to } = homeServer({ onRequest: (call) => {
      if (call.url === '/shifts/11/check-in') status = 'active';
      if (call.url === '/shifts/11/check-out') status = 'completed';

      return call.url === '/shifts/my-shifts' ? (config) => answer(config, 200, { shifts: [{ ...SCHEDULED, status, is_currently_active: status !== 'completed' }, TOMORROWS], next_shift: status === 'completed' ? TOMORROWS : SCHEDULED }) : null;
    } });
    open();

    expect(await screen.findByText(say('shift.laterToday', { hours: '08:00–16:00', with: say('shift.with', { group: 'Nairobi East' }) }))).toBeInTheDocument();
    expect(screen.getByText(say('shift.laterToday', { hours: '08:00–16:00', with: say('shift.with', { group: 'Nairobi East' }) }))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('shift.arrive') }));

    expect(await screen.findByText(say('shift.arrived'))).toBeInTheDocument();
    expect(to('/shifts/11/check-in')).toHaveLength(1);
    expect(await screen.findByText(say('shift.onNow', { end: '16:00', with: say('shift.with', { group: 'Nairobi East' }) }))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('shift.leave') }));

    expect(await screen.findByText(say('shift.left'))).toBeInTheDocument();
    expect(to('/shifts/11/check-out')).toHaveLength(1);

    expect(await screen.findByText(say('shift.doneToday', { hours: '08:00–16:00', with: say('shift.with', { group: 'Nairobi East' }) }))).toBeInTheDocument();
    expect(await screen.findByText(say('shift.next', { day: new Date(`${TOMORROW}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), hours: '08:00–16:00', with: say('shift.with', { group: 'Nairobi East' }) }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('shift.arrive') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: say('shift.leave') })).not.toBeInTheDocument();
  });

  it('a step the server refuses is said once, where the person is, and the day stays', async () => {
    homeServer({ onRequest: (call) => (call.url === '/shifts/11/check-in' ? (config) => refuse(config, 400, { error: 'Shift cannot be checked in' }) : null) });
    open();

    fireEvent.click(await screen.findByRole('button', { name: say('shift.arrive') }));

    expect(await screen.findByText(say('shift.refused'))).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: say('title') })).toBeInTheDocument();
    expect(screen.queryByText(say('shift.arrived'))).not.toBeInTheDocument();
  });

  it('lists the issues open on their clips, and the close-out as it stands for them', async () => {
    homeServer({ day: dayOf({ closeout: { state: 'open', started_at: NOW, signoff: 'signed_off', undecided: 0, sync_pending: 0 } }) });
    open();

    const issues = await screen.findByRole('region', { name: say('issues.title') });

    expect(await within(issues).findByText('C0001.MP4')).toBeInTheDocument();
    expect(within(issues).getByText(say('issues.types.no_audio'))).toBeInTheDocument();
    expect(within(issues).getByText(say('issues.severity.critical'))).toBeInTheDocument();
    expect(within(issues).getByText(say('issues.status.open'))).toBeInTheDocument();

    const closeout = screen.getByRole('region', { name: say('closeout.title') });

    expect(await within(closeout).findByText(say('closeout.open'))).toBeInTheDocument();
    expect(within(closeout).getByText(say('closeout.signoff.signed_off'))).toBeInTheDocument();
    expect(within(closeout).getByText(say('closeout.waitingClean'))).toBeInTheDocument();
    expect(within(closeout).getByText(say('closeout.standing'))).toBeInTheDocument();
    noRawWords();
  });

  it('a quiet day says so: nothing asks, no card, no issue, no shift; and a person with clips to name is told how many', async () => {
    const calm = dayOf({ alerts: [], card: null, issues: [], counts: { ...dayOf().counts, undecided: 0, copy_failed: 0, sync_failed: 0, sync_stuck: 0 }, closeout: { state: 'in_progress', started_at: NOW, signoff: null, undecided: 0, sync_pending: 0 } });

    homeServer({ day: calm, shifts: [] });
    open();

    expect(await screen.findByText(say('act.none'))).toBeInTheDocument();
    expect(await screen.findByText(say('shift.none'))).toBeInTheDocument();
    expect(screen.getByText(say('card.none'))).toBeInTheDocument();
    expect(screen.getByText(say('issues.none'))).toBeInTheDocument();
    expect(screen.getByText(say('decidedDone'))).toBeInTheDocument();
    expect(screen.getByText(say('closeout.signoff.none'))).toBeInTheDocument();
    cleanup();

    homeServer({ day: dayOf({ alerts: [], closeout: { state: 'ready', started_at: NOW, signoff: 'ready', undecided: 1, sync_pending: 2 } }), shifts: [] });
    open();

    expect(await screen.findByText(say('closeout.oneToName'))).toBeInTheDocument();
    expect(await screen.findByText(say('closeout.manySync', { count: 2 }))).toBeInTheDocument();
    expect(screen.queryByText(say('closeout.waitingClean'))).not.toBeInTheDocument();
  });

  it('without a meeting in progress the page says so, and asks for nothing else', async () => {
    const { to } = homeServer({ day: { meeting: null, counts: null, card: null, alerts: [], closeout: null, issues: [], generated_at: NOW }, shifts: [] });
    open();

    expect(await screen.findByText(say('noMeeting.title'))).toBeInTheDocument();
    expect(screen.getByText(say('noMeeting.text'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: say('numbers') })).not.toBeInTheDocument();
    expect(to('/dashboard/my-day')).toHaveLength(1);
    expect(to('/shifts/my-shifts')).toHaveLength(1);
  });

  it('a day that cannot be read says so and offers to try again; a shift list that cannot be read leaves the rest whole', async () => {
    let day = new Error('down');
    const { to } = homeServer({ day, onRequest: (call) => (call.url === '/dashboard/my-day' && !(day instanceof Error) ? (config) => answer(config, 200, day) : null) });
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByRole('region', { name: say('numbers') })).not.toBeInTheDocument();

    day = dayOf();
    fireEvent.click(screen.getByRole('button', { name: say('retry') }));

    expect(await screen.findByRole('region', { name: say('numbers') })).toBeInTheDocument();
    expect(to('/dashboard/my-day')).toHaveLength(2);
    cleanup();

    homeServer({ shifts: new Error('down') });
    open();

    expect(await screen.findByText(say('shiftsFailed'))).toBeInTheDocument();
    expect(screen.getByRole('region', { name: say('numbers') })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: say('card.title') })).toBeInTheDocument();
  });

  it('reads the day and the shifts again every half minute while it is on screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { to } = homeServer();
    open();

    await screen.findByRole('region', { name: say('numbers') });
    expect(to('/dashboard/my-day')).toHaveLength(1);
    expect(to('/shifts/my-shifts')).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(30_500); });

    expect(to('/dashboard/my-day')).toHaveLength(2);
    expect(to('/shifts/my-shifts')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    await waitFor(() => expect(to('/dashboard/my-day')).toHaveLength(3));
  });
});
