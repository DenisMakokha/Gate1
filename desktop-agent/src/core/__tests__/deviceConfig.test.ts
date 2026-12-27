import { describe, expect, it, vi } from 'vitest';
import { DeviceConfig, type DeviceConfigAnswer } from '../config/deviceConfig';

const FIRST: DeviceConfigAnswer = {
  server_time: '2026-12-27T20:00:00Z',
  config_version: 1743011523,
  device: { agent_id: 'EDT-042', device_type: 'editor', enrollment_state: 'approved' },
  event: { id: 7, code: '2027-01-NAIROBI', name: 'Nairobi 2027', status: 'active', closeout_state: 'not_started', timezone: 'Africa/Nairobi' },
  policies: {
    clear_card_enabled: true,
    stale_after_seconds: 90,
    upload: { slots: 8, chunk_bytes: 16777216, per_editor_mb_s: 60, parallel_per_editor: 2 },
    ingest: { extensions: ['mp4', 'mov', 'mts'], sidecars: ['jpg', 'thm'] },
  },
};

const LATER: DeviceConfigAnswer = {
  ...FIRST,
  config_version: 1743011600,
  event: null,
  policies: { ...FIRST.policies, clear_card_enabled: false },
};

function made(kept: unknown = null, answers: DeviceConfigAnswer[] = [FIRST]) {
  const state = { kept, failures: [] as unknown[] };
  const deps = {
    fetch: vi.fn(async () => {
      const next = answers.shift();
      if (next === undefined) throw new Error('server unreachable');
      return next;
    }),
    read: () => state.kept,
    keep: vi.fn((answer: DeviceConfigAnswer) => { state.kept = answer; }),
    onFailure: (error: unknown) => { state.failures.push(error); },
  };
  return { deps, state, config: new DeviceConfig(deps) };
}

describe('before the server was asked', () => {
  it('nothing is known, and any version heard of asks for the answer', () => {
    const { config } = made();

    expect(config.get()).toBeNull();
    expect(config.policies()).toEqual({});
    expect(config.meeting()).toBeNull();
    expect(config.stale(1743011523)).toBe(true);
    expect(config.stale(undefined)).toBe(true);
  });

  it('what was kept from the last run is the answer until a new one comes', () => {
    const { config } = made(FIRST);

    expect(config.get()).toEqual(FIRST);
    expect(config.policies().ingest?.extensions).toEqual(['mp4', 'mov', 'mts']);
    expect(config.meeting()).toEqual({ id: 7, code: '2027-01-NAIROBI', name: 'Nairobi 2027' });
    expect(config.stale(FIRST.config_version)).toBe(false);
    expect(config.stale(FIRST.config_version + 1)).toBe(true);
  });

  it.each([
    undefined,
    'settings',
    { event: null, policies: {} },
    { config_version: '1743011523', event: null, policies: {} },
    { config_version: Number.NaN, event: null, policies: {} },
    { config_version: 5, event: null },
  ])('what was kept is not taken for an answer when it is %j', (kept) => {
    expect(new DeviceConfig({ fetch: async () => FIRST, read: () => kept, keep: () => undefined }).get()).toBeNull();
  });
});

describe('asking the server', () => {
  it('keeps the answer, and everything is read from it', async () => {
    const { config, deps } = made(null, [FIRST, LATER]);

    await expect(config.refresh()).resolves.toEqual(FIRST);
    expect(deps.keep).toHaveBeenCalledWith(FIRST);
    expect(config.meeting()).toEqual({ id: 7, code: '2027-01-NAIROBI', name: 'Nairobi 2027' });
    expect(config.policies().clear_card_enabled).toBe(true);

    await expect(config.refresh()).resolves.toEqual(LATER);
    expect(config.meeting()).toBeNull();
    expect(config.policies().clear_card_enabled).toBe(false);
    expect(config.policies().ingest?.extensions).toEqual(['mp4', 'mov', 'mts']);
    expect(config.stale(LATER.config_version)).toBe(false);
  });

  it('a server that could not be asked leaves what was there, and says so', async () => {
    const { config, deps, state } = made(FIRST, []);

    await expect(config.refresh()).resolves.toBeNull();
    expect(deps.keep).not.toHaveBeenCalled();
    expect(config.get()).toEqual(FIRST);
    expect(state.failures).toEqual([new Error('server unreachable')]);
  });

  it('an answer that is not one is not kept', async () => {
    const notAnAnswer = { ok: true } as unknown as DeviceConfigAnswer;
    const { config, deps, state } = made(FIRST, [notAnAnswer]);

    await expect(config.refresh()).resolves.toBeNull();
    expect(deps.keep).not.toHaveBeenCalled();
    expect(config.get()).toEqual(FIRST);
    expect(state.failures[0]).toBeInstanceOf(Error);
  });

  it('works without anyone to tell of a failure', async () => {
    const config = new DeviceConfig({ fetch: async () => { throw new Error('down'); }, read: () => null, keep: () => undefined });

    await expect(config.refresh()).resolves.toBeNull();
  });
});
