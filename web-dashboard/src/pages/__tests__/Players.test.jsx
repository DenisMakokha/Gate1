import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../services/api';
import { PlaybackModal } from '../Search';
import { IssuePlaybackModal } from '../Issues';

const clip = { media_id: 'MED-1', filename: 'GRACE_WANJIRU_34_ASTHMA_NAIROBI__C0001.mp4', created_at: '2026-12-28T10:00:00.000000Z' };

const link = 'http://localhost/api/clips/MED-1/file/proxy?sig=x';
const proxy = { media_id: 'MED-1', proxy_url: link, original_url: null, thumb_url: null, expires_at: '2026-12-28T11:10:00.000000Z', proxy_state: 'ready' };

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server's word on the clip, for every player. */
function server(say, onLogged = null) {
  const asked = [];

  api.defaults.adapter = async (config) => {
    asked.push({ url: config.url, body: config.data ? JSON.parse(config.data) : null });

    if (config.url === '/media/MED-1/playback-source') return say(config);
    if (config.url === '/media/MED-1/log-playback') return answer(config, 200, { status: 'logged' });

    return answer(config, 200, {});
  };

  return { asked, logged: () => asked.find((call) => call.url === '/media/MED-1/log-playback')?.body };
}

const ready = (config) => answer(config, 200, { ...proxy, source: { type: 'server_proxy', label: 'Preview from the server', url: link, available: true } });
const notYet = (type, label) => (config) => answer(config, 200, { ...proxy, proxy_url: null, source: { type, label, url: null, available: false } });

describe('the players of the staff', () => {
  it('the Search player plays the clip from the server’s own preview, and logs who watched', async () => {
    const mine = server(ready);

    render(<PlaybackModal media={clip} user={{ name: 'QA Mary', role: 'qa-lead' }} onClose={() => {}} />);

    expect(await screen.findByText('Preview from the server')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play Video' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play Video' }));

    await waitFor(() => expect(mine.logged()).toEqual({ source: 'server_proxy', reason: 'admin_oversight' }));
    expect(document.querySelector('video')).toHaveAttribute('src', link);
  });

  it('says what the server says when there is no preview yet, in its words, and offers no play and no download', async () => {
    server(notYet('preparing', 'The preview is being made'));

    render(<PlaybackModal media={clip} canDownload onClose={() => {}} />);

    // The server's words, in the header and where the picture would be
    expect(await screen.findAllByText('The preview is being made')).toHaveLength(2);
    expect(screen.getByText('Come back in a few minutes.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play Video' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });

  it('a person who may not watch the clip is told so by the server’s own sentence', async () => {
    server((config) => refuse(config, 403, { error: 'not_your_clip', message: 'Only the editor of a clip watches it, or the staff who review footage.' }));

    render(<PlaybackModal media={clip} onClose={() => {}} />);

    expect(await screen.findAllByText('Only the editor of a clip watches it, or the staff who review footage.')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Play Video' })).not.toBeInTheDocument();
  });

  it('the Issues player plays the clip from the server’s own preview', async () => {
    server(ready);

    render(<IssuePlaybackModal issue={{ issue_id: 'ISS-1', media: clip }} onClose={() => {}} />);

    await waitFor(() => expect(document.querySelector('video')).toHaveAttribute('src', link));
    expect(screen.queryByText('Asking the server…')).not.toBeInTheDocument();
  });

  it('the Issues player says why there is nothing to play, and what to do', async () => {
    server(notYet('failed', 'The preview could not be made'));

    render(<IssuePlaybackModal issue={{ issue_id: 'ISS-1', media: clip }} onClose={() => {}} />);

    expect(await screen.findByText('The preview could not be made')).toBeInTheDocument();
    expect(screen.getByText('The footage itself is safe on the server. Tell an administrator.')).toBeInTheDocument();
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });

  it('an issue without a clip says so instead of asking forever', async () => {
    const mine = server(ready);

    render(<IssuePlaybackModal issue={{ issue_id: 'ISS-2', media: null }} onClose={() => {}} />);

    expect(await screen.findByText('This issue has no clip to watch.')).toBeInTheDocument();
    expect(mine.asked).toHaveLength(0);
  });

  it('closing a player while the server is still answering changes nothing afterwards', async () => {
    let land;

    api.defaults.adapter = (config) => new Promise((resolve) => { land = () => resolve(answer(config, 200, { ...proxy, source: { type: 'server_proxy', label: 'Preview from the server', url: link, available: true } })); });

    const view = render(<IssuePlaybackModal issue={{ issue_id: 'ISS-1', media: clip }} onClose={() => {}} />);

    await waitFor(() => expect(land).toBeTypeOf('function'));
    view.unmount();
    land();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });
});
