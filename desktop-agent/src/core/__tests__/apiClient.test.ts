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

describe('ApiClient sending a clip up in pieces', () => {
  type Sent = { method: string | undefined; url: string | undefined; token: string | undefined; offset: string | undefined; type: string | undefined; body: unknown; data: unknown };

  /** Stands in for the server and keeps each call as it was made */
  function stood(answer: (sent: Sent) => Answer) {
    const sent: Sent[] = [];

    const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      const call: Sent = {
        method: config.method, url: config.url,
        token: config.headers['X-Upload-Token'] as string | undefined, offset: config.headers['X-Upload-Offset'] as string | undefined,
        type: config.headers['Content-Type'] as string | undefined, body: config.data, data: typeof config.data === 'string' ? JSON.parse(config.data) : undefined,
      };

      sent.push(call);

      const { status, data } = answer(call);
      const response: AxiosResponse = { data, status, statusText: '', headers: {}, config };

      if (status >= 400) throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);

      return response;
    };

    return { adapter, sent };
  }

  it('asks for the upload, sends each piece as it is with its token and offset, and says the file is all there', async () => {
    const stored = { media_id: 'MED-1', duplicate_of: null, storage_state: 'stored' };
    const { adapter, sent } = stood((call) => ({ status: 200, data: call.method === 'post' && call.url?.endsWith('/upload/init') ? { upload_id: 7, token: 't1', offset: 0, chunk_bytes: 1000, waiting: null } : call.method === 'put' ? { offset: 1000 } : stored }));

    const api = new ApiClient('https://server.test', adapter);
    const body = Buffer.alloc(1000, 7);

    expect(await api.uploadInit('MED-1', { size_bytes: 2500, sha256: 'a'.repeat(64) })).toMatchObject({ token: 't1', offset: 0 });
    expect(await api.uploadChunk('MED-1', { token: 't1', offset: 0, body })).toEqual({ offset: 1000 });
    expect(await api.uploadComplete('MED-1', { token: 't1' })).toEqual(stored);
    await api.uploadCancel('MED-1', { token: 't1' });

    expect(sent.map((call) => [call.method, call.url, call.token, call.offset, call.type])).toEqual([
      ['post', '/agent/clips/MED-1/upload/init', undefined, undefined, 'application/json'],
      ['put', '/agent/clips/MED-1/upload', 't1', '0', 'application/octet-stream'],
      ['post', '/agent/clips/MED-1/upload/complete', 't1', undefined, 'application/json'],
      ['post', '/agent/clips/MED-1/upload/cancel', 't1', undefined, 'application/json'],
    ]);
    expect(sent[0].data).toEqual({ size_bytes: 2500, sha256: 'a'.repeat(64) });

    // The piece is the bytes of the file, not JSON of them
    expect(Buffer.isBuffer(sent[1].body)).toBe(true);
    expect(sent[1].body).toEqual(body);
  });

  it('throws the server’s refusal as it came, for the queue to read', async () => {
    const { adapter } = stood(() => ({ status: 409, data: { error: 'offset_mismatch', offset: 500 } }));
    const api = new ApiClient('https://server.test', adapter);

    await expect(api.uploadChunk('MED-1', { token: 't1', offset: 1000, body: Buffer.alloc(10) })).rejects.toMatchObject({ response: { status: 409, data: { error: 'offset_mismatch', offset: 500 } } });
  });
});

describe('ApiClient and the working folder watched', () => {
  it('takes files in as they were hashed, and tells of a copy deleted', async () => {
    const sent: Array<{ method: string | undefined; url: string | undefined; data: unknown }> = [];

    const adapter: AxiosAdapter = async (config) => {
      // What axios sends is JSON text by then
      sent.push({ method: config.method, url: config.url, data: typeof config.data === 'string' ? JSON.parse(config.data) : config.data });

      return { data: { ok: true }, status: 201, statusText: '', headers: {}, config };
    };

    const api = new ApiClient('https://server.test', adapter);
    const files = [{ name: 'A.MP4', path: '/copies/A.MP4', size_bytes: 10, sha256: 'a'.repeat(64), mtime: 1 }];

    await api.manualCopies(files);
    await api.agentDeleted('MED-1', { path: '/copies/A.MP4', detected_at: '2026-12-28T10:00:00.000Z' });

    expect(sent.map((call) => [call.method, call.url])).toEqual([['post', '/agent/manual-copies'], ['post', '/agent/clips/MED-1/deleted']]);
    expect(sent[0].data).toEqual({ files });
    expect(sent[1].data).toEqual({ path: '/copies/A.MP4', detected_at: '2026-12-28T10:00:00.000Z' });
  });
});
