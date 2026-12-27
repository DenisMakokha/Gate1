import { execFile } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';
import {
  NEEDED_FREE_GB,
  defaultWorkingFolder,
  inspectWorkingFolder,
  judgeWorkingFolder,
  mountPointOf,
  namesNetworkShare,
  readBitLockerStatus,
  readDiskutil,
  readFileVaultStatus,
  readLsblk,
  readWindowsDriveType,
  readWindowsMediaType,
  type DiskFacts,
} from '../device/workingFolder';

const GB = 1e9;
const local: DiskFacts = { removable: false, network: false, diskType: 'ssd', encryption: 'on' };

// Recorded on a Mac (macOS 26.5, APFS, FileVault off), from the commands the agent runs
const dfMac = [
  'Filesystem   512-blocks      Used Available Capacity iused      ifree %iused  Mounted on',
  '/dev/disk3s5 965595304 874736440  4450244    95% 2184294 483618304    0%   /System/Volumes/Data',
].join('\n');
const diskutilMac = [
  '   Device Node:               /dev/disk3s5',
  '   Volume Name:               Data',
  '   Mounted:                   Yes',
  '   Mount Point:               /System/Volumes/Data',
  '   File System Personality:   APFS',
  '   Protocol:                  Apple Fabric',
  '   Disk Size:                 494.4 GB (494384795648 Bytes)',
  '   Device Location:           Internal',
  '   Removable Media:           Fixed',
  '   Solid State:               Yes',
  '',
].join('\n');

describe('where copies go by default', () => {
  it.each([
    ['win32', 'C:\\Users\\Mary', 'C:\\Users\\Mary\\Videos\\Gate1'],
    ['darwin', '/Users/mary', '/Users/mary/Movies/Gate1'],
    ['linux', '/home/mary', '/home/mary/Videos/Gate1'],
  ])('%s', (platform, home, expected) => {
    expect(defaultWorkingFolder(platform, home)).toBe(expected);
  });
});

describe('the decision about a working folder', () => {
  const base = { folder: 'D:\\Gate1', exists: true, freeBytes: 412 * GB, facts: local };

  it('is fine on a local disk with room, encrypted, solid state', () => {
    expect(judgeWorkingFolder(base)).toEqual({
      folder: 'D:\\Gate1',
      exists: true,
      freeGb: 412,
      diskType: 'ssd',
      encryption: 'on',
      problems: [],
      warnings: [],
      ok: true,
    });
  });

  it('stops for a folder that is not there, a share or a card, or too little room', () => {
    expect(judgeWorkingFolder({ ...base, exists: false, freeBytes: null }).problems).toEqual(['missing']);
    expect(judgeWorkingFolder({ ...base, facts: { ...local, network: true } }).problems).toEqual(['not-local']);
    expect(judgeWorkingFolder({ ...base, facts: { ...local, removable: true } }).problems).toEqual(['not-local']);
    expect(judgeWorkingFolder({ ...base, folder: '\\\\nas-01\\gate1', facts: { ...local, network: null } }).problems).toEqual(['not-local']);
    expect(judgeWorkingFolder({ ...base, freeBytes: 99.9 * GB }).problems).toEqual(['no-room']);
    expect(judgeWorkingFolder({ ...base, freeBytes: 100 * GB }).problems).toEqual([]);
    expect(NEEDED_FREE_GB).toBe(100);
  });

  it('warns, and goes on, for a hard disk or missing encryption', () => {
    expect(judgeWorkingFolder({ ...base, facts: { ...local, diskType: 'hdd', encryption: 'off' } })).toMatchObject({ problems: [], warnings: ['hard-disk', 'not-encrypted'], ok: true });
  });

  it('claims nothing the system did not say', () => {
    const silent = { removable: null, network: null, diskType: 'unknown' as const, encryption: 'unknown' as const };

    expect(judgeWorkingFolder({ ...base, facts: silent })).toMatchObject({ problems: [], warnings: [], diskType: 'unknown', encryption: 'unknown', ok: true });
  });

  it('names a share by its path', () => {
    expect(namesNetworkShare('\\\\nas-01\\gate1')).toBe(true);
    expect(namesNetworkShare('//nas-01/gate1')).toBe(true);
    expect(namesNetworkShare('D:\\Gate1')).toBe(false);
    expect(namesNetworkShare('/home/mary')).toBe(false);
  });
});

describe('reading what each system says', () => {
  it('finds the volume a folder is on from df', () => {
    expect(mountPointOf(dfMac)).toBe('/System/Volumes/Data');
    expect(mountPointOf('Filesystem 512-blocks')).toBeNull();
  });

  it("reads diskutil and fdesetup as a Mac gives them", () => {
    expect(readDiskutil(diskutilMac)).toEqual({ solidState: true, removable: false, network: false });

    // A share on a Mac names its protocol
    expect(readDiskutil('   Protocol:                  SMB\n   Solid State:   No\n').network).toBe(true);
    expect(readDiskutil('   Removable Media:           Removable\n').removable).toBe(true);
    expect(readDiskutil('')).toEqual({ solidState: null, removable: null, network: null });

    expect(readFileVaultStatus('FileVault is Off.')).toBe('off');
    expect(readFileVaultStatus('FileVault is On.')).toBe('on');
    expect(readFileVaultStatus('')).toBe('unknown');
  });

  // Written from the shape PowerShell's cmdlets answer in; to be confirmed on a Windows machine (2.7)
  it('reads what PowerShell says about a drive, a disk and BitLocker', () => {
    expect(readWindowsDriveType('2')).toEqual({ removable: true, network: false });
    expect(readWindowsDriveType('3')).toEqual({ removable: false, network: false });
    expect(readWindowsDriveType('4')).toEqual({ removable: false, network: true });
    expect(readWindowsDriveType('')).toEqual({ removable: null, network: null });

    expect(readWindowsMediaType('SSD')).toBe('ssd');
    expect(readWindowsMediaType('Unspecified')).toBe('unknown');

    expect(readBitLockerStatus('1')).toBe('on');
    expect(readBitLockerStatus('6')).toBe('on');
    expect(readBitLockerStatus('0')).toBe('off');
    expect(readBitLockerStatus('')).toBe('unknown');
  });

  // Written from lsblk's JSON; to be confirmed on a Linux machine (2.7)
  it('reads lsblk: the device the folder is on, its kind, and whether encryption lies under it', () => {
    const luks = JSON.stringify({
      blockdevices: [
        {
          name: 'sda',
          type: 'disk',
          rm: '0',
          rota: '0',
          mountpoint: null,
          children: [
            { name: 'sda1', type: 'part', fstype: 'vfat', mountpoint: '/boot/efi', rota: '0', rm: '0' },
            {
              name: 'sda2',
              type: 'part',
              fstype: 'crypto_LUKS',
              rota: '0',
              rm: '0',
              mountpoint: null,
              children: [
                { name: 'sda2_crypt', type: 'crypt', rota: '0', rm: '0', mountpoint: null, children: [{ name: 'vg-root', type: 'lvm', fstype: 'ext4', rota: '0', rm: '0', mountpoint: '/' }] },
              ],
            },
          ],
        },
        { name: 'sdb', type: 'disk', rm: '1', rota: '1', mountpoint: null, children: [{ name: 'sdb1', type: 'part', fstype: 'exfat', rota: '1', rm: '1', mountpoint: '/media/mary/SDXC' }] },
        { name: 'srv', type: 'disk', fstype: 'cifs', rm: '0', rota: '0', mountpoint: '/mnt/nas' },
      ],
    });

    expect(readLsblk(luks, '/')).toEqual({ removable: false, network: false, diskType: 'ssd', encryption: 'on' });
    expect(readLsblk(luks, '/boot/efi')).toEqual({ removable: false, network: false, diskType: 'ssd', encryption: 'unknown' });
    expect(readLsblk(luks, '/media/mary/SDXC')).toEqual({ removable: true, network: false, diskType: 'hdd', encryption: 'unknown' });
    expect(readLsblk(luks, '/mnt/nas')).toMatchObject({ network: true });
    expect(readLsblk(luks, '/nowhere')).toEqual({ removable: null, network: null, diskType: 'unknown', encryption: 'unknown' });
    expect(readLsblk('not json', '/')).toEqual({ removable: null, network: null, diskType: 'unknown', encryption: 'unknown' });
  });
});

describe('looking at a folder on this machine', () => {
  const run = async (command: string, args: string[]) => (await promisify(execFile)(command, args)).stdout;

  it('finds a folder that is there, with its room, and says nothing it did not learn', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate1-folder-'));

    try {
      const report = await inspectWorkingFolder({ folder: dir, platform: process.platform, run });

      expect(report.exists).toBe(true);
      expect(report.freeGb).toBeGreaterThanOrEqual(0);
      expect(report.problems).not.toContain('missing');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const missing = await inspectWorkingFolder({ folder: join(tmpdir(), 'gate1-no-such-folder'), platform: process.platform, run });

    expect(missing).toMatchObject({ exists: false, freeGb: null, problems: ['missing'], ok: false });
  });

  it('reads a Mac as the commands recorded on one say', async () => {
    const answers: Record<string, string> = { df: dfMac, diskutil: diskutilMac, fdesetup: 'FileVault is Off.' };
    const report = await inspectWorkingFolder({
      folder: '/Users/mary/Movies/Gate1',
      platform: 'darwin',
      run: async (command) => answers[command],
      stat: async () => ({ bavail: 41_200_000, bsize: 10_000 }),
    });

    expect(report).toMatchObject({ exists: true, freeGb: 412, diskType: 'ssd', encryption: 'off', problems: [], warnings: ['not-encrypted'], ok: true });
  });

  it('claims nothing about the disk when the system does not answer', async () => {
    const report = await inspectWorkingFolder({
      folder: '/Users/mary/Movies/Gate1',
      platform: 'darwin',
      run: async () => { throw new Error('no such command'); },
      stat: async () => ({ bavail: 41_200_000, bsize: 10_000 }),
    });

    expect(report).toMatchObject({ exists: true, diskType: 'unknown', encryption: 'unknown', ok: true });
  });
});
