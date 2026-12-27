import { describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { ApiClient } from '../apiClient';

type Call = { url: string | undefined; authorization: string | undefined };

type Answer = { status: number; data: unknown };

/**
 * Stands in for the server: answers each call from what was sent and keeps
 * a record of the calls.
 */
function server(answer: (call: Call) => Answer) {
  const calls: Call[] = [];

  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const call = { url: config.url, authorization: config.headers.Authorization as string | undefined };
    calls.push(call);

    const { status, data } = answer(call);
    const response: AxiosResponse = { data, status, statusText: '', headers: {}, config };

    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);
    }

    return response;
  };

  return { adapter, calls };
}

const renewed = { status: 200, data: { authorization: { token: 'new', type: 'bearer', expires_in: 3600 } } };
const refused = { status: 401, data: { error: 'token_unusable' } };

describe('ApiClient renewing a refused token', () => {
  it('sends the request again with the renewed token', async () => {
    let clipsAnswered = 0;
    const { adapter, calls } = server((call) => {
      if (call.url === '/auth/refresh') return renewed;

      // The clip is refused with the old token and accepted with the new one
      clipsAnswered++;
      return call.authorization === 'Bearer new' ? { status: 200, data: { ok: true } } : refused;
    });

    const client = new ApiClient('https://gate1.test/api', adapter);
    client.setToken('old');
    client.renewToken = async () => {
      client.setToken((await client.renewSignIn('old')).token);
      return true;
    };

    await expect(client.request({ method: 'POST', url: '/media/batch-sync', data: { files: [] } })).resolves.toEqual({ ok: true });

    expect(calls.map((call) => `${call.url} ${call.authorization}`)).toEqual([
      '/media/batch-sync Bearer old',
      '/auth/refresh Bearer old',
      '/media/batch-sync Bearer new',
    ]);
    expect(clipsAnswered).toBe(2);
  });

  it('does not send it again when the person has to sign in again', async () => {
    const { adapter, calls } = server(() => refused);

    const client = new ApiClient('https://gate1.test/api', adapter);
    client.setToken('old');
    client.renewToken = async () => false;

    await expect(client.request({ method: 'GET', url: '/auth/me' })).rejects.toThrow();

    expect(calls).toHaveLength(1);
  });

  it('sends a request again at most once', async () => {
    const renewToken = vi.fn(async () => true);
    const { adapter, calls } = server(() => refused);

    const client = new ApiClient('https://gate1.test/api', adapter);
    client.setToken('old');
    client.renewToken = renewToken;

    await expect(client.request({ method: 'GET', url: '/auth/me' })).rejects.toThrow();

    expect(calls.filter((call) => call.url === '/auth/me')).toHaveLength(2);
    expect(renewToken).toHaveBeenCalledTimes(1);
  });

  it('never retries signing in or renewing', async () => {
    const renewToken = vi.fn(async () => true);
    const { adapter, calls } = server(() => refused);

    const client = new ApiClient('https://gate1.test/api', adapter);
    client.setToken('old');
    client.renewToken = renewToken;

    await expect(client.login('mary@example.com', 'secret')).rejects.toThrow();
    await expect(client.renewSignIn('old')).rejects.toThrow();

    expect(calls.map((call) => call.url)).toEqual(['/auth/login', '/auth/refresh']);
    expect(renewToken).not.toHaveBeenCalled();
  });

  it('passes a refusal on when no renewal is set up', async () => {
    const { adapter, calls } = server(() => refused);

    const client = new ApiClient('https://gate1.test/api', adapter);

    await expect(client.request({ method: 'GET', url: '/auth/me' })).rejects.toThrow();

    expect(calls).toHaveLength(1);
  });

  it('sends the token being replaced when renewing', async () => {
    const { adapter, calls } = server(() => renewed);

    const client = new ApiClient('https://gate1.test/api', adapter);

    await expect(client.renewSignIn('old')).resolves.toMatchObject({ token: 'new', expires_in: 3600 });
    expect(calls).toEqual([{ url: '/auth/refresh', authorization: 'Bearer old' }]);
  });
});

describe('ApiClient before a server is chosen', () => {
  it('sends nothing anywhere: there is no address in the agent to fall back to', async () => {
    const { adapter, calls } = server(() => ({ status: 200, data: { online: true } }));
    const client = new ApiClient(null, adapter);

    await expect(client.request({ method: 'GET', url: '/agent/device/config' })).rejects.toThrow('No server has been chosen for this install.');
    expect(calls).toEqual([]);

    client.setServer('https://gate1.local/api');
    await client.ping();
    expect(calls.map((call) => call.url)).toEqual(['/health']);
  });
});
