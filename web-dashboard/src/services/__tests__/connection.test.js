import { AxiosError } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { getConnection, noteAnswered, noteUnreachable, onConnectionChange } from '../connection';

const HOUR_MS = 60 * 60_000;

function signedIn() {
  localStorage.setItem('token', 'old');
  localStorage.setItem('token_expires_at', String(Date.now() + HOUR_MS));
  localStorage.setItem('token_lifetime_ms', String(HOUR_MS));
}

/** Stands in for the server: every call gets the given answer. */
function answering(status, data) {
  return async (config) => {
    const response = { data, status, statusText: '', headers: {}, config };

    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);
    }

    return response;
  };
}

const unreachable = async (config) => {
  throw new AxiosError('Network Error', 'ERR_NETWORK', config);
};

describe('what the dashboard knows about reaching the server', () => {
  beforeEach(() => {
    localStorage.clear();
    signedIn();
    // A young token is not renewed, so a refused call is not retried
    api.defaults.adapter = unreachable;
  });

  it('is learned from the calls, and told to the dashboard when it changes', async () => {
    const listener = vi.fn();
    const stop = onConnectionChange(listener);

    noteAnswered(1_000);
    expect(getConnection()).toEqual({ reachable: true, lastAnswerAt: 1_000, maintenance: false });

    // The clock of the last answer moves on quietly while the server keeps answering
    listener.mockClear();
    noteAnswered(2_000);
    expect(listener).not.toHaveBeenCalled();
    expect(getConnection().lastAnswerAt).toBe(2_000);

    await expect(api.get('/events/active')).rejects.toMatchObject({ code: 'ERR_NETWORK' });
    expect(getConnection()).toEqual({ reachable: false, lastAnswerAt: 2_000, maintenance: false });
    expect(listener).toHaveBeenCalledTimes(1);

    // Failing again changes nothing, so nothing is told again
    listener.mockClear();
    await expect(api.get('/events/active')).rejects.toMatchObject({ code: 'ERR_NETWORK' });
    expect(listener).not.toHaveBeenCalled();

    api.defaults.adapter = answering(200, { event: null });
    await expect(api.get('/events/active')).resolves.toEqual({ event: null });
    expect(getConnection()).toMatchObject({ reachable: true, maintenance: false });
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
  });

  it.each([
    [500, false],
    [502, true],
    [503, true],
    [504, true],
  ])('reads %i as %s the server being gone', async (status, gone) => {
    noteAnswered(1_000);
    api.defaults.adapter = answering(status, { message: 'Server Error' });

    await expect(api.get('/events/active')).rejects.toMatchObject({ message: 'Server Error' });

    expect(getConnection().reachable).toBe(!gone);
    expect(getConnection().maintenance).toBe(status === 503);
  });

  it('hears a refusal as an answer: the server is there', async () => {
    noteUnreachable();
    api.defaults.adapter = answering(403, { error: 'account_not_active' });

    await expect(api.get('/auth/me')).rejects.toMatchObject({ error: 'account_not_active' });

    expect(getConnection().reachable).toBe(true);
  });

  it('lets a page know the status of what it caught, without showing it to anything that lists the answer', async () => {
    api.defaults.adapter = answering(422, { message: 'The provided credentials are incorrect.', errors: { email: ['The provided credentials are incorrect.'] } });

    const caught = await api.post('/auth/login', { email: 'mary@example.com', password: 'no' }).catch((error) => error);

    expect(caught.status).toBe(422);
    expect(caught.message).toBe('The provided credentials are incorrect.');
    expect(Object.keys(caught)).toEqual(['message', 'errors']);
    expect(JSON.stringify(caught)).toBe('{"message":"The provided credentials are incorrect.","errors":{"email":["The provided credentials are incorrect."]}}');
  });
});
