import { createHash } from 'crypto';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { check, describe as describeFile, list, parse, writeManifest } from './release-manifest.mjs';

// The names electron-builder gives the installers of version 2.0.0 (package.json, "build")
const NAMES = {
  win: 'Gate 1 Agent-Setup-2.0.0-x64.exe',
  macIntelDmg: 'Gate 1 Agent-2.0.0-x64.dmg',
  macIntelZip: 'Gate 1 Agent-2.0.0-x64.zip',
  macSiliconDmg: 'Gate 1 Agent-2.0.0-arm64.dmg',
  macSiliconZip: 'Gate 1 Agent-2.0.0-arm64.zip',
  linux: 'Gate 1 Agent-2.0.0-x86_64.AppImage',
};

const hash = (text) => createHash('sha256').update(text).digest('hex');

let folder;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gate1-manifest-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

async function put(name, text) {
  await writeFile(join(folder, name), text);
}

describe('what a name says of a file', () => {
  it.each([
    [NAMES.win, 'win', 'x64'],
    [NAMES.macIntelDmg, 'mac', 'x64'],
    [NAMES.macIntelZip, 'mac', 'x64'],
    [NAMES.macSiliconDmg, 'mac', 'arm64'],
    [NAMES.macSiliconZip, 'mac', 'arm64'],
    [NAMES.linux, 'linux', 'x86_64'],
  ])('%s is an installer', (name, system, arch) => {
    expect(describeFile(name)).toMatchObject({ system, arch, version: '2.0.0' });
  });

  it('reads a version with a pre-release part', () => {
    expect(describeFile('Gate 1 Agent-2.1.0-rc.1-arm64.dmg')).toMatchObject({ version: '2.1.0-rc.1', system: 'mac', arch: 'arm64' });
  });

  it.each([
    'Gate 1 Agent-2.0.0-x64.exe',
    'Gate 1 Agent-Setup-2.0.0-arm64.exe',
    'Gate 1 Agent-Setup-2.0.0-x64.dmg',
    'Gate 1 Agent-2.0.0-x86_64.dmg',
    'Gate 1 Agent-2.0.0-arm64.AppImage',
    'Gate 1 Agent-2.0.0.dmg',
    'Gate 1 Agent-2.0.0-x64.dmg.part',
    'Gate 1 Agent-2.0.0-x64.exe.blockmap',
    'gate1-agent.exe',
  ])('%s is not an installer', (name) => {
    expect(describeFile(name).error).toBeTypeOf('string');
  });
});

describe('the installers of a folder', () => {
  it('are listed in the page\'s order, with what was built into them', async () => {
    await put(NAMES.win, 'windows');
    await put(NAMES.macSiliconZip, 'silicon zip');
    await put(NAMES.macSiliconDmg, 'silicon dmg');
    await put(NAMES.macIntelZip, 'intel zip');
    await put(NAMES.macIntelDmg, 'intel dmg');
    await put(NAMES.linux, 'linux');
    // What lies beside them is not taken for one
    await put('manifest.json', '{}');
    await put('latest-mac.yml', 'version: 2.0.0');
    await put('SHA256SUMS', '');
    await put('SOURCE.txt', '');
    await put('README.md', '');
    await put('.DS_Store', '');
    await mkdir(join(folder, 'mac-arm64'));

    const files = await list(folder);

    expect(files.map((file) => file.name)).toEqual([NAMES.win, NAMES.macIntelDmg, NAMES.macIntelZip, NAMES.macSiliconDmg, NAMES.macSiliconZip, NAMES.linux]);
    expect(files[0]).toMatchObject({ system: 'win', arch: 'x64', version: '2.0.0', size: 7, sha256: hash('windows') });
  });

  it('are refused when they are not of one version', async () => {
    await put(NAMES.win, 'windows');
    await put('Gate 1 Agent-2.0.1-x64.dmg', 'mac');

    await expect(list(folder)).rejects.toThrow('not of one version: 2.0.0, 2.0.1');
  });

  it('are refused when something in the folder is not an installer', async () => {
    await put(NAMES.win, 'windows');
    await put('Gate 1 Agent-Setup-2.0.0-x64.exe.blockmap', '');

    await expect(list(folder)).rejects.toThrow('blockmap is not named as an installer');
  });
});

describe('the list of the installers', () => {
  async function installAll() {
    const built = new Date('2026-12-27T20:00:00Z');
    for (const [index, name] of Object.values(NAMES).entries()) {
      await put(name, `the installer ${index}`);
      await utimes(join(folder, name), built, new Date(built.getTime() + index * 1000));
    }
  }

  it('is what the page reads, with the hash and the size of every file', async () => {
    await installAll();

    const manifest = await writeManifest(folder);

    expect(Object.keys(manifest)).toEqual(['version', 'builtAtIso', 'files']);
    expect(manifest.version).toBe('2.0.0');
    // When the last of them was built
    expect(manifest.builtAtIso).toBe('2026-12-27T20:00:05.000Z');
    expect(manifest.files).toHaveLength(6);
    expect(manifest.files[0]).toEqual({ file: NAMES.win, system: 'win', arch: 'x64', size: 15, sha256: hash('the installer 0') });
    expect(manifest.files.map((file) => [file.system, file.arch])).toEqual([
      ['win', 'x64'], ['mac', 'x64'], ['mac', 'x64'], ['mac', 'arm64'], ['mac', 'arm64'], ['linux', 'x86_64'],
    ]);
    // Written beside them, as the page fetches it
    expect(JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))).toEqual(manifest);
  });

  it('does not ask for more than what is there, unless asked to', async () => {
    await put(NAMES.win, 'windows');

    expect((await writeManifest(folder)).files).toHaveLength(1);
    await expect(writeManifest(folder, { requireAll: true })).rejects.toThrow('No installer for mac, linux');
  });

  it('is refused for a version other than the one asked for', async () => {
    await put(NAMES.win, 'windows');

    await expect(writeManifest(folder, { version: '2.0.1' })).rejects.toThrow('The installers are version 2.0.0, not 2.0.1');
  });

  it('takes the time of the build from the one who knows it', async () => {
    await put(NAMES.win, 'windows');

    // A copy of the installers is newer than what was built
    const manifest = await writeManifest(folder, { builtAt: '2026-12-27T20:00:00Z' });

    expect(manifest.builtAtIso).toBe('2026-12-27T20:00:00.000Z');
    await expect(writeManifest(folder, { builtAt: 'yesterday' })).rejects.toThrow('--built-at is not a time: yesterday');
  });

  it('is refused for a folder without an installer', async () => {
    await put('README.md', '');

    await expect(writeManifest(folder)).rejects.toThrow('No installer is in');
  });
});

describe('a folder checked against its list', () => {
  beforeEach(async () => {
    for (const [name, text] of Object.entries(NAMES).map(([key, name], index) => [name, `the installer ${index}`])) await put(name, text);
    await writeManifest(folder);
  });

  it('is well when nothing changed', async () => {
    expect(await check(folder)).toEqual([]);
    expect(await check(folder, { requireAll: true })).toEqual([]);
  });

  it('is not well when a file lost or gained a byte', async () => {
    await put(NAMES.win, 'the installer 0 and one more');

    expect(await check(folder)).toEqual(['Gate 1 Agent-Setup-2.0.0-x64.exe is 28 bytes; the list says 15.']);
  });

  it('is not well when a file of the same size is another file', async () => {
    await put(NAMES.win, 'a different one');

    expect(await check(folder)).toEqual(['Gate 1 Agent-Setup-2.0.0-x64.exe is not the file the list names: its hash differs.']);
  });

  it('is not well when a file is gone', async () => {
    await rm(join(folder, NAMES.linux));

    expect(await check(folder)).toEqual(['Gate 1 Agent-2.0.0-x86_64.AppImage is missing.']);
  });

  it('is not well when an installer is there that the list does not name', async () => {
    // A list made without it, then the file back in the folder
    await rm(join(folder, NAMES.macSiliconDmg));
    await writeManifest(folder);
    await put(NAMES.macSiliconDmg, 'a file that came from nowhere');

    expect(await check(folder)).toEqual(['Gate 1 Agent-2.0.0-arm64.dmg is in the folder and not in the list.']);
  });

  it('is not well when a system has no installer and all were asked for', async () => {
    await rm(join(folder, NAMES.linux));
    await writeManifest(folder);

    expect(await check(folder)).toEqual([]);
    expect(await check(folder, { requireAll: true })).toEqual(['No installer for linux.']);
  });

  it('is not well without the list', async () => {
    await rm(join(folder, 'manifest.json'));

    expect(await check(folder)).toEqual(['manifest.json is missing or not readable.']);
  });

  it('is not well when the list names a file by a name that is not an installer\'s', async () => {
    await writeFile(join(folder, 'manifest.json'), JSON.stringify({ version: '2.0.0', files: [{ file: 'Gate 1 Agent-2.0.0-x64.exe', system: 'win', arch: 'x64', size: 15, sha256: hash('the installer 0') }] }));

    const problems = await check(folder);

    expect(problems[0]).toBe('Gate 1 Agent-2.0.0-x64.exe is not named as the Windows installer ("Gate 1 Agent-Setup-<version>-x64.exe").');
    // And every installer of the folder is one the list does not name
    expect(problems).toHaveLength(7);
  });
});

describe('the command line', () => {
  it('tells the folder from the values of the options', () => {
    expect(parse(['installers'])).toMatchObject({ folder: 'installers', check: false, requireAll: false });
    expect(parse(['installers', '--version', '2.0.0', '--built-at', '2026-12-27T20:00:00Z', '--require-all'])).toEqual({
      folder: 'installers', version: '2.0.0', builtAt: '2026-12-27T20:00:00Z', print: undefined, check: false, requireAll: true,
    });
    expect(parse(['installers', '--check'])).toMatchObject({ folder: 'installers', check: true });
    expect(parse(['installers', '--print', 'files'])).toMatchObject({ folder: 'installers', print: 'files' });
  });

  it.each([
    { argv: [] },
    { argv: ['--version', '2.0.0'] },
    { argv: ['installers', '--built-at'] },
    { argv: ['installers', '--check', '--print', 'version'] },
    { argv: ['installers', 'another-folder'] },
    { argv: ['installers', '--sign'] },
  ])('is not understood: $argv', ({ argv }) => {
    expect(parse(argv)).toBeNull();
  });
});
