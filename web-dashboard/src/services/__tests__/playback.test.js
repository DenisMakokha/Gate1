import { describe, expect, it } from 'vitest';
import { AxiosError } from 'axios';
import { api } from '../api';
import { playbackService, sourceOf, sourceRefused } from '../playback';

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

describe('what the server said about a clip', () => {
  it('is a preview from the server when there is one', () => {
    expect(sourceOf({ proxy_url: '/p', source: { type: 'server_proxy', label: 'Preview from the server', url: '/p', available: true } }))
      .toEqual({ available: true, type: 'server_proxy', label: 'Preview from the server', url: '/p', note: null });
  });

  it('is the server’s reason when there is none, with what it means to the person waiting', () => {
    expect(sourceOf({ source: { type: 'offline', label: "Only on the editor's machine", url: null, available: false } }))
      .toEqual({ available: false, type: 'offline', label: "Only on the editor's machine", url: null, note: 'It has not reached the server yet; it is still on the editor’s computer.' });
    expect(sourceOf({ source: { type: 'preparing', label: 'The preview is being made', url: null, available: false } }).note).toBe('Come back in a few minutes.');
    expect(sourceOf({ source: { type: 'failed', label: 'The preview could not be made', url: null, available: false } }).note).toBe('The footage itself is safe on the server. Tell an administrator.');
    // A reason the page has not heard of still shows the server's own words
    expect(sourceOf({ source: { type: 'elsewhere', label: 'Somewhere else', url: null, available: false } })).toEqual({ available: false, type: 'elsewhere', label: 'Somewhere else', url: null, note: null });
  });

  it('never says a link is playable without a link', () => {
    expect(sourceOf({ source: { type: 'server_proxy', label: 'Preview from the server', url: null, available: true } }).available).toBe(false);
    expect(sourceOf({ source: { type: 'server_proxy', label: 'Preview from the server', url: '/p', available: false } }).available).toBe(false);
    expect(sourceOf(null)).toEqual({ available: false, type: 'offline', label: 'This clip cannot be watched.', url: null, note: 'It has not reached the server yet; it is still on the editor’s computer.' });
  });

  it('is the server’s own sentence when it refused', () => {
    expect(sourceRefused({ error: 'not_your_clip', message: 'Only the editor of a clip watches it.' })).toEqual({ available: false, type: 'refused', label: 'Only the editor of a clip watches it.', url: null, note: null });
    expect(sourceRefused(undefined).label).toBe('You cannot watch this clip.');
  });
});

describe('asking the server about a clip', () => {
  it('asks the path the players share, and answers with the word even when the server refuses', async () => {
    const asked = [];

    api.defaults.adapter = async (config) => {
      asked.push(config.url);

      if (config.url === '/media/MED-7/playback-source') return answer(config, 200, { source: { type: 'server_proxy', label: 'Preview from the server', url: '/p', available: true } });

      throw new AxiosError('Request failed with status code 403', '403', config, {}, answer(config, 403, { error: 'not_your_clip', message: 'No.' }));
    };

    await expect(playbackService.source('MED-7')).resolves.toMatchObject({ available: true, url: '/p' });
    await expect(playbackService.source('MED-8')).resolves.toMatchObject({ available: false, type: 'refused', label: 'No.' });
    expect(asked).toEqual(['/media/MED-7/playback-source', '/media/MED-8/playback-source']);
  });
});
