import { describe, expect, it } from 'vitest';
import { apiUrlFor, normalizeServerUrl, settleServerUrl } from '../config/serverConfig';

describe('the server address, as a person types it', () => {
  it.each([
    ['gate1.local', 'https://gate1.local'],
    ['  Gate1.Local/  ', 'https://gate1.local'],
    ['https://gate1.local', 'https://gate1.local'],
    ['https://gate1.local/', 'https://gate1.local'],
    ['https://gate1.local/api', 'https://gate1.local'],
    ['https://api.gate1.cloud/api/', 'https://api.gate1.cloud'],
    ['10.0.0.5', 'https://10.0.0.5'],
    ['https://nas-01:8443', 'https://nas-01:8443'],
    ['HTTPS://GATE1.LOCAL', 'https://gate1.local'],
  ])('reads %j as %s', (typed, url) => {
    expect(normalizeServerUrl(typed)).toEqual({ ok: true, url });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['https://', 'no-host'],
    ['gate1 local', 'no-host'],
    ['http://gate1.local', 'not-https'],
    ['ftp://gate1.local', 'not-https'],
    ['https://mary:secret@gate1.local', 'has-credentials'],
    ['https://gate1.local/dashboard', 'has-path'],
    ['https://gate1.local/api/v2', 'has-path'],
  ])('says what is wrong with %j', (typed, reason) => {
    expect(normalizeServerUrl(typed)).toEqual({ ok: false, reason });
  });

  it('hangs the API off the address', () => {
    expect(apiUrlFor('https://gate1.local')).toBe('https://gate1.local/api');
  });
});

describe('the address an install settles on when it starts', () => {
  const before = { apiUrl: 'https://api.gate1.cloud/api' };

  it('is the one already set', () => {
    const settings = { ...before, serverUrl: 'https://nas-01' };

    expect(settleServerUrl(settings, true)).toBe(settings);
  });

  it('stays the cloud for an install that was at work there before addresses became settings', () => {
    expect(settleServerUrl(before, true)).toEqual({ ...before, serverUrl: 'https://api.gate1.cloud' });
  });

  it('is none for a fresh install, so that the first run asks', () => {
    expect(settleServerUrl(before, false)).toEqual(before);
    expect(settleServerUrl({}, false)).toEqual({});
    expect(settleServerUrl({}, true).serverUrl).toBeUndefined();
  });
});
