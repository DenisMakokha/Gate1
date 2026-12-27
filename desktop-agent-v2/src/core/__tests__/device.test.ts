import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';
import { applyStartAtLogin, autostartEntry } from '../device/autoStart';
import { claimSingleInstance } from '../device/singleInstance';
import { computerName, platformName, systemVersion } from '../device/deviceInfo';

function appRecording() {
  const settings: Array<Record<string, unknown>> = [];

  return { settings, app: { setLoginItemSettings(value: Record<string, unknown>) { settings.push(value); } } };
}

describe('starting at login', () => {
  it('names the executable and its argument on Windows, so it is found wherever it was put', async () => {
    const { app, settings } = appRecording();

    expect(await applyStartAtLogin({ app, platform: 'win32', enabled: true, appName: 'Gate 1', execPath: 'C:\\Users\\Mary\\AppData\\Local\\Programs\\Gate 1\\Gate 1.exe' })).toEqual({ ok: true });
    expect(await applyStartAtLogin({ app, platform: 'win32', enabled: false, appName: 'Gate 1', execPath: 'C:\\x\\Gate 1.exe' })).toEqual({ ok: true });
    expect(settings).toEqual([
      { openAtLogin: true, openAsHidden: true, path: 'C:\\Users\\Mary\\AppData\\Local\\Programs\\Gate 1\\Gate 1.exe', args: ['--autostart'] },
      { openAtLogin: false, openAsHidden: false, path: 'C:\\x\\Gate 1.exe', args: ['--autostart'] },
    ]);
  });

  it('names no path on macOS, where the app is found by its own name', async () => {
    const { app, settings } = appRecording();

    expect(await applyStartAtLogin({ app, platform: 'darwin', enabled: true, appName: 'Gate 1', execPath: '/Applications/Gate 1.app/Contents/MacOS/Gate 1' })).toEqual({ ok: true });
    expect(settings).toEqual([{ openAtLogin: true, openAsHidden: true }]);
  });

  it('writes and removes the entry Linux looks for', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate1-autostart-'));

    try {
      const { app } = appRecording();

      expect(await applyStartAtLogin({ app, platform: 'linux', enabled: true, appName: 'Gate 1', execPath: '/opt/Gate 1/gate1', autostartDir: dir })).toEqual({ ok: true });
      expect(readFileSync(join(dir, 'gate1-agent.desktop'), 'utf8')).toBe(autostartEntry('/opt/Gate 1/gate1', 'Gate 1'));

      expect(await applyStartAtLogin({ app, platform: 'linux', enabled: false, appName: 'Gate 1', execPath: '/opt/Gate 1/gate1', autostartDir: dir })).toEqual({ ok: true });
      expect(existsSync(join(dir, 'gate1-agent.desktop'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says why when the system refuses', async () => {
    const app = { setLoginItemSettings() { throw new Error('not allowed'); } };

    expect(await applyStartAtLogin({ app, platform: 'darwin', enabled: true, appName: 'Gate 1', execPath: '/x' })).toEqual({ ok: false, reason: 'not allowed' });
    expect(await applyStartAtLogin({ app: appRecording().app, platform: 'freebsd', enabled: true, appName: 'Gate 1', execPath: '/x' })).toMatchObject({ ok: false });
  });

  it('escapes a quote in the path the way the desktop format does', () => {
    expect(autostartEntry('/opt/"odd"/gate1', 'Gate 1')).toContain('Exec="/opt/\\"odd\\"/gate1" --autostart');
  });
});

describe('one running instance', () => {
  it('runs on when the lock is granted, and brings its window forward the next time it is launched', () => {
    const bring = vi.fn();
    const app = { requestSingleInstanceLock: () => true, on: vi.fn(), quit: vi.fn(async () => undefined) };

    expect(claimSingleInstance(app, bring)).toBe(true);
    expect(app.on).toHaveBeenCalledWith('second-instance', bring);
    expect(app.quit).not.toHaveBeenCalled();
  });

  it('quits a later launch, which gets no lock', async () => {
    const quit = vi.fn(async () => undefined);
    const app = { requestSingleInstanceLock: () => false, on: vi.fn(), quit };

    expect(claimSingleInstance(app, () => undefined)).toBe(false);
    await Promise.resolve();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(app.on).not.toHaveBeenCalled();
  });
});

describe('what this computer is', () => {
  it('is named by its platform, its name and its version', () => {
    expect(platformName('win32')).toBe('windows');
    expect(platformName('darwin')).toBe('macos');
    expect(platformName('linux')).toBe('linux');

    expect(systemVersion('win32', '10.0.22631')).toBe('Windows 10.0.22631');
    expect(systemVersion('linux', '6.8.0')).toBe('Linux 6.8.0');
    expect(systemVersion('darwin', '25.5.0', '26.5.2')).toBe('macOS 26.5.2');
    expect(systemVersion('darwin', '25.5.0')).toBe('Darwin 25.5.0');

    expect(computerName()).not.toBe('');
  });
});
