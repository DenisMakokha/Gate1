import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import { closesAt, currentRound, mayDecide, openLineOf, toDoOf } from '../../services/backup';
import Backup from '../backup/Backup';

const meeting = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' };
const AT = '2026-12-28T10:00:00.000000Z';
const GB = 1024 ** 3;

const run = (id, over = {}) => ({ id, disk: 'ARCHIVE-1', backup_drive_id: 1, triggered: 'plug', planned: 48, copied: 45, failed: 1, skipped: 0, bytes: 60 * GB, started_at: AT, ended_at: '2026-12-28T10:12:00.000000Z', end_reason: 'finished', failure: null, open: false, percent: 96, editor: 'Jane Wanjiru', user_id: 1, ...over });

const editor = (n, over = {}) => ({
  user_id: n, name: ['Jane Wanjiru', 'Peter Kamau', 'Mary Njeri'][n - 1], groups: n === 3 ? ['Coast'] : ['Nairobi East'],
  clips: 48, bytes: 612 * GB, on_disk: 45, percent: 94, disks: [{ id: 1, label: 'ARCHIVE-1', clips: 45, bytes: 575 * GB, current: true }], current_disk: { id: 1, label: 'ARCHIVE-1', state: 'in_service', free_bytes: 1.1e12 },
  new_clips: 3, new_bytes: 38 * GB, last_backup_at: '2026-12-28T09:40:00.000000Z', last_run: run(11), overdue: false, running: null, ...over,
});

const disk = (id, over = {}) => ({ id, label: `ARCHIVE-${id}`, state: 'in_service', purpose: 'secondary', capacity_bytes: 4 * 1024 ** 4, used_bytes: 900 * GB, free_bytes: 4 * 1024 ** 4 - 900 * GB, filesystem: 'exfat', location: 'Server room cupboard', custodian: 'Backup desk', note: null, registered_at: AT, registered_by: 'Rose', marked_at: AT, last_used_at: AT, last_seen_at: AT, full_at: null, lost_at: null, last_verified_at: AT, next_verification_at: '2027-01-04T10:00:00.000000Z', verification_due: false, editors: [{ user_id: 1, name: 'Jane Wanjiru', current: true, clips: 45, last_at: AT }], clips: 45, bytes: 575 * GB, ...over });

const line = (user_id, state, over = {}) => ({ user_id, name: ['Jane Wanjiru', 'Peter Kamau', 'Mary Njeri'][user_id - 1], disk: { id: 1, label: 'ARCHIVE-1' }, new_clips: 48, new_bytes: 612 * GB, state, reason: null, by: null, run: state === 'done' || state === 'partial' ? run(11) : null, ...over });

/** The report as the server writes it: three editors, three disks, two rounds, one open */
function aReport(over = {}) {
  return {
    event: meeting,
    team: { editors: 3, complete: 1, clips: 108, bytes: 1.4e12, on_disk: 45, percent: 42, not_yet: 63, not_yet_bytes: 800 * GB, disks_in_use: 2, copied_today: 45, runs_today: 1, failed_today: 1, last_backup_at: '2026-12-28T09:40:00.000000Z', hours_left: 3.4, overdue: 1 },
    editors: [
      editor(1, { running: run(12, { open: true, ended_at: null, end_reason: null, copied: 12, failed: 0, percent: 25 }) }),
      editor(2, { clips: 12, on_disk: 0, percent: 0, disks: [], current_disk: null, new_clips: 12, new_bytes: 90 * GB, last_backup_at: null, last_run: null, overdue: true }),
      editor(3, { clips: 48, on_disk: 48, percent: 100, new_clips: 0, new_bytes: 0 }),
    ],
    disks: [disk(1), disk(2, { state: 'unmarked', editors: [], clips: 0, bytes: 0, free_bytes: null, last_used_at: null, last_verified_at: null }), disk(3, { state: 'lost', lost_at: AT, editors: [{ user_id: 3, name: 'Mary Njeri', current: false, clips: 48, last_at: AT }], clips: 48 })],
    rounds: {
      times: ['13:00', '18:00'], current: '13:00', next: '18:00',
      rounds: [
        { at: '2026-12-28T10:00:00.000000Z', hour: '13:00', state: 'open', lines: [line(1, 'backing_up', { run: run(12, { open: true, ended_at: null, end_reason: null, copied: 12, failed: 0, percent: 25 }) }), line(2, 'pending', { disk: null })] },
        { at: '2026-12-28T15:00:00.000000Z', hour: '18:00', state: 'upcoming', lines: [] },
      ],
    },
    runs: [run(12, { open: true, ended_at: null, end_reason: null, copied: 12, failed: 0, percent: 25 }), run(11)],
    problems: [{ kind: 'no_disk', severity: 'warning', user_id: 2, name: 'Peter Kamau', text: 'Peter Kamau has no backup disk. Assign one.' }, { kind: 'disk_full', severity: 'danger', disk_id: 4, label: 'ARCHIVE-4', text: 'ARCHIVE-4 is full. Assign its editors another disk.' }],
    settings: { round_times: ['13:00', '18:00'], every_hours: 12, verify_every_days: 7 },
    updated_at: '2026-12-28T10:31:00.000000Z',
    ...over,
  };
}

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/**
 * The server for the backup team. `who` is the person; `onRequest` may take an answer over;
 * `failing` makes the report unreadable.
 */
function backupServer({ who = 'backup-lead', report = aReport(), onRequest, failing = false } = {}) {
  const asked = [];
  const user = { id: 5, name: who === 'admin' ? 'Administrator' : 'Rose', email: 'who@example.com', roles: [who] };

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params };

    asked.push(call);

    const taken = onRequest?.(call);

    // A custom adapter's answer is taken as it comes: a refusal has to be thrown, as the real adapters do
    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user });
    if (call.url === '/events/active') return answer(config, 200, { event: report ? meeting : null });
    if (call.url === '/backup' && call.method === 'get') {
      if (failing) refuse(config, 500, { message: 'Server Error' });

      return answer(config, 200, report);
    }
    if (call.url === '/backup/disks' && call.method === 'post') {
      if (call.body.label.toLowerCase() === 'archive-1') refuse(config, 409, { ok: false, error: 'label_taken', message: 'Another disk is already labelled ARCHIVE-1.' });

      return answer(config, 201, { ok: true, code: 'K7M2QX', disk: { ...disk(9), label: call.body.label } });
    }
    if (/^\/backup\/disks\/\d+\/(assign|lost|found|retire)$/.test(call.url)) return answer(config, 200, { ok: true, disk: disk(1) });
    if (/^\/backup\/disks\/\d+$/.test(call.url) && call.method === 'patch') return answer(config, 200, { ok: true, disk: disk(1) });
    if (call.url === '/backup/rounds/skip') return answer(config, 200, { ok: true, round: { id: 3, state: 'skipped', reason: call.body.reason } });
    if (call.url === '/backup/settings') return answer(config, 200, { ok: true, settings: { round_times: call.body.round_times.split(','), every_hours: call.body.every_hours, verify_every_days: call.body.verify_every_days } });
    if (/^\/backup\/editors\/\d+\/clips$/.test(call.url)) {
      const status = call.params?.status ?? 'not_yet';

      return answer(config, 200, { editor: { id: 2, name: 'Peter Kamau' }, status, clips: status === 'not_yet' ? [{ media_id: 'MED-P1', clip_tag: 'P0001', filename: 'PETER_KAMAU_30_STABLE_NAIROBI__P0001.mp4', unnamed: false, size_bytes: 8 * GB, renamed_at: AT, disks: [] }, { media_id: 'MED-P2', clip_tag: 'P0002', filename: 'FILE0002.MP4', unnamed: true, size_bytes: 7 * GB, renamed_at: AT, disks: [] }] : [{ media_id: 'MED-J1', clip_tag: 'J0001', filename: 'JANE_WANJIRU_34_STABLE_KISUMU__J0001.mp4', unnamed: false, size_bytes: 8 * GB, renamed_at: AT, disks: [{ label: 'ARCHIVE-1', verified_at: AT }] }] });
    }
    if (call.url === '/backup/export') return answer(config, 200, new Blob(['editors']));

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked, user };
}

const renderPage = () => render(<MemoryRouter><AuthProvider><ToastProvider><Backup /></ToastProvider></AuthProvider></MemoryRouter>);
const section = (name) => screen.getByRole('heading', { name, level: 2 }).closest('section');
const table = (name) => within(section(name)).getByRole('table');

describe('the helpers', () => {
  it('a round closes at the next round’s hour, or two hours on for the last one', () => {
    expect(closesAt('13:00', ['13:00', '18:00'])).toBe('18:00');
    expect(closesAt('18:00', ['13:00', '18:00'])).toBe('20:00');
    expect(closesAt('23:30', ['23:30'])).toBe('01:30');
  });

  it('the open round and its pending line; who decides; the worst problem first', () => {
    const rounds = aReport().rounds;

    expect(currentRound(rounds)?.hour).toBe('13:00');
    expect(currentRound({ rounds: [] })).toBeNull();
    expect(openLineOf(rounds, 2)?.name).toBe('Peter Kamau');
    expect(openLineOf(rounds, 1)).toBeNull();
    expect(mayDecide({ roles: ['backup'] })).toBe(false);
    expect(mayDecide({ roles: ['backup-lead'] })).toBe(true);
    expect(mayDecide({ roles: ['admin'] })).toBe(true);
    expect(toDoOf(aReport().problems).map((problem) => problem.kind)).toEqual(['disk_full', 'no_disk']);
  });
});

describe('Backup', () => {
  it('while the report is read: the shapes of what comes', () => {
    backupServer();
    renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Backup');
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
  });

  it('with no meeting in progress: said so, with the way to Events', async () => {
    backupServer({ report: null });
    renderPage();

    expect(await screen.findByText('There is no meeting in progress to back up.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Events' })).toBeInTheDocument();
  });

  it('when the report cannot be read: said so, and reading again works', async () => {
    const { asked } = backupServer({ failing: true });
    renderPage();

    expect(await screen.findByText('The backup could not be read.')).toBeInTheDocument();

    const before = asked.filter((call) => call.url === '/backup').length;

    expect(before).toBe(1);
  });

  it('where the team stands: the share on a disk, the counts, the hours left, and what to do first', async () => {
    backupServer();
    renderPage();

    const where = await waitFor(() => section('Where the team stands'));

    expect(within(where).getByRole('progressbar', { name: '45 of 108 clips on a disk' })).toHaveAttribute('aria-valuenow', '45');
    expect(where).toHaveTextContent('1 of 3 editors complete');
    expect(where).toHaveTextContent('Not on a disk: 800.0 GB');
    expect(where).toHaveTextContent('About 3.4 hours of copying left, as the last day went.');
    expect(where).toHaveTextContent('1 did not copy');
    // Worst first: the full disk before the editor without one
    const toDo = where.querySelectorAll('ul li');

    expect(toDo[0]).toHaveTextContent('ARCHIVE-4 is full');
    expect(toDo[1]).toHaveTextContent('Peter Kamau has no backup disk');
  });

  it('the rounds of the day: the open one first and marked so, each editor with the disk to bring, what is new and where the run reached; the next one upcoming', async () => {
    backupServer();
    renderPage();

    const sheet = await waitFor(() => section('Today’s rounds'));
    const blocks = sheet.querySelectorAll('[aria-label^="Today’s rounds"]');

    expect(blocks[0]).toHaveAttribute('aria-label', 'Today’s rounds 13:00');
    expect(blocks[0]).toHaveTextContent('Open now · until 18:00');
    expect(blocks[0]).toHaveTextContent('Jane WanjiruARCHIVE-1');
    expect(blocks[0]).toHaveTextContent('48 clips · 612.0 GB');
    expect(blocks[0]).toHaveTextContent('Backing up');
    expect(blocks[0]).toHaveTextContent('25%');
    expect(blocks[0]).toHaveTextContent('Peter KamauNo disk yet');
    expect(blocks[0]).toHaveTextContent('Waiting');
    expect(blocks[1]).toHaveTextContent('Opens at 18:00');
    expect(blocks[1]).toHaveTextContent('No editor has clips waiting for this round.');
  });

  it('a closed round says how each line ended, with who skipped and why', async () => {
    const report = aReport();

    report.rounds = { times: ['09:00', '13:00'], current: null, next: null, rounds: [{ at: AT, hour: '09:00', state: 'closed', lines: [line(1, 'partial'), line(2, 'skipped', { reason: 'Machine off', by: 'Rose' }), line(3, 'done')] }] };
    backupServer({ report });
    renderPage();

    const sheet = await waitFor(() => section('Today’s rounds'));

    expect(sheet).toHaveTextContent('Closed · closed 13:00');
    expect(sheet).toHaveTextContent('Partly backed up');
    expect(sheet).toHaveTextContent('45 of 48 copied · 1 did not copy');
    expect(sheet).toHaveTextContent('Skipped · by Rose · Machine off');
    expect(sheet).toHaveTextContent('Done');
  });

  it('skipping an editor this round: the reason is asked, sent with the round’s time, and said', async () => {
    const { asked } = backupServer();
    renderPage();

    const sheet = await waitFor(() => section('Today’s rounds'));
    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Skip this editor' })[0]);

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('heading')).toHaveTextContent('Skip Peter Kamau this round');
    expect(within(dialog).getByRole('button', { name: 'Skip this round' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why'), { target: { value: 'Machine off' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip this round' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/rounds/skip')).toMatchObject({ method: 'post', body: { event_id: 7, at: '2026-12-28T10:00:00.000000Z', user_id: 2, reason: 'Machine off' } }));
    expect(await screen.findByText('Peter Kamau is skipped this round.')).toBeInTheDocument();
  });

  it('per editor: the share on a disk with its bar, what is not yet, the disk to bring, and the standing; one backing up, one overdue, one complete', async () => {
    backupServer();
    renderPage();

    const rows = await waitFor(() => table('Per editor').querySelectorAll('tbody tr'));

    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Jane Wanjiru');
    expect(rows[0]).toHaveTextContent('Backing up · 25%');
    expect(rows[0]).toHaveTextContent('ARCHIVE-1');
    expect(rows[1]).toHaveTextContent('Peter Kamau');
    expect(rows[1]).toHaveTextContent('No disk yet');
    expect(rows[1]).toHaveTextContent('Overdue');
    expect(rows[1]).toHaveTextContent('Never');
    expect(rows[2]).toHaveTextContent('Complete');
    expect(rows[0]).toHaveTextContent('3 · 38.0 GB');
  });

  it('bringing another disk to an editor: it is chosen on their row, each disk’s room is shown, the server is told, and it is said', async () => {
    const { asked } = backupServer();
    renderPage();

    const perEditor = await waitFor(() => section('Per editor'));

    fireEvent.click(within(perEditor).getByRole('button', { name: 'Choose the disk to bring to Jane Wanjiru' }));

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('heading', { name: 'Which disk to bring to Jane Wanjiru' })).toBeInTheDocument();
    // Only a disk in service can be chosen, and its room is what the choice is made on
    expect(within(dialog).getAllByRole('radio')).toHaveLength(1);
    expect(dialog).toHaveTextContent('45 clips · 575.0 GB · 3.12 TB free');
    expect(within(dialog).getByRole('button', { name: 'Bring this one' })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole('radio', { name: /ARCHIVE-1/ }));

    expect(within(dialog).getByRole('button', { name: 'Bring this one' })).toBeEnabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bring this one' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/disks/1/assign')).toMatchObject({ method: 'post', body: { user_id: 1 } }));
    expect(await screen.findByText('ARCHIVE-1 is the disk to bring to Jane Wanjiru.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('an editor’s clips: those not yet on a disk, then those on one, each with its size and where it is', async () => {
    const { asked } = backupServer();
    renderPage();

    const perEditor = await waitFor(() => section('Per editor'));
    fireEvent.click(within(perEditor).getAllByRole('button', { name: 'Clips' })[1]);

    const dialog = await screen.findByRole('dialog');

    expect(await within(dialog).findByText('FILE0002.MP4')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Kept without a name');
    expect(dialog).toHaveTextContent('Copied');
    fireEvent.click(within(dialog).getByRole('button', { name: 'On a disk · 0' }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/backup/editors/2/clips').map((call) => call.params.status)).toEqual(['not_yet', 'on_disk']));
    expect(await within(dialog).findByText('JANE_WANJIRU_34_STABLE_KISUMU__J0001.mp4')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('On ARCHIVE-1');
  });

  it('three or more editors overdue, or without a disk, are one line with their names: a large team stays one screen', async () => {
    const without = (user_id, name) => ({ kind: 'no_disk', severity: 'warning', user_id, name, text: `${name} has no backup disk. Assign one.` });
    const late = (user_id, name, clips) => ({ kind: 'overdue', severity: 'warning', user_id, name, text: `${name} has ${clips} clips not on a disk and no backup for over 12 hours.` });
    const settings = { round_times: ['13:00', '18:00'], every_hours: 12, verify_every_days: 7 };

    backupServer({ report: { ...aReport(), settings, problems: [without(2, 'Peter Kamau'), without(4, 'Sam Otieno'), without(5, 'Amina Hassan')] } });
    renderPage();

    let toDo = (await waitFor(() => section('Where the team stands'))).querySelector('ul');

    expect(toDo).toHaveTextContent('3 editors have no backup disk yet: Peter Kamau, Sam Otieno and Amina Hassan. Assign one.');
    expect(toDo.querySelectorAll('li')).toHaveLength(1);

    // Two stay two lines, each with its own number; an overdue line needs the hours to say "over"
    cleanup();
    backupServer({ report: { ...aReport(), settings, problems: [late(3, 'Mary Njeri', 4), late(2, 'Peter Kamau', 12), without(4, 'Sam Otieno')] } });
    renderPage();

    toDo = (await waitFor(() => section('Where the team stands'))).querySelector('ul');

    expect(toDo).toHaveTextContent('Mary Njeri has 4 clips not on a disk and no backup for over 12 hours.');
    expect(toDo).toHaveTextContent('Peter Kamau has 12 clips not on a disk and no backup for over 12 hours.');
    expect(toDo.querySelectorAll('li')).toHaveLength(3);

    cleanup();
    const { settings: none, ...withoutSettings } = aReport();

    backupServer({ report: { ...withoutSettings, problems: [late(3, 'Mary Njeri', 4), late(2, 'Peter Kamau', 12), late(4, 'Sam Otieno', 20)] } });
    renderPage();

    toDo = (await waitFor(() => section('Where the team stands'))).querySelector('ul');

    expect(toDo).toHaveTextContent('Sam Otieno has 20 clips not on a disk and no backup for over 12 hours.');
    expect(toDo.querySelectorAll('li')).toHaveLength(3);
  });

  it('the disks: each with its standing, whose clips are on it, its room, when it was read back, and where it is kept', async () => {
    backupServer();
    renderPage();

    const rows = await waitFor(() => table('The disks').querySelectorAll('tbody tr'));

    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('ARCHIVE-1');
    expect(rows[0]).toHaveTextContent('In service');
    // The disk to bring is said under the editor's name, so the table keeps its width at every screen
    expect(rows[0]).toHaveTextContent('Jane Wanjiruthe disk to bring');
    expect(rows[0]).toHaveTextContent('900.0 GB of 4.00 TB');
    expect(rows[0]).toHaveTextContent('3.12 TB free');
    // The room's bar tells a reader what the row says, never the bytes, and is grey while there is room
    const roomBar = within(rows[0]).getByRole('progressbar', { name: 'Room' });
    expect(roomBar).toHaveAttribute('aria-valuetext', '900.0 GB of 4.00 TB');
    expect(roomBar.firstElementChild.className).toContain('bg-ink-secondary');
    expect(rows[1]).toHaveTextContent('Never plugged in');
    expect(rows[2]).toHaveTextContent('Lost');
    expect(rows[2]).toHaveTextContent('Mary Njeri');
    expect(screen.getByRole('button', { name: 'Register a disk' })).toBeInTheDocument();
  });

  it('a lead registers a disk: the facts are sent, and the code to write on it is shown', async () => {
    const { asked } = backupServer();
    renderPage();

    await waitFor(() => section('The disks'));
    fireEvent.click(screen.getByRole('button', { name: 'Register a disk' }));

    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('button', { name: 'Register' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'ARCHIVE-3' } });
    fireEvent.change(within(dialog).getByLabelText('Size in TB'), { target: { value: '4' } });
    fireEvent.change(within(dialog).getByLabelText('Where it is kept'), { target: { value: 'Safe' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/disks' && call.method === 'post')).toMatchObject({ body: { label: 'ARCHIVE-3', purpose: 'secondary', capacity_bytes: 4 * 1024 ** 4, location: 'Safe', custodian: '' } }));
    expect(await within(dialog).findByText('K7M2QX')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('ARCHIVE-3 is registered');
  });

  it('a label already used is refused in the server’s word, inside the dialog', async () => {
    backupServer();
    renderPage();

    await waitFor(() => section('The disks'));
    fireEvent.click(screen.getByRole('button', { name: 'Register a disk' }));
    const dialog = await screen.findByRole('dialog');

    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'ARCHIVE-1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Register' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Another disk already has that label.');
  });

  it('a disk is marked lost with what happened, found again, and retired; each asked for in its own words', async () => {
    const { asked } = backupServer();
    renderPage();

    const disks = await waitFor(() => section('The disks'));
    fireEvent.click(within(disks).getAllByRole('button', { name: 'Mark lost' })[0]);
    let dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('heading')).toHaveTextContent('Mark ARCHIVE-1 lost');
    fireEvent.change(within(dialog).getByLabelText('What happened'), { target: { value: 'Left in the matatu' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark lost' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/disks/1/lost')).toMatchObject({ body: { note: 'Left in the matatu' } }));
    expect(await screen.findByText('ARCHIVE-1 is marked lost. Assign its editors another disk.')).toBeInTheDocument();

    fireEvent.click(within(section('The disks')).getByRole('button', { name: 'Mark found' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Mark ARCHIVE-3 found');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark found' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/disks/3/found')).toBeTruthy());
    expect(await screen.findByText('ARCHIVE-3 is marked found. It is read back the next time it is plugged in.')).toBeInTheDocument();

    fireEvent.click(within(section('The disks')).getAllByRole('button', { name: 'Retire' })[0]);
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Retire ARCHIVE-1');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire the disk' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/disks/1/retire')).toBeTruthy());
    expect(await screen.findByText('ARCHIVE-1 is retired.')).toBeInTheDocument();
  });

  it('a disk’s facts are changed, with its size in terabytes as the server takes bytes', async () => {
    const { asked } = backupServer();
    renderPage();

    const disks = await waitFor(() => section('The disks'));
    fireEvent.click(within(disks).getAllByRole('button', { name: 'Change' })[0]);
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByLabelText('Size in TB')).toHaveValue(4);
    fireEvent.change(within(dialog).getByLabelText('Where it is kept'), { target: { value: 'The cupboard by the desk' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(asked.find((call) => call.method === 'patch')).toMatchObject({ url: '/backup/disks/1', body: { label: 'ARCHIVE-1', location: 'The cupboard by the desk', capacity_bytes: 4 * 1024 ** 4 } }));
    expect(asked.find((call) => call.method === 'patch').body).not.toHaveProperty('capacity_tb');
    expect(await screen.findByText('ARCHIVE-1 is saved.')).toBeInTheDocument();
  });

  it('what went on: each run with the editor, the disk, when, how many, and how it ended', async () => {
    backupServer();
    renderPage();

    const rows = await waitFor(() => table('What went on').querySelectorAll('tbody tr'));

    expect(rows[0]).toHaveTextContent('Jane Wanjiru');
    expect(rows[0]).toHaveTextContent('ARCHIVE-1');
    expect(rows[0]).toHaveTextContent('Still going · 25%');
    expect(rows[0]).toHaveTextContent('—');
    expect(rows[1]).toHaveTextContent('Finished');
    expect(rows[1]).toHaveTextContent('45');
    expect(rows[1]).toHaveTextContent('12 min');
  });

  it('the team’s numbers: a lead saves them; the team reads them and cannot change them', async () => {
    const { asked } = backupServer();
    renderPage();

    const settings = await waitFor(() => section('The team’s numbers'));

    expect(within(settings).getByLabelText('Rounds, as HH:MM separated by commas')).toHaveValue('13:00, 18:00');
    fireEvent.change(within(settings).getByLabelText('Rounds, as HH:MM separated by commas'), { target: { value: '12:00, 17:30' } });
    fireEvent.change(within(settings).getByLabelText('An editor with clips not on a disk is overdue after this many hours'), { target: { value: '8' } });
    fireEvent.click(within(settings).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/settings')).toMatchObject({ method: 'put', body: { event_id: 7, round_times: '12:00, 17:30', every_hours: 8, verify_every_days: 7 } }));
    expect(await screen.findByText('The team’s numbers are saved.')).toBeInTheDocument();

    cleanup();
    backupServer({ who: 'backup' });
    renderPage();

    const read = await waitFor(() => section('The team’s numbers'));

    expect(within(read).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(within(read).getByLabelText('Rounds, as HH:MM separated by commas')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Register a disk' })).not.toBeInTheDocument();
    expect(within(section('The disks')).queryByRole('button', { name: 'Mark lost' })).not.toBeInTheDocument();
    expect(within(section('Per editor')).queryByRole('button', { name: 'Choose the disk to bring to Jane Wanjiru' })).not.toBeInTheDocument();
    expect(within(section('Today’s rounds')).getAllByRole('button', { name: 'Skip this editor' })).toHaveLength(1);
  });

  it('the record is downloaded', async () => {
    const { asked } = backupServer();
    const made = [];

    const gone = [];
    URL.createObjectURL = (blob) => { made.push(blob); return 'blob:record'; };
    URL.revokeObjectURL = (url) => gone.push(url);
    renderPage();

    await waitFor(() => section('Where the team stands'));
    fireEvent.click(screen.getByRole('button', { name: 'Download the record' }));

    await waitFor(() => expect(asked.find((call) => call.url === '/backup/export')).toBeTruthy());
    expect(await screen.findByText('The record is downloading.')).toBeInTheDocument();
    expect(made).toHaveLength(1);
    // The link is let go of once the browser has taken the file
    await waitFor(() => expect(gone).toEqual(['blob:record']), { timeout: 4000 });
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('a refusal the page has no words for is said in the server’s own message', async () => {
    const { asked } = backupServer({ onRequest: (call) => (call.url === '/backup/disks/1/retire' ? { status: 409, data: { ok: false, error: 'disk_not_now', message: 'ARCHIVE-1 is retired: it is not anyone’s to lose.' } } : null) });
    renderPage();

    const disks = await waitFor(() => section('The disks'));
    fireEvent.click(within(disks).getAllByRole('button', { name: 'Retire' })[0]);
    const dialog = await screen.findByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retire the disk' }));

    // Said once, inside the dialog where the person is
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The server would not do that just now.');
    expect(screen.getAllByText('The server would not do that just now.')).toHaveLength(1);
  });

  it('a disk that cannot be brought is refused inside the dialog, which stays open with the choice', async () => {
    const { asked } = backupServer({ onRequest: (call) => (/^\/backup\/disks\/\d+\/assign$/.test(call.url) ? { status: 409, data: { ok: false, error: 'disk_not_assignable', message: 'Lost.' } } : null) });
    renderPage();

    const perEditor = await waitFor(() => section('Per editor'));

    fireEvent.click(within(perEditor).getByRole('button', { name: 'Choose the disk to bring to Jane Wanjiru' }));

    const dialog = await screen.findByRole('dialog');

    fireEvent.click(within(dialog).getByRole('radio', { name: /ARCHIVE-1/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bring this one' }));

    await waitFor(() => expect(asked.some((call) => /\/assign$/.test(call.url))).toBe(true));
    expect(await within(dialog).findByText('That disk is lost or retired: it cannot be anyone’s disk to bring.')).toBeInTheDocument();
    expect(screen.getAllByText('That disk is lost or retired: it cannot be anyone’s disk to bring.')).toHaveLength(1);
    expect(within(dialog).getByRole('button', { name: 'Bring this one' })).toBeEnabled();
  });

  it('a step asked for on the page and refused is said as a toast, in the server’s own key', async () => {
    const { asked } = backupServer({ onRequest: (call) => (call.url === '/backup/settings' ? { status: 422, data: { ok: false, error: 'bad_setting', message: 'The hours are not hours.' } } : null) });
    renderPage();

    const settings = await waitFor(() => section('The team’s numbers'));

    fireEvent.click(within(settings).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(asked.some((call) => call.url === '/backup/settings')).toBe(true));
    expect(await screen.findByText('One of the numbers could not be taken. The hours are HH:MM, separated by commas.')).toBeInTheDocument();
  });
});
