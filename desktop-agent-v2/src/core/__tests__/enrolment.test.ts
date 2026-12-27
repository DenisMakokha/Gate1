import { describe, expect, it, vi } from 'vitest';
import { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { ApiClient } from '../apiClient';
import { enrol, waitForApproval, type DeviceDescription, type Enrolment } from '../device/enrolment';

const device: DeviceDescription = {
  deviceId: 'G1-1',
  deviceName: 'DESKTOP-A17',
  os: 'windows',
  osVersion: 'Windows 11 23H2',
  appVersion: '3.0.0',
};

function server(answer: (url?: string) => { status: number; data: unknown }) {
  const calls: Array<{ url?: string; body: unknown; device: unknown }> = [];

  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    calls.push({ url: config.url, body: config.data ? JSON.parse(String(config.data)) : null, device: config.headers['X-Agent-Id'] });

    const { status, data } = answer(config.url);
    const response: AxiosResponse = { data, status, statusText: '', headers: {}, config };

    if (status >= 400) throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);

    return response;
  };

  return { adapter, calls };
}

describe('a computer joining its server', () => {
  it.each([
    ['a device that joins', 201, { agent_id: 'EDT-042', enrollment_state: 'approved' }, { state: 'approved', agentId: 'EDT-042' }],
    ['a device known and still waiting', 200, { agent_id: 'EDT-043', enrollment_state: 'pending' }, { state: 'pending', agentId: 'EDT-043' }],
  ])('%s', async (_, status, data, expected) => {
    const { adapter, calls } = server(() => ({ status, data }));
    const api = new ApiClient('https://gate1.local/api', adapter);

    expect(await enrol(api, device)).toEqual(expected);
    expect(calls[0]).toEqual({ url: '/agent/enrol', body: device, device: undefined });
  });

  it.each([
    [
      "someone else's",
      409,
      { error: 'device_owned_by_other_user' },
      { state: 'owned-by-another' },
    ],
    [
      'withdrawn by an administrator',
      403,
      { error: 'device_revoked', agent_id: 'EDT-042', enrollment_state: 'revoked' },
      { state: 'revoked', agentId: 'EDT-042' },
    ],
    ['asked of a person not signed in', 401, { message: 'Unauthenticated.' }, { state: 'refused', reason: 'not-signed-in', message: 'Unauthenticated.' }],
    [
      'refused for a reason the server gives',
      403,
      { error: 'something_else', message: 'Not now.' },
      { state: 'refused', reason: 'server', message: 'Not now.' },
    ],
    ['failed on the server', 500, { message: 'Server Error' }, { state: 'refused', reason: 'server', message: 'Server Error' }],
    ['an answer that says nothing', 200, { hello: true }, { state: 'refused', reason: 'server', message: 'The server did not say whether this computer may join.' }],
  ])('%s', async (_, status, data, expected) => {
    const { adapter } = server(() => ({ status, data }));

    expect(await enrol(new ApiClient('https://gate1.local/api', adapter), device)).toEqual(expected);
  });

  it('is not reached, or is not who it was trusted to be', async () => {
    const gone = new ApiClient('https://gate1.local/api', async (config) => {
      throw new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED', config);
    });
    const impostor = new ApiClient('https://gate1.local/api', async (config) => {
      throw Object.assign(new AxiosError('certificate', 'ERR_TLS_CERT_ALTNAME_INVALID', config), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    });

    expect(await enrol(gone, device)).toEqual({ state: 'refused', reason: 'unreachable', message: 'connect ECONNREFUSED' });
    expect(await enrol(impostor, device)).toMatchObject({ state: 'refused', reason: 'identity' });
  });

  it('names itself on every call of the device flow once it has a number', async () => {
    const { adapter, calls } = server(() => ({ status: 200, data: { ok: true } }));
    const api = new ApiClient('https://gate1.local/api', adapter);

    api.setDevice('EDT-042');
    await api.deviceConfig();
    await api.deviceHeartbeat({ disk: { type: 'ssd' } });
    api.setDevice(null);
    await api.deviceConfig();

    expect(calls.map((call) => [call.url, call.device])).toEqual([
      ['/agent/device/config', 'EDT-042'],
      ['/agent/device/heartbeat', 'EDT-042'],
      ['/agent/device/config', undefined],
    ]);
  });
});

describe('waiting for an administrator', () => {
  it('asks again until the answer changes', async () => {
    const answers: Enrolment[] = [
      { state: 'pending', agentId: 'EDT-043' },
      { state: 'pending', agentId: 'EDT-043' },
      { state: 'approved', agentId: 'EDT-043' },
    ];
    const ask = vi.fn(async () => answers.shift() as Enrolment);
    const sleeps: number[] = [];

    expect(await waitForApproval(ask, { intervalMs: 5_000, sleep: async (ms) => { sleeps.push(ms); } })).toEqual({ state: 'approved', agentId: 'EDT-043' });
    expect(ask).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([5_000, 5_000]);
  });

  it('stops when the person gives up', async () => {
    const controller = new AbortController();
    const ask = vi.fn(async (): Promise<Enrolment> => {
      controller.abort();

      return { state: 'pending', agentId: 'EDT-043' };
    });

    expect(await waitForApproval(ask, { signal: controller.signal, sleep: async () => undefined })).toMatchObject({ state: 'refused' });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('does not wait when the answer is already final', async () => {
    const ask = async (): Promise<Enrolment> => ({ state: 'revoked', agentId: 'EDT-043' });

    expect(await waitForApproval(ask, { sleep: async () => { throw new Error('must not wait'); } })).toEqual({ state: 'revoked', agentId: 'EDT-043' });
  });
});
