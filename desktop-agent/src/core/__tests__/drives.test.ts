import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DriveWatcher, isExternal, listDrives, toDrive, volumeId, type Drive } from '../drives';
import { listMacDrives, readDiskutilInfo, readDiskutilList, type DiskutilInfo, type DiskutilList } from '../drives/macos';
import { readLsblkDrives } from '../drives/linux';
import { listWindowsDrives, readWindowsDrives, WINDOWS_DRIVES_SCRIPT } from '../drives/windows';
import type { LsblkAnswer } from '../drives/linux';
import type { WindowsAnswer } from '../drives/windows';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(here, 'fixtures', `${name}.json`), 'utf8'));

afterEach(() => vi.useRealTimers());

describe('the id of a volume', () => {
  it('is its UUID and its capacity, the same card the same id whatever its letter or its name', () => {
    expect(volumeId({ uuid: '4e3a1b2c-5d6f', sizeBytes: 64 })).toBe('4E3A1B2C-5D6F:64');
    expect(volumeId({ uuid: null, serial: '1a2b3c4d', sizeBytes: 64 })).toBe('1A2B3C4D:64');
  });

  it('is nothing when the system said neither a UUID nor a serial, or no capacity', () => {
    expect(volumeId({ uuid: '', serial: null, sizeBytes: 64 })).toBeNull();
    expect(volumeId({ uuid: 'abc', serial: null, sizeBytes: null })).toBeNull();
    expect(volumeId({ uuid: 'abc', serial: null, sizeBytes: 0 })).toBeNull();
  });
});

describe('a Mac', () => {
  const internal = fixture('macos-internal');
  const fat = fixture('macos-fat-volume');
  const card = fixture('macos-sd-card');

  it('is read from what a Mac wrote: an internal disk has no mounted volume in a list of external ones', () => {
    expect(readDiskutilList(internal.list as DiskutilList)).toEqual([]);
  });

  it('reads the dictionary of a real volume as a Mac wrote it', () => {
    const [listed] = readDiskutilList({ AllDisksAndPartitions: [{ DeviceIdentifier: 'disk3s5', Size: 494384795648, MountPoint: '/System/Volumes/Data', VolumeUUID: 'A52BAABB-1810-44F0-8E8A-E8DFE1A910AA' }] });
    const facts = readDiskutilInfo(listed, internal.info as DiskutilInfo);

    expect(facts).toMatchObject({ removable: false, bus: 'internal', fileSystem: 'apfs', device: 'disk3s5' });
    // An APFS volume has no room of its own: the container's is said
    expect(facts.freeBytes).toBe(internal.info.APFSContainerFree);
    expect(facts.id).toBe(`${internal.info.VolumeUUID}:${internal.info.TotalSize}`);
  });

  it('reads a real FAT volume: mounted, FAT32, the room it has, and it can be taken out', () => {
    const [listed] = readDiskutilList(fat.list as DiskutilList);
    const facts = readDiskutilInfo(listed, fat.info as DiskutilInfo);

    expect(listed).toMatchObject({ mountPoint: '/Volumes/SD-TEST', label: 'SD-TEST', device: 'disk4s1' });
    expect(facts).toMatchObject({ freeBytes: 82577408, removable: true, sizeBytes: 83885568, bus: 'other' });
    const partition = fat.list.AllDisksAndPartitions[0].Partitions[0];

    expect(facts.id).toBe(`${partition.VolumeUUID.toUpperCase()}:${partition.Size}`);
    const drive = toDrive(facts)!;

    expect(drive).toMatchObject({ mountPoint: '/Volumes/SD-TEST', fileSystem: 'fat32', bus: 'other' });
    expect(isExternal(drive)).toBe(true);
  });

  // Written from diskutil's documented shapes, no card having been at hand (2.7 records one)
  it('lists a card and a USB disk with their buses, and not what is not mounted', async () => {
    const commands: string[][] = [];

    const run = async (command: string, args: string[]) => {
      commands.push([command, ...args]);
      if (args[1].startsWith('diskutil list')) return JSON.stringify(card.list);
      if (args[1].startsWith('diskutil info')) return JSON.stringify(card.infos[args[3] as keyof typeof card.infos]);
      throw new Error('no such command');
    };

    const drives = await listMacDrives(run);

    expect(drives).toEqual([
      expect.objectContaining({ id: '4E3A1B2C-5D6F-7089-90AB-CDEF12345678:63986471936', label: 'SD-014', mountPoint: '/Volumes/SD-014', fileSystem: 'fat32', removable: true, bus: 'usb', freeBytes: 12000000000, device: 'disk4s1' }),
      expect.objectContaining({ label: 'BACKUP-A', mountPoint: '/Volumes/BACKUP-A', fileSystem: 'apfs', removable: true, bus: 'usb', freeBytes: 251000000000, device: 'disk5s2' }),
    ]);
    expect(drives.map((drive) => drive.mountPoint)).not.toContain('/Volumes/none');
    // The unmounted partition is never asked about
    expect(commands.filter(([command]) => command === 'sh' )).toHaveLength(3);
    // A device is handed to the shell as an argument, never written into what it runs
    for (const [, , text, shell, device] of commands.slice(1)) {
      expect(text).toBe('diskutil info -plist "$1" | plutil -convert json -o - -');
      expect([shell, device]).toEqual(['sh', expect.stringMatching(/^disk\d+s\d$/)]);
    }
  });

  it('keeps what the list said of a volume that left before it could be asked about', async () => {
    const run = async (_command: string, args: string[]) => {
      if (args[1].startsWith('diskutil list')) return JSON.stringify(card.list);
      throw new Error('No such file or directory');
    };

    const drives = await listMacDrives(run);

    expect(drives).toHaveLength(2);
    expect(drives[0]).toMatchObject({ mountPoint: '/Volumes/SD-014', fileSystem: 'fat32', removable: true, bus: 'unknown', freeBytes: null });
  });
});

describe('Windows', () => {
  const { answer } = fixture('windows-cards');

  // Written from the cmdlets' documented shapes; not yet recorded on a Windows machine (2.7)
  it('reads a card by its letter, its serial and its capacity, on the bus its disk is on', () => {
    const drives = readWindowsDrives(answer as WindowsAnswer);
    const byMount = Object.fromEntries(drives.map((drive) => [drive.mountPoint, drive]));

    expect(byMount['E:\\']).toEqual({
      id: '1A2B3C4D:63986471936', label: 'SD-014', mountPoint: 'E:\\', fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000,
      removable: true, bus: 'sd', device: 'E:', serial: '00000A1B2C3D',
    });
    expect(byMount['C:\\']).toMatchObject({ removable: false, bus: 'internal', fileSystem: 'ntfs', serial: '0025_38B1_7C30_A1B2.' });
    // A USB disk is fixed to Windows and still leaves the computer
    expect(byMount['F:\\']).toMatchObject({ removable: false, bus: 'usb', fileSystem: 'exfat' });
    expect(isExternal(byMount['F:\\'])).toBe(true);
    expect(isExternal(byMount['C:\\'])).toBe(false);
    // A network drive and a disc are not drives of this computer
    expect(Object.keys(byMount)).toEqual(['C:\\', 'E:\\', 'F:\\']);
  });

  it('asks PowerShell once, and nothing of wmic', () => {
    expect(WINDOWS_DRIVES_SCRIPT).toContain('Get-CimInstance Win32_LogicalDisk');
    expect(WINDOWS_DRIVES_SCRIPT).toContain('Get-Partition');
    expect(WINDOWS_DRIVES_SCRIPT).toContain('Get-Disk');
    expect(WINDOWS_DRIVES_SCRIPT.toLowerCase()).not.toContain('wmic');
  });

  it('answers nothing when PowerShell said nothing it could read, and says when it did not run', async () => {
    expect(await listWindowsDrives(async () => 'not json')).toEqual([]);

    await expect(listWindowsDrives(async () => { throw new Error('powershell.exe: command not found'); })).rejects.toThrow('command not found');
  });
});

describe('Linux', () => {
  const { answer } = fixture('linux-cards');

  // Written from lsblk's documented JSON; not yet recorded on a Linux machine (2.7)
  it('reads every mounted volume with the medium it is on, under whatever lies between', () => {
    const byMount = Object.fromEntries(readLsblkDrives(answer as LsblkAnswer).map((drive) => [drive.mountPoint, drive]));

    expect(byMount['/media/mary/SD-014']).toEqual(expect.objectContaining({ id: '4E3A-1B2C:63986471936', label: 'SD-014', fileSystem: 'fat32', removable: true, bus: 'usb', device: '/dev/sda1' }));
    // A card in the computer's own slot
    expect(byMount['/media/mary/SD-007']).toMatchObject({ bus: 'sd', removable: true, fileSystem: 'exfat' });
    // The system disk, under LUKS and LVM: what the physical disk says is what the volume is
    expect(byMount['/']).toMatchObject({ bus: 'internal', removable: false, fileSystem: 'ext4' });
    expect(byMount['/boot/efi']).toMatchObject({ bus: 'internal', fileSystem: 'fat32' });
    expect(byMount['/media/mary/BACKUP-A']).toMatchObject({ bus: 'usb', removable: false });
    expect(isExternal(byMount['/media/mary/BACKUP-A'])).toBe(true);
    // A share is not a drive of this computer
    expect(byMount['/mnt/nas']).toBeUndefined();
  });
});

describe('listing the drives of a computer', () => {
  const run = async (command: string) => (command === 'lsblk' ? JSON.stringify({ blockdevices: [{ name: 'sda1', path: '/dev/sda1', type: 'part', size: 100, fstype: 'vfat', label: 'SD-014', uuid: 'a', mountpoint: '/media/mary/SD-014', rm: '1', tran: 'usb' }] }) : '');

  it('asks the reader of its system, and knows none for a system it does not', async () => {
    expect(await listDrives({ platform: 'linux', run })).toEqual([expect.objectContaining({ mountPoint: '/media/mary/SD-014', freeBytes: null })]);
    expect(await listDrives({ platform: 'freebsd', run })).toEqual([]);
  });

  it('asks the volume itself for the room on every system, and keeps what was said when it cannot', async () => {
    const stat = vi.fn(async () => ({ bavail: 41_200_000, bsize: 10_000 }));

    expect(await listDrives({ platform: 'linux', run, stat })).toEqual([expect.objectContaining({ freeBytes: 412_000_000_000 })]);
    expect(stat).toHaveBeenCalledWith('/media/mary/SD-014');
    expect(await listDrives({ platform: 'linux', run, stat: async () => { throw new Error('ENOENT'); } })).toEqual([expect.objectContaining({ freeBytes: null })]);
  });
});

describe('watching what is plugged in', () => {
  const sd014: Drive = { id: 'A:1', label: 'SD-014', mountPoint: '/Volumes/SD-014', fileSystem: 'fat32', sizeBytes: 100, freeBytes: null, removable: true, bus: 'usb', device: 'disk4s1', serial: null };
  const card = (mountPoint: string): Drive => ({ ...sd014, mountPoint });

  function watching(answer: () => Promise<Drive[]>, pollMs = 2000) {
    vi.useFakeTimers();
    const onError = vi.fn();
    const watcher = new DriveWatcher({ list: answer, pollMs, onError });
    const added: Drive[] = [];
    const removed: Drive[] = [];

    watcher.on('added', (drive: Drive) => added.push(drive));
    watcher.on('removed', (drive: Drive) => removed.push(drive));

    return { watcher, added, removed, onError, look: async () => { await watcher.scan(); } };
  }

  it('says when a drive comes, and again only when one does', async () => {
    let now: Drive[] = [];
    const { watcher, added, removed, look } = watching(async () => now);

    watcher.start(false);
    await look();
    now = [sd014];
    await look();
    await look();

    expect(added).toEqual([sd014]);
    expect(removed).toEqual([]);
    expect(watcher.mounted()).toEqual([sd014]);
    watcher.stop();
  });

  it('says when it goes, and when the same volume turns up somewhere else', async () => {
    let now: Drive[] = [sd014];
    const { watcher, added, removed, look } = watching(async () => now);

    await look();
    now = [card('/Volumes/SD-014-1')];
    await look();
    now = [];
    await look();

    expect(removed.map((drive) => drive.mountPoint)).toEqual(['/Volumes/SD-014', '/Volumes/SD-014-1']);
    expect(added.map((drive) => drive.mountPoint)).toEqual(['/Volumes/SD-014', '/Volumes/SD-014-1']);
    expect(watcher.mounted()).toEqual([]);
    watcher.stop();
  });

  it('looks every two seconds on its own, never two looks at once, and stops when told', async () => {
    let looks = 0;
    let finish: (() => void) | null = null;
    const { watcher } = watching(() => { looks += 1; return new Promise<Drive[]>((resolve) => { finish = () => resolve([]); }); }, 2000);

    watcher.start(false);
    await vi.advanceTimersByTimeAsync(6000);

    // The first look is still waiting: no second one was started
    expect(looks).toBe(1);
    finish!();
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(2000);
    expect(looks).toBe(2);
    finish!();
    await vi.advanceTimersByTimeAsync(0);

    watcher.stop();
    await vi.advanceTimersByTimeAsync(10000);
    expect(looks).toBe(2);
  });

  it('tells of a look that failed, and looks again', async () => {
    let fail = true;
    const { watcher, onError, look } = watching(async () => { if (fail) throw new Error('diskutil: permission denied'); return []; });

    await look();
    fail = false;
    await look();

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'diskutil: permission denied' }));
    expect(watcher.mounted()).toEqual([]);
    watcher.stop();
  });
});
