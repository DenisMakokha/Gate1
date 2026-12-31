import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../apiClient';
import type { PresentedIdentity } from '../config/certificatePin';
import type { WorkingFolderReport } from '../device/workingFolder';
import type { Gate1Config } from '../store';
import { askAgain, changeWorkingFolder, checkServer, createFolder, inspectFolder, joinServer, onboardingDefaults, signIn, trustServer, type OnboardingDeps, type Settings } from '../device/onboarding';

function settingsWith(config: Gate1Config): Settings & { saved: Gate1Config[] } {
  let current = config;

  return {
    saved: [],
    get: () => current,
    set(next) {
      current = next;
      this.saved.push(next);
    },
  };
}

/** The client as the first run uses it, recording what it was told. */
function fakeApi(answers: { online?: boolean; enrolment?: { status: number; data: unknown } }) {
  const api = {
    servers: [] as Array<{ url: string; pinned: boolean }>,
    devices: [] as Array<string | null>,
    enrols: [] as Array<Record<string, unknown>>,
    setServer(url: string, agent?: unknown) {
      this.servers.push({ url, pinned: Boolean(agent) });
    },
    async ping() {
      return { online: answers.online ?? true, latencyMs: 1 };
    },
    setDevice(id: string | null) {
      this.devices.push(id);
    },
    async enrolDevice(payload: Record<string, unknown>) {
      this.enrols.push(payload);

      if (answers.enrolment && answers.enrolment.status >= 400) {
        throw Object.assign(new Error('refused'), { response: { status: answers.enrolment.status, data: answers.enrolment.data } });
      }

      return (answers.enrolment as { data: unknown } | undefined)?.data ?? { agent_id: 'EDT-042', enrollment_state: 'approved' };
    },
  };

  return api;
}

const caPem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
const pinned: PresentedIdentity = { ok: true, kind: 'pinned', fingerprint: 'sha256/abc=', caPem, validTo: 'Dec 27 12:00:00 2027 GMT' };
const systemTrusted: PresentedIdentity = { ok: true, kind: 'system-trusted' };

function deps(overrides: Partial<OnboardingDeps> & { settings?: Settings; api?: ReturnType<typeof fakeApi> } = {}): OnboardingDeps {
  const { settings, api, ...rest } = overrides;

  return {
    api: (api ?? fakeApi({})) as unknown as ApiClient,
    settings: settings ?? settingsWith({ apiUrl: 'https://api.gate1.cloud/api' }),
    deviceId: () => 'G1-1',
    appVersion: '3.0.0',
    platform: 'darwin',
    home: '/Users/mary',
    productVersion: '26.5.2',
    run: async () => '',
    ...rest,
  } as OnboardingDeps;
}

describe('what the first screen is filled with', () => {
  it('offers the venue\'s server and the default folder to a new install, with start at login on', () => {
    expect(onboardingDefaults(deps())).toEqual({
      serverUrl: 'https://gate1.local',
      serverAlreadyChosen: false,
      workingFolder: '/Users/mary/Movies/Gate1',
      computerName: expect.any(String),
      platform: 'macos',
      appVersion: '3.0.0',
      startAtLogin: true,
      neededFreeGb: 100,
    });
  });

  it('starts from what this install already chose, when the first run is opened again', () => {
    const settings = settingsWith({ apiUrl: 'x', serverUrl: 'https://nas-01', workingRoot: '/Volumes/Work/Gate1', autoStart: false });

    expect(onboardingDefaults(deps({ settings, platform: 'win32' }))).toMatchObject({
      serverUrl: 'https://nas-01',
      serverAlreadyChosen: true,
      workingFolder: '/Volumes/Work/Gate1',
      startAtLogin: false,
      platform: 'windows',
    });
  });
});

describe('the second screen: the server', () => {
  it('says what is wrong with the address before looking anywhere', async () => {
    expect(await checkServer(deps(), 'http://nas')).toEqual({ ok: false, reason: 'not-https' });
    expect(await checkServer(deps(), 'nas/dashboard')).toEqual({ ok: false, reason: 'has-path' });
  });

  it('shows the authority\'s fingerprint for a server certified by Gate 1\'s own, and nothing for one the computer believes', async () => {
    expect(await checkServer(deps({ inspect: async () => pinned }), 'nas-01')).toEqual({ ok: true, kind: 'pinned', fingerprint: 'sha256/abc=', validTo: 'Dec 27 12:00:00 2027 GMT' });
    expect(await checkServer(deps({ inspect: async () => systemTrusted }), 'nas-01')).toEqual({ ok: true, kind: 'system-trusted' });
    expect(await checkServer(deps({ inspect: async () => ({ ok: false, reason: 'authority-not-issued' }) }), 'nas-01')).toEqual({ ok: false, reason: 'authority-not-issued' });
  });
});

describe('the person trusting the server', () => {
  it('sends everything from then on through that authority, and saves only once the server has answered through it', async () => {
    const api = fakeApi({ online: true });
    const settings = settingsWith({ apiUrl: 'x' });
    const trusted = await trustServer(deps({ api, settings, inspect: async () => pinned }), { serverUrl: 'nas-01', fingerprint: 'sha256/abc=' });

    expect(trusted).toEqual({ ok: true });
    expect(api.servers).toEqual([{ url: 'https://nas-01/api', pinned: true }]);
    expect(settings.saved).toHaveLength(1);
    expect(settings.get()).toMatchObject({ serverUrl: 'https://nas-01', certificate: { caPem, fingerprint: 'sha256/abc=', trustedAtIso: expect.any(String) } });
  });

  it('refuses when the authority changed between what was shown and this moment, saving nothing', async () => {
    const api = fakeApi({ online: true });
    const settings = settingsWith({ apiUrl: 'x' });

    expect(await trustServer(deps({ api, settings, inspect: async () => pinned }), { serverUrl: 'nas-01', fingerprint: 'sha256/something-else=' })).toEqual({ ok: false, reason: 'changed' });
    expect(api.servers).toEqual([]);
    expect(settings.saved).toEqual([]);
  });

  it('saves nothing when the server does not answer through the pin', async () => {
    const api = fakeApi({ online: false });
    const settings = settingsWith({ apiUrl: 'x' });

    expect(await trustServer(deps({ api, settings, inspect: async () => pinned }), { serverUrl: 'nas-01', fingerprint: 'sha256/abc=' })).toEqual({ ok: false, reason: 'unreachable' });
    expect(settings.saved).toEqual([]);
  });

  it('asks no pin of a server the computer believes', async () => {
    const api = fakeApi({ online: true });
    const settings = settingsWith({ apiUrl: 'x' });

    expect(await trustServer(deps({ api, settings, inspect: async () => systemTrusted }), { serverUrl: 'api.gate1.cloud', fingerprint: '' })).toEqual({ ok: true });
    expect(api.servers).toEqual([{ url: 'https://api.gate1.cloud/api', pinned: false }]);
    expect(settings.get().certificate).toBeUndefined();
  });
});

describe('the fifth screen: this computer', () => {
  it('remembers the folder and the login item, and joins with what was found about the disk', async () => {
    const api = fakeApi({ enrolment: { status: 201, data: { agent_id: 'EDT-042', enrollment_state: 'approved' } } });
    const settings = settingsWith({ apiUrl: 'x', serverUrl: 'https://nas-01', certificate: { caPem, fingerprint: 'sha256/abc=', trustedAtIso: 'now' } });
    const applyAutoStart = vi.fn(async () => ({ ok: true as const }));
    const folder = mkdtempSync(join(tmpdir(), 'gate1-onboard-'));

    try {
      const result = await joinServer(deps({ api, settings, run: async () => { throw new Error('no disk said anything'); } }), {
        name: 'Mary\'s Mac',
        startAtLogin: true,
        workingFolder: folder,
        applyAutoStart,
      });

      expect(result.enrolment).toEqual({ state: 'approved', agentId: 'EDT-042' });
      expect(result.folder).toMatchObject({ exists: true, diskType: 'unknown', encryption: 'unknown' });
      expect(applyAutoStart).toHaveBeenCalledWith(true);
      // And what was found about the disk is kept with the folder, for every heartbeat to say
      expect(settings.get()).toMatchObject({ workingRoot: folder, autoStart: true, diskFacts: { type: 'unknown', encryption: 'unknown' } });
      expect(api.devices).toEqual(['EDT-042']);
      // In the server's names (DeviceController::enrol): until 31 December 2026 these were the agent's own, and the server refused every computer
      expect(api.enrols[0]).toEqual({
        device_id: 'G1-1',
        device_name: "Mary's Mac",
        os: 'macos',
        os_version: 'macOS 26.5.2',
        app_version: '3.0.0',
        working_root: folder,
        disk_type: 'unknown',
        pinned_ca_fp: 'sha256/abc=',
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('names the computer by its own name when none was typed, and tells the server of a disk without encryption', async () => {
    const api = fakeApi({ enrolment: { status: 200, data: { agent_id: 'EDT-043', enrollment_state: 'pending' } } });
    const folder = mkdtempSync(join(tmpdir(), 'gate1-onboard-'));

    try {
      const result = await joinServer(deps({
        api,
        run: async (command) => {
          if (command === 'df') return 'Filesystem 512-blocks Used Available Capacity iused ifree %iused Mounted on\n/dev/disk3s5 1 1 100000000000 1% 1 1 /System/Volumes/Data';

          return command === 'diskutil' ? '   Protocol:                  Apple Fabric\n   Solid State:               Yes\n   Removable Media:           Fixed\n' : 'FileVault is Off.';
        },
      }), { name: '', startAtLogin: false, workingFolder: folder, applyAutoStart: async () => ({ ok: true as const }) });

      expect(result.enrolment).toEqual({ state: 'pending', agentId: 'EDT-043' });
      expect(api.enrols[0]).toMatchObject({ device_name: expect.not.stringMatching(/^$/), os_version: 'macOS 26.5.2', disk_type: 'ssd', encryption_enabled: false });
      expect(api.enrols[0]).not.toHaveProperty('deviceId');
      expect(api.devices).toEqual(['EDT-043']);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('brings back the server\'s refusal as it is, and names no device then', async () => {
    const api = fakeApi({ enrolment: { status: 409, data: { error: 'device_owned_by_other_user' } } });

    const result = await joinServer(deps({ api }), { name: 'X', startAtLogin: true, workingFolder: tmpdir(), applyAutoStart: async () => ({ ok: true as const }) });

    expect(result.enrolment).toEqual({ state: 'owned-by-another' });
    expect(api.devices).toEqual([]);
  });
});

describe('the fourth screen: the folder', () => {
  it('looks at a folder that is there and one that is not', async () => {
    // This machine may have little room: that is the rule working, not the folder missing
    const here = await inspectFolder(deps({ run: async () => { throw new Error('nothing said'); } }), tmpdir());

    expect(here.exists).toBe(true);
    expect(here.problems).not.toContain('missing');
    expect(await inspectFolder(deps(), join(tmpdir(), 'gate1-no-such-folder'))).toMatchObject({ exists: false, problems: ['missing'], ok: false });
  });
});

describe('the folder changed from Settings', () => {
  const looked = (over: Partial<WorkingFolderReport> = {}): WorkingFolderReport => ({ folder: '/Volumes/Video/Gate1', exists: true, freeGb: 900, diskType: 'hdd', encryption: 'off', problems: [], warnings: ['hard-disk'], ok: true, ...over });
  const mac = { run: async (command: string) => (command === 'diskutil' ? '   Protocol:                  Apple Fabric\n   Solid State:               Yes\n   Removable Media:           Fixed\n' : 'FileVault is Off.') };

  it('is kept when nothing is the matter with it, and the server is told of it with the disk', async () => {
    const api = fakeApi({});
    const settings = settingsWith({ apiUrl: 'https://gate1.local/api', workingRoot: '/Users/mary/Movies/Gate1' });

    const change = await changeWorkingFolder(deps({ api, settings, ...mac }), '/Volumes/Video/Gate1', async () => looked());

    expect(change).toEqual({ folder: looked(), kept: true, said: true });
    expect(settings.get().workingRoot).toBe('/Volumes/Video/Gate1');
    expect(settings.get().diskFacts).toEqual({ type: 'hdd', encryption: 'off' });
    expect(api.enrols[0]).toMatchObject({ working_root: '/Volumes/Video/Gate1', disk_type: 'hdd', encryption_enabled: false, device_name: expect.any(String) });
  });

  it('is not kept, and the server is not told, when something is the matter with it', async () => {
    const api = fakeApi({});
    const settings = settingsWith({ apiUrl: 'https://gate1.local/api', workingRoot: '/Users/mary/Movies/Gate1' });
    const small = looked({ freeGb: 18, problems: ['no-room'], ok: false });

    expect(await changeWorkingFolder(deps({ api, settings }), '/Volumes/Video/Gate1', async () => small)).toEqual({ folder: small, kept: false, said: false });
    expect(settings.get().workingRoot).toBe('/Users/mary/Movies/Gate1');
    expect(api.enrols).toHaveLength(0);
  });

  it('is kept all the same when the server cannot be told, and says that it was not', async () => {
    const settings = settingsWith({ apiUrl: 'https://gate1.local/api', workingRoot: '/Users/mary/Movies/Gate1' });
    const api = { enrols: [], async enrolDevice() { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); } };

    expect(await changeWorkingFolder(deps({ api: api as unknown as ApiClient, settings }), '/Volumes/Video/Gate1', async () => looked())).toEqual({ folder: looked(), kept: true, said: false });
    expect(settings.get().workingRoot).toBe('/Volumes/Video/Gate1');
  });
});

describe('the third screen: the sign-in', () => {
  const signedIn = { status: 'success', user: { id: 7, name: 'Mary', email: 'mary@example.com', roles: ['editor'] }, authorization: { token: 'jwt', type: 'bearer', expires_in: 3600 } };

  function apiAnswering(answer: { status?: number; data?: unknown } | 'offline') {
    return {
      async login(_email: string, _password: string) {
        if (answer === 'offline') throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
        if (answer.status && answer.status >= 400) throw Object.assign(new Error('refused'), { response: { status: answer.status, data: answer.data } });
        return answer.data;
      },
    };
  }

  const refused = (status: number, sentence: string) => ({ status, data: { message: sentence, errors: { email: [sentence] } } });
  const session = () => ({ kept: [] as Array<{ token: string; expiresAtMs: number; lifetimeMs: number }>, async keepSession(state: { token: string; expiresAtMs: number; lifetimeMs: number }) { this.kept.push(state); } });

  it('keeps the session for an hour, as the server said, and comes back with the person', async () => {
    const keep = session();
    const before = Date.now();
    const result = await signIn(deps({ api: apiAnswering({ data: signedIn }) as unknown as ReturnType<typeof fakeApi> }), { email: ' mary@example.com ', password: 'secret', keepSession: (state) => keep.keepSession(state) });

    expect(result).toMatchObject({ ok: true, user: { name: 'Mary', email: 'mary@example.com' } });
    expect(Date.parse((result as { expiresAtIso: string }).expiresAtIso) - before).toBeGreaterThanOrEqual(3_600_000);
    expect(keep.kept).toEqual([{ token: 'jwt', expiresAtMs: expect.any(Number), lifetimeMs: 3_600_000 }]);
  });

  it('says the email or the password is wrong, without the server\'s sentence', async () => {
    expect(await signIn(deps({ api: apiAnswering(refused(422, 'The provided credentials are incorrect.')) as unknown as ReturnType<typeof fakeApi> }), { email: 'm', password: 'p', keepSession: async () => undefined }))
      .toEqual({ ok: false, reason: 'credentials', message: '' });
    expect(await signIn(deps({ api: apiAnswering(refused(401, 'Unauthenticated.')) as unknown as ReturnType<typeof fakeApi> }), { email: 'm', password: 'p', keepSession: async () => undefined }))
      .toEqual({ ok: false, reason: 'credentials', message: '' });
  });

  it('brings back the server\'s own words when the account is the reason', async () => {
    expect(await signIn(deps({ api: apiAnswering(refused(422, 'Your account is waiting for approval.')) as unknown as ReturnType<typeof fakeApi> }), { email: 'm', password: 'p', keepSession: async () => undefined }))
      .toEqual({ ok: false, reason: 'waiting', message: 'Your account is waiting for approval.' });
  });

  it('tells a server that cannot be reached from one that is not who it was trusted to be', async () => {
    expect(await signIn(deps({ api: apiAnswering('offline') as unknown as ReturnType<typeof fakeApi> }), { email: 'm', password: 'p', keepSession: async () => undefined }))
      .toEqual({ ok: false, reason: 'unreachable', message: 'connect ECONNREFUSED' });

    const { api } = deps({ api: apiAnswering('offline') as unknown as ReturnType<typeof fakeApi> });
    const notTrusted = Object.assign(new Error('certificate is not signed by the pinned authority'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });

    vi.spyOn(api, 'login').mockRejectedValue(notTrusted);

    expect(await signIn(deps({ api }), { email: 'm', password: 'p', keepSession: async () => undefined })).toMatchObject({ ok: false, reason: 'identity' });
  });

  it('brings back anything else the server said', async () => {
    expect(await signIn(deps({ api: apiAnswering(refused(500, 'Server Error')) as unknown as ReturnType<typeof fakeApi> }), { email: 'm', password: 'p', keepSession: async () => undefined }))
      .toEqual({ ok: false, reason: 'server', message: 'Server Error' });
  });
});

describe('the fourth screen: making the folder', () => {
  it('makes it, and reports it as there', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'gate1-make-'));

    try {
      const report = await createFolder(deps({ run: async () => { throw new Error('nothing said'); } }), join(parent, 'Videos', 'Gate1'));

      expect(report).toMatchObject({ exists: true, problems: expect.not.arrayContaining(['missing']) });
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('throws when it cannot, rather than saying the folder is there', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'gate1-make-'));
    const file = join(parent, 'a-file');

    await (await import('fs/promises')).writeFile(file, 'not a folder');

    try {
      await expect(createFolder(deps(), join(file, 'Gate1'))).rejects.toThrow();
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

describe('the fifth screen: waiting for approval', () => {
  it('asks again with the same description, and names the device once it is let in', async () => {
    const api = fakeApi({ enrolment: { status: 201, data: { agent_id: 'EDT-044', enrollment_state: 'pending' } } });

    expect((await askAgain(deps({ api }), { deviceId: 'G1-1', deviceName: 'Mary\'s Mac', os: 'macos', osVersion: 'macOS 26.5.2', appVersion: '3.0.0' })).state).toBe('pending');
    expect(api.devices).toEqual(['EDT-044']);

    api.enrolDevice = async (payload) => {
      api.enrols.push(payload);
      return { agent_id: 'EDT-044', enrollment_state: 'approved' };
    };

    expect(await askAgain(deps({ api }), { deviceId: 'G1-1', deviceName: 'Mary\'s Mac', os: 'macos', osVersion: 'macOS 26.5.2', appVersion: '3.0.0' })).toEqual({ state: 'approved', agentId: 'EDT-044' });
    expect(api.enrols).toHaveLength(2);
    expect(api.enrols[1]).toEqual(api.enrols[0]);
  });

  it('hands back the description it joined with, so that the window can keep asking', async () => {
    const result = await joinServer(deps({ api: fakeApi({}) }), { name: 'Mary\'s Mac', startAtLogin: true, workingFolder: tmpdir(), applyAutoStart: async () => ({ ok: true as const }) });

    expect(result.device).toMatchObject({ deviceName: "Mary's Mac", workingRoot: tmpdir() });
  });
});
