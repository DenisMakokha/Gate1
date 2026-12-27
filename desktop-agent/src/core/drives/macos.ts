// Drives on a Mac: what diskutil says, as JSON. diskutil answers in a property list; the Mac's
// own plutil turns it into JSON on the way. The list names every external device and, on each
// partition, where it is mounted and its UUID; the rest is asked of each mounted volume
// (__tests__/fixtures/macos-*.json hold what a Mac wrote).
import type { Run } from '../device/workingFolder';
import { toDrive, volumeId, type Bus, type Drive, type VolumeFacts } from './types';

/** One disk of `diskutil list -plist`, its partitions under it; a partition that is mounted says where */
export type DiskutilDisk = {
  DeviceIdentifier?: string;
  Size?: number;
  Content?: string;
  MountPoint?: string;
  VolumeName?: string;
  VolumeUUID?: string;
  Partitions?: DiskutilDisk[];
};

export type DiskutilList = { AllDisksAndPartitions?: DiskutilDisk[] };

/** One volume as `diskutil info -plist` says it (the protocol is BusProtocol in the property list) */
export type DiskutilInfo = {
  DeviceIdentifier?: string;
  MountPoint?: string;
  VolumeName?: string;
  VolumeUUID?: string;
  FilesystemType?: string;
  TotalSize?: number;
  FreeSpace?: number;
  APFSContainerFree?: number;
  ContainerFreeSpace?: number;
  Ejectable?: boolean;
  Internal?: boolean;
  RemovableMedia?: boolean;
  Removable?: boolean;
  BusProtocol?: string;
};

/** The bus a volume is on, from the protocol diskutil names */
export function busOf(protocol: string | null | undefined, internal: boolean | undefined): Bus {
  const said = (protocol ?? '').toLowerCase();

  if (/sdxc|sd card|sd memory|mmc|\bsd\b/.test(said)) return 'sd';
  if (said.includes('usb')) return 'usb';
  if (internal === true) return 'internal';
  if (!said) return 'unknown';
  return 'other';
}

/** The partitions mounted, as the list alone says them: an external list makes them all removable */
export function readDiskutilList(list: DiskutilList): VolumeFacts[] {
  const facts: VolumeFacts[] = [];

  const walk = (disks: DiskutilDisk[] | undefined) => {
    for (const disk of disks ?? []) {
      if (disk.MountPoint && disk.DeviceIdentifier) {
        facts.push({
          id: volumeId({ uuid: disk.VolumeUUID, sizeBytes: disk.Size }),
          label: disk.VolumeName ?? null,
          mountPoint: disk.MountPoint,
          fileSystem: disk.Content ?? null,
          sizeBytes: disk.Size ?? null,
          removable: true,
          device: disk.DeviceIdentifier,
        });
      }
      walk(disk.Partitions);
    }
  };

  walk(list.AllDisksAndPartitions);

  return facts;
}

/** What the volume's own dictionary adds: its bus, whether it can be taken out, its room */
export function readDiskutilInfo(facts: VolumeFacts, info: DiskutilInfo): VolumeFacts {
  const internal = info.Internal === true;

  return {
    ...facts,
    id: facts.id ?? volumeId({ uuid: info.VolumeUUID, sizeBytes: info.TotalSize }),
    label: info.VolumeName ?? facts.label ?? null,
    fileSystem: info.FilesystemType ?? facts.fileSystem ?? null,
    sizeBytes: facts.sizeBytes ?? info.TotalSize ?? null,
    // APFS volumes share their container's room; a FAT or exFAT volume has its own
    freeBytes: info.FreeSpace || info.APFSContainerFree || info.ContainerFreeSpace || null,
    // Whatever is not in the computer can be taken out of it
    removable: internal ? info.RemovableMedia === true || info.Removable === true : true,
    bus: busOf(info.BusProtocol, info.Internal),
  };
}

function parse(text: string): DiskutilList & DiskutilInfo {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** The external volumes mounted on this Mac, with their files readable */
export async function listMacDrives(run: Run): Promise<Drive[]> {
  const list = parse(await run('sh', ['-c', 'diskutil list -plist external physical | plutil -convert json -o - -']));
  const listed = readDiskutilList(list);

  const asked = await Promise.all(listed.map(async (facts) => {
    // The device is handed over as an argument, never written into the command
    try {
      return readDiskutilInfo(facts, parse(await run('sh', ['-c', 'diskutil info -plist "$1" | plutil -convert json -o - -', 'sh', facts.device])));
    } catch {
      // Gone between the list and the question: what the list said stands
      return facts;
    }
  }));

  return asked.map(toDrive).filter((drive): drive is Drive => drive !== null);
}
