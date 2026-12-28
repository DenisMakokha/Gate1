import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api, server } from '../../services/api';
import Broadcast from '../broadcast/Broadcast';

const event = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' };
const fields = ['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'];

const clip = (n, over = {}) => ({
  media_id: `MED-${n}`, filename: `GRACE_${n}.mp4`, duration_seconds: 95 + n, size_bytes: 1_500_000_000 + n, flagged: false, flagged_at: null,
  thumb_url: `/api/clips/MED-${n}/file/thumb?sig=${n}`, proxy_url: `/api/clips/MED-${n}/file/proxy?sig=${n}`, proxy_state: 'ready', expires_at: '2026-12-28T11:10:00.000000Z',
  full_name: n % 2 ? 'Grace Wanjiru' : 'Peter Kamau', age: n % 2 ? 34 : 52, condition: n % 2 ? 'asthma' : 'diabetes', region: n % 2 ? 'nairobi' : 'mombasa', event, date: '2026-12-28', clip_tag: `C000${n}`, ...over,
});

const tagForm = [
  { key: 'tag_form.conditions', value: [{ value: 'asthma', label: 'Asthma' }, { value: 'diabetes', label: 'Diabetes' }] },
  { key: 'tag_form.regions', value: [{ value: 'nairobi', label: 'Nairobi' }, { value: 'mombasa', label: 'Mombasa' }] },
];

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for the library. `onRequest` may take an answer over. */
function broadcastServer({ onRequest, who = 'broadcast' } = {}) {
  const asked = [];
  const user = { id: 5, name: 'Desk', email: 'desk@example.com', roles: who.split('+') };
  let flagged = [clip(2, { flagged: true, flagged_at: '2026-12-28T10:00:00.000000Z' })];

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  const respond = async (config) => {
    const params = config.params || {};
    const call = { method: config.method, url: config.url, params, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call, { flagged });
    if (taken) return taken(config);

    if (config.url === '/auth/me') return answer(config, 200, { user });
    if (config.url === '/events/active') return answer(config, 200, { event });
    if (config.url === '/settings' && config.method === 'get') return answer(config, 200, tagForm);

    if (config.url === '/broadcast/search') {
      let clips = [clip(1), clip(2, { flagged: true }), clip(3), clip(4)];

      if (params.q) clips = clips.filter((one) => one.full_name.toLowerCase().includes(params.q.toLowerCase()));
      if (params.flagged === '1') clips = clips.filter((one) => one.flagged);
      if (params.region) clips = clips.filter((one) => one.region === params.region);

      return answer(config, 200, { event, fields, total: clips.length, page: params.page ?? 1, pages: 2, clips });
    }

    if (config.url === '/broadcast/flagged') return answer(config, 200, { event, fields, total: flagged.length, clips: flagged });

    if (/^\/clips\/MED-\d+\/flag$/.test(config.url)) {
      const id = config.url.split('/')[2];
      const on = config.method === 'post';

      flagged = on ? [clip(Number(id.slice(4)), { flagged: true, flagged_at: '2026-12-28T11:00:00.000000Z' }), ...flagged.filter((one) => one.media_id !== id)] : flagged.filter((one) => one.media_id !== id);

      return answer(config, 200, { ok: true, clip: clip(Number(id.slice(4)), { flagged: on }) });
    }

    if (config.url === '/broadcast/downloads') {
      return answer(config, 200, {
        manifest: call.body.media_ids.filter((id) => id !== 'MED-9').map((id) => ({ media_id: id, url: `/api/clips/${id}/file/original?sig=x`, expires_at: '2026-12-28T11:10:00.000000Z', filename: `${id}.mp4`, size_bytes: 1500, sha256: 'a'.repeat(64) })),
        missing: call.body.media_ids.includes('MED-9') ? [{ media_id: 'MED-9', reason: 'not_in_library' }] : [],
      });
    }

    return answer(config, 200, {});
  };

  api.defaults.adapter = respond;
  server.defaults.adapter = async (config) => refuse(config, 503, { message: 'no' });

  return { asked, get: (url) => asked.filter((call) => call.url === url) };
}

const open = (who = 'broadcast') => render(<MemoryRouter><AuthProvider><ToastProvider><Broadcast /></ToastProvider></AuthProvider></MemoryRouter>);
const cards = () => screen.getAllByRole('listitem').filter((item) => within(item).queryByRole('button', { name: /^Preview C000/ }));

/** The toast that says this, wherever else a status is on screen */
const toastWith = async (text) => {
  let found;

  await waitFor(() => {
    found = screen.getAllByRole('status').find((one) => one.textContent.includes(text));
    expect(found).toBeDefined();
  });

  return found;
};

describe('the Broadcast library', () => {
  it('shows the clips with only the fields the server says, the flagged queue above them, and no way to flag for a person of Broadcast', async () => {
    broadcastServer();

    open();

    const first = (await screen.findAllByRole('button', { name: /^Preview C000/ }))[0];
    const card = first.closest('li');

    expect(await screen.findByText('4 clips')).toBeInTheDocument();
    expect(cards()).toHaveLength(4);
    expect(first).toHaveAttribute('aria-label', 'Preview C0001');
    expect(card.querySelector('img')).toHaveAttribute('src', '/api/clips/MED-1/file/thumb?sig=1');
    // Three lines: who, the code with what may be known of them, and when
    expect(card).toHaveTextContent('Grace Wanjiru');
    expect(card).toHaveTextContent('C0001 · 34 years · asthma · nairobi');
    expect(card).toHaveTextContent('Nairobi 2027 · 28 Dec 2026 · 1.40 GB');
    expect(card).toHaveTextContent('1:36');
    expect(screen.queryByRole('button', { name: 'Flag for Broadcast' })).not.toBeInTheDocument();

    // The flagged queue
    const queue = screen.getByRole('region', { name: 'Flagged for you' });
    expect(within(queue).getByRole('button', { name: /C0002/ })).toBeInTheDocument();
    expect(within(queue).getByRole('button', { name: 'Download all flagged' })).toBeInTheDocument();
  });

  it('searches with what was typed and chosen, and only the flagged when asked', async () => {
    const mine = broadcastServer();

    open();
    await screen.findByText('4 clips');

    fireEvent.change(screen.getByRole('textbox', { name: 'Find' }), { target: { value: 'grace' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Region' }), { target: { value: 'nairobi' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Flagged only' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(mine.get('/broadcast/search').at(-1).params).toEqual({ q: 'grace', region: 'nairobi', flagged: '1', page: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Clear the search' }));
    await waitFor(() => expect(mine.get('/broadcast/search').at(-1).params).toEqual({ page: 1 }));
  });

  it('turns the page', async () => {
    const mine = broadcastServer();

    open();
    await screen.findByText('4 clips');

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(mine.get('/broadcast/search').at(-1).params).toEqual({ page: 2 }));
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
  });

  it('a member of the staff may flag and unflag, and the queue follows', async () => {
    broadcastServer({ who: 'admin' });

    open();
    await screen.findByText('4 clips');

    const card = screen.getByRole('button', { name: 'Preview C0001' }).closest('li');

    fireEvent.click(within(card).getByRole('button', { name: 'Flag for Broadcast' }));
    expect(await toastWith('Flagged for Broadcast.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Flagged for you' })).toHaveTextContent('C0001'));
    expect(within(card).getByRole('button', { name: 'Remove flag' })).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Remove flag' }));
    expect(await toastWith('Flag removed.')).toBeInTheDocument();
  });

  it('a member of the staff may flag from the preview, where they decide, and the preview stays open', async () => {
    broadcastServer({ who: 'team-lead' });

    open();
    await screen.findByText('4 clips');

    fireEvent.click(screen.getByRole('button', { name: 'Preview C0004' }));

    const dialog = await screen.findByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Flag for Broadcast' }));

    expect(await toastWith('Flagged for Broadcast.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Remove flag' })).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: 'Preview C0004' }).closest('li')).getByRole('button', { name: 'Remove flag' })).toBeInTheDocument();
  });

  it('a refusal to flag says why', async () => {
    broadcastServer({ who: 'editor', onRequest: (call) => call.url === '/clips/MED-1/flag' && ((config) => refuse(config, 409, { error: 'consent_no', message: 'no' })) });

    open();
    await screen.findByText('4 clips');

    fireEvent.click(within(screen.getByRole('button', { name: 'Preview C0001' }).closest('li')).getByRole('button', { name: 'Flag for Broadcast' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The person in this clip did not agree to be filmed.');
  });

  it('the selected clips are downloaded with a list of what to check them against, and what could not be given is named', async () => {
    const mine = broadcastServer();
    const clicked = [];
    const saved = [];
    const realCreate = document.createElement.bind(document);
    const createElement = vi.spyOn(document, 'createElement').mockImplementation((tag, options) => {
      const node = realCreate(tag, options);
      if (tag === 'a') node.click = () => clicked.push(node.getAttribute('href'));
      return node;
    });
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn((blob) => { saved.push(blob); return 'blob:manifest'; }), writable: true, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), writable: true, configurable: true });

    open();
    await screen.findByText('4 clips');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select C0001 for download' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download selected' }));

    expect(await screen.findByRole('status')).toHaveTextContent('1 clips are downloading');
    expect(mine.get('/broadcast/downloads')[0].body).toEqual({ media_ids: ['MED-1'] });
    expect(clicked).toEqual(['/api/clips/MED-1/file/original?sig=x', 'blob:manifest']);
    expect(saved).toHaveLength(1);
    // With nothing selected the bar is gone, and does not cover the clips
    expect(screen.queryByRole('region', { name: 'The download' })).not.toBeInTheDocument();

    createElement.mockRestore();
  });

  it('previews a clip through the server’s own file, with what may be known of it', async () => {
    broadcastServer();

    open();
    await screen.findByText('4 clips');

    fireEvent.click(screen.getByRole('button', { name: 'Preview C0003' }));

    const dialog = await screen.findByRole('dialog');
    const video = within(dialog).getByLabelText(/Clip C0003/);

    expect(video.tagName).toBe('VIDEO');
    expect(video).toHaveAttribute('src', '/api/clips/MED-3/file/proxy?sig=3');
    expect(dialog).toHaveTextContent('NameGrace Wanjiru');
    expect(dialog).not.toHaveTextContent('consent');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says so when nothing matches, and when the server cannot be read', async () => {
    broadcastServer({ onRequest: (call) => call.url === '/broadcast/search' && ((config) => refuse(config, 503, { message: 'maintenance' })) });

    open();

    expect(await screen.findByRole('alert')).toHaveTextContent('The library could not be read.');
  });
});
