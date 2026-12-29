import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ToastProvider } from '../../ui';
import { api, server } from '../../services/api';
import Notifications from '../Notifications';
import { byRead, kindOf, targetOf } from '../../services/notifications';

const user = { id: 4, name: 'Leader East', email: 'leader@example.com', roles: ['group-leader'] };

const unread = (id, over = {}) => ({ id, type: 'card_overdue', severity: 'warning', title: 'Card overdue', body: 'SD-014 has been in Jane W.’s computer for 25 minutes; the camera is waiting.', data: { key: 'card:SD-014', event_id: 7, alert: true }, read_at: null, created_at: `2026-12-28T11:0${id}:00.000000Z`, ...over });
const read = (id, over = {}) => unread(id, { read_at: '2026-12-28T11:30:00.000000Z', ...over });

const notes = [
  unread(1),
  unread(2, { type: 'nudge', severity: 'info', title: 'A nudge from Coordinator', body: 'Card SD-014 is needed at camera 4', data: { event_id: 7, from: 9 } }),
  read(3, { type: 'sync_stuck' }),
];

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server's answers, and what was asked of it. `onRequest` may take an answer over. */
function notificationsServer({ list = notes, onRequest } = {}) {
  const asked = [];
  let current = list;

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  const respond = async (config) => {
    const url = config.url;
    const call = { method: config.method, url };

    asked.push(call);

    const taken = onRequest?.(call, current);
    if (taken) return taken(config);

    if (url === '/auth/me') return answer(config, 200, { user });
    if (url === '/events/active') return answer(config, 200, { event: null });
    if (url === '/notifications' && config.method === 'get') return answer(config, 200, { notifications: current, unread: current.filter((note) => !note.read_at).length });

    if (url === '/notifications/read-all') {
      current = current.map((note) => ({ ...note, read_at: note.read_at || '2026-12-28T12:00:00.000000Z' }));

      return answer(config, 200, { ok: true, read: current.filter((note) => !note.read_at).length });
    }

    const one = /^\/notifications\/(\d+)\/read$/.exec(url);

    if (one) {
      current = current.map((note) => (String(note.id) === one[1] ? { ...note, read_at: '2026-12-28T12:00:00.000000Z' } : note));

      return answer(config, 200, { ok: true });
    }

    return answer(config, 200, {});
  };

  api.defaults.adapter = respond;
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, posts: () => asked.filter((call) => call.method === 'post').map((call) => call.url) };
}

const open = () => render(<MemoryRouter><ToastProvider><Notifications /></ToastProvider></MemoryRouter>);

describe('the Notifications page', () => {
  it('shows what the server told this person, what is unread first, and how many that is', async () => {
    notificationsServer();

    open();

    const list = await screen.findByRole('list');
    const items = within(list).getAllByRole('listitem');

    expect(screen.getByText('2 unread')).toBeInTheDocument();
    // Unread only, the newest first
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('A nudge from Coordinator');
    expect(items[1]).toHaveTextContent('Card overdue');
    expect(within(items[1]).getByRole('button', { name: 'Open Oversight' })).toBeInTheDocument();
    expect(within(items[1]).getByRole('button', { name: 'Mark as read' })).toBeInTheDocument();
  });

  it('marks one as read through the server, and the count follows', async () => {
    const mine = notificationsServer();

    open();
    await screen.findByRole('list');

    fireEvent.click(screen.getAllByRole('button', { name: 'Mark as read' })[0]);

    await waitFor(() => expect(mine.posts()).toEqual(['/notifications/2/read']));
    expect(screen.getByText('1 unread')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('listitem')).toHaveTextContent('Card overdue');
    expect(screen.queryByText('A nudge from Coordinator')).not.toBeInTheDocument();
  });

  it('marks all as read, confirms it, and offers nothing more to mark', async () => {
    const mine = notificationsServer();

    open();
    await screen.findByRole('list');

    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Marked as read.');
    expect(mine.posts()).toEqual(['/notifications/read-all']);
    expect(screen.getByText('Nothing unread')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();

    // What was read can still be seen
    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    const read = within(screen.getByRole('list')).getAllByRole('listitem');

    expect(read).toHaveLength(3);
    expect(read.every((item) => within(item).queryByRole('button', { name: 'Mark as read' }) === null)).toBe(true);
    expect(read.every((item) => /· Read/.test(item.textContent))).toBe(true);
  });

  it('says so when the server cannot be read, and tries again', async () => {
    let broken = true;
    notificationsServer({ onRequest: (call) => broken && call.url === '/notifications' && ((config) => refuse(config, 503, { message: 'maintenance' })) });

    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('The notifications could not be read.');

    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('list')).toBeInTheDocument();
  });

  it('with nothing told yet, says so', async () => {
    notificationsServer({ list: [] });

    open();

    expect(await screen.findByText('Nothing has been told yet.')).toBeInTheDocument();
  });
});

describe('a notification', () => {
  it('leads to the oversight of its meeting, or nowhere', () => {
    expect(targetOf(unread(1))).toBe('/oversight');
    expect(targetOf(unread(2))).toBe('/oversight');
    expect(targetOf(unread(3, { data: null, type: 'notice' }))).toBeNull();
    // What the close-out tells leads to the close-out, whoever it is about
    expect(targetOf(unread(4, { type: 'signoff_open', data: { key: 'signoff:open:9', event_id: 7, editor_id: 2, closeout: true } }))).toBe('/closeout');
    expect(targetOf(unread(5, { type: 'closeout_ready', data: { key: 'closeout:ready', event_id: 7, closeout: true } }))).toBe('/closeout');
    // An issue somebody escalated is worked on Issues; it carries no meeting, only the issue and the clip
    expect(targetOf(unread(6, { type: 'issue_escalated', data: { issue: true, issue_id: 'ISS-1a2b3c4d', media_id: 'MED-9f8e7d6c' } }))).toBe('/issues');
    // The server's own state: room on its volume leads to Storage forecast; Redis has no page
    expect(targetOf({ type: 'nas_space', data: { key: 'server:space', server: true, free_share: 0.04, alert: true } })).toBe('/storage-forecast');
    expect(targetOf({ type: 'redis_writes', data: { key: 'server:redis', server: true, alert: true } })).toBeNull();
    expect(targetOf(null)).toBeNull();
  });

  it('is said by its kind, with a tone that never relies on colour alone', () => {
    expect(kindOf({ type: 'nudge' })).toEqual({ label: 'Nudge', tone: 'primary' });
    expect(kindOf({ type: 'low_disk' })).toEqual({ label: 'Low space', tone: 'warning' });
    expect(kindOf({ type: 'issue_escalated', severity: 'critical' })).toEqual({ label: 'Escalated issue', tone: 'danger' });
    expect(kindOf({ type: 'something_new', severity: 'critical' })).toEqual({ label: 'something_new', tone: 'danger' });
    expect(kindOf(null)).toEqual({ label: 'Notice', tone: 'primary' });
  });

  it('keeps the server\'s order, unread first and newest first', () => {
    expect(byRead([read(3), unread(1), unread(2)]).map((note) => note.id)).toEqual([2, 1, 3]);
  });
});
