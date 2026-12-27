// What is plugged in, apart from how each system finds out (docs/upgrade/04-editor-agent.md,
// section 4). The readers of each system are in files of their own; each is a pure reading of
// recorded output, tried on fixtures, and the command that produces it.

/** A volume that is mounted, so that its files can be read */
export type Drive = {
  /** `<UUID or serial>:<capacity in bytes>`: the same card the same id, whatever its letter */
  id: string;
  /** The name on the volume, such as SD-014: the human key */
  label: string;
  /** Where it is mounted: `E:\`, `/Volumes/SD-014`, `/media/mary/SD-014` */
  mountPoint: string;
  /** As the system names it, in words: fat32, exfat, ntfs, apfs... */
  fileSystem: string;
  sizeBytes: number;
  /** Null when the system does not say */
  freeBytes: number | null;
  /** What the system says of the medium itself; a USB disk can be fixed and still leave */
  removable: boolean | null;
  bus: 'usb' | 'sd' | 'internal' | 'other' | 'unknown';
  /** The device or letter as the system has it: disk4s1, E:, sdb1 */
  device: string;
  serial: string | null;
};

export type Bus = Drive['bus'];

/** What is read from one system's output before it is a Drive */
export type VolumeFacts = {
  id: string | null;
  label?: string | null;
  mountPoint?: string | null;
  fileSystem?: string | null;
  sizeBytes?: number | null;
  freeBytes?: number | null;
  removable?: boolean | null;
  bus?: Bus;
  device: string;
  serial?: string | null;
};

/** The id of a card, from what never changes while it is the same card (04 section 4) */
export function volumeId({ uuid, serial, sizeBytes }: { uuid?: string | null; serial?: string | null; sizeBytes?: number | null }): string | null {
  const key = (uuid || serial || '').trim();

  if (!key || !sizeBytes) return null;

  return `${key.toUpperCase()}:${sizeBytes}`;
}

/** The file system in one word for every system: msdos, vfat and DOS_FAT_32 are FAT32 */
export function fileSystemWord(named: string | null | undefined): string {
  const word = (named ?? '').toLowerCase();

  if (['msdos', 'fat32', 'vfat', 'dos_fat_32', 'windows_fat_32'].includes(word)) return 'fat32';
  if (['fat16', 'windows_fat_16', 'dos_fat_16'].includes(word)) return 'fat16';
  if (word === 'exfat') return 'exfat';
  if (word === 'ntfs') return 'ntfs';
  if (word === 'apfs' || word === 'apple_apfs') return 'apfs';
  if (word === 'hfs+' || word === 'hfsplus' || word === 'apple_hfs') return 'hfs+';
  if (word === 'ext4') return 'ext4';
  return word || 'unknown';
}

/** From what a system says to a Drive; only a mounted volume with room to its name becomes one */
export function toDrive(facts: VolumeFacts): Drive | null {
  const mountPoint = (facts.mountPoint ?? '').trim();

  if (!mountPoint) return null;

  return {
    id: facts.id ?? `${facts.device}:${facts.sizeBytes ?? 0}`,
    label: (facts.label ?? '').trim(),
    mountPoint,
    fileSystem: fileSystemWord(facts.fileSystem),
    sizeBytes: facts.sizeBytes ?? 0,
    freeBytes: facts.freeBytes ?? null,
    removable: facts.removable ?? null,
    bus: facts.bus ?? 'unknown',
    device: facts.device,
    serial: (facts.serial ?? '').trim() || null,
  };
}

/** Can leave the computer without a screwdriver: a card, a USB disk, a share is not one */
export function isExternal(drive: Drive): boolean {
  return drive.removable === true || drive.bus === 'usb' || drive.bus === 'sd';
}
