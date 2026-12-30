import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, keepSignInFresh, onSignedOut, server } from '../api';
import { readSession } from '../session';

const HOUR_MS = 60 * 60_000;
const renewed = { status: 200, data: { authorization: { token: 'new', type: 'bearer', expires_in: HOUR_MS / 1000 } } };
const refused = { status: 401, data: { message: 'Unauthenticated.' } };

/** Stores a sign-in as an earlier sign-in or renewal left it. */
function signedInAs(token, expiresInMs = HOUR_MS) {
  localStorage.setItem('token', token);
  localStorage.setItem('token_expires_at', String(Date.now() + expiresInMs));
  localStorage.setItem('token_lifetime_ms', String(HOUR_MS));
}

/**
 * Stands in for the server: answers each call from what was sent, and keeps a
 * record of the calls.
 */
function fakeServer(answer) {
  const calls = [];

  const adapter = async (config) => {
    const call = { url: config.url, authorization: config.headers?.Authorization ?? null };
    calls.push(call);

    const { status, data } = answer(call);
    const response = { data, status, statusText: '', headers: {}, config };

    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);
    }

    return response;
  };

  return { adapter, calls };
}

const unreachable = async (config) => {
  throw new AxiosError('Network Error', 'ERR_NETWORK', config);
};

describe('the dashboard keeping its sign-in', () => {
  beforeEach(() => {
    localStorage.clear();
    signedInAs('old');
  });

  it('sends a refused request again with the renewed token', async () => {
    const refresh = fakeServer(() => renewed);
    const app = fakeServer((call) => (call.authorization === 'Bearer new' ? { status: 200, data: { event: null } } : refused));
    server.defaults.adapter = refresh.adapter;
    api.defaults.adapter = app.adapter;

    await expect(api.get('/events/active')).resolves.toEqual({ event: null });

    expect(app.calls.map((call) => `${call.url} ${call.authorization}`)).toEqual([
      '/events/active Bearer old',
      '/events/active Bearer new',
    ]);
    expect(refresh.calls).toEqual([{ url: '/auth/refresh', authorization: 'Bearer old' }]);
  });

  it('tells the app when the server ends the sign-in, and forgets the sign-in', async () => {
    server.defaults.adapter = fakeServer(() => ({ status: 401, data: { error: 'token_unusable' } })).adapter;
    api.defaults.adapter = fakeServer(() => refused).adapter;
    const listener = vi.fn();
    const stop = onSignedOut(listener);

    await expect(api.get('/dashboard/my-day')).rejects.toMatchObject({ message: 'Unauthenticated.' });

    expect(listener).toHaveBeenCalledWith('token_unusable');
    expect(readSession(localStorage)).toBeNull();

    stop();
  });

  it('passes a refusal on, and keeps the sign-in, when the server cannot be reached', async () => {
    server.defaults.adapter = unreachable;
    api.defaults.adapter = fakeServer(() => refused).adapter;
    const listener = vi.fn();
    const stop = onSignedOut(listener);

    await expect(api.get('/dashboard/my-day')).rejects.toMatchObject({ message: 'Unauthenticated.' });

    expect(listener).not.toHaveBeenCalled();
    expect(readSession(localStorage).token).toBe('old');

    stop();
  });

  it('never retries signing in or renewing', async () => {
    const refresh = fakeServer(() => ({ status: 401, data: { error: 'token_unusable' } }));
    const app = fakeServer(() => refused);
    server.defaults.adapter = refresh.adapter;
    api.defaults.adapter = app.adapter;

    await expect(api.post('/auth/login', { email: 'mary@example.com', password: 'secret' })).rejects.toMatchObject({
      message: 'Unauthenticated.',
    });
    await expect(server.post('/auth/refresh', {}, { headers: { Authorization: 'Bearer old' } })).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(app.calls).toHaveLength(1);
    expect(refresh.calls).toHaveLength(1);
  });

  it('replaces a token ahead of time once it is past half its life', async () => {
    signedInAs('old', -60_000);
    const refresh = fakeServer(() => renewed);
    server.defaults.adapter = refresh.adapter;

    await expect(keepSignInFresh()).resolves.toBe(true);

    expect(refresh.calls).toEqual([{ url: '/auth/refresh', authorization: 'Bearer old' }]);
    expect(readSession(localStorage).token).toBe('new');
  });

  it('leaves a young token alone', async () => {
    const refresh = fakeServer(() => renewed);
    server.defaults.adapter = refresh.adapter;

    await expect(keepSignInFresh()).resolves.toBe(true);

    expect(refresh.calls).toHaveLength(0);
    expect(readSession(localStorage).token).toBe('old');
  });
});
