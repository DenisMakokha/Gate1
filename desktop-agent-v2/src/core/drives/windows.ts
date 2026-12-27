// Drives on Windows: one call to PowerShell answers with JSON. wmic is gone: it is absent from
// current Windows 11 builds, and its fallback here was to guess at letters.
//
// The output is written from the shapes the cmdlets are documented to answer in; it has not
// been recorded on a Windows machine (2.7 does that, and __tests__/fixtures/windows-*.json with it).
import type { Run } from '../device/workingFolder';
import { toDrive, volumeId, type Bus, type Drive, type VolumeFacts } from './types';

type LogicalDisk = { letter?: string; label?: string; fileSystem?: string; serial?: string; size?: number | null; free?: number | null; driveType?: string };
type Partition = { letter?: string; disk?: number; size?: number | null };
type Disk = { number?: number; bus?: string; serial?: string; size?: number | null; model?: string };
export type WindowsAnswer = { logical?: LogicalDisk[]; partitions?: Partition[]; disks?: Disk[] };

export const WINDOWS_DRIVES_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$logical = @(Get-CimInstance Win32_LogicalDisk | ForEach-Object { @{ letter = ([string]$_.DeviceID).TrimEnd(':'); label = [string]$_.VolumeName; fileSystem = [string]$_.FileSystem; serial = [string]$_.VolumeSerialNumber; size = $_.Size; free = $_.FreeSpace; driveType = [string]$_.DriveType } })",
  "$partitions = @(Get-Partition | Where-Object { $_.DriveLetter } | ForEach-Object { @{ letter = [string]$_.DriveLetter; disk = $_.DiskNumber; size = $_.Size } })",
  "$disks = @(Get-Disk | ForEach-Object { @{ number = $_.Number; bus = [string]$_.BusType; serial = [string]$_.SerialNumber; size = $_.Size; model = [string]$_.FriendlyName } })",
  '@{ logical = $logical; partitions = $partitions; disks = $disks } | ConvertTo-Json -Depth 4 -Compress',
].join('; ');

/** DriveType as Win32_LogicalDisk numbers it: 2 removable, 3 fixed; 4 is a network drive, 5 a disc */
export function removableOf(driveType: string | undefined): boolean | null {
  if (driveType === '2') return true;
  if (driveType === '3') return false;
  return null;
}

/** The bus a disk is on, as Get-Disk names it */
export function busOf(bus: string | undefined): Bus {
  const said = (bus ?? '').trim().toLowerCase();

  if (said === 'usb') return 'usb';
  if (said === 'sd') return 'sd';
  if (['nvme', 'sata', 'sas', 'raid', 'iscsi', 'virtual', 'file backed virtual', 'ssa', 'fibre channel'].includes(said)) return 'internal';
  if (!said) return 'unknown';
  return 'other';
}

/** The drives of a PowerShell answer: a volume with a letter, found on its disk for the bus */
export function readWindowsDrives(answer: WindowsAnswer): Drive[] {
  const diskOfLetter = new Map((answer.partitions ?? []).map((part) => [part.letter, part.disk]));
  const disks = new Map((answer.disks ?? []).map((disk) => [disk.number, disk]));

  return (answer.logical ?? [])
    .filter((volume) => volume.letter && (volume.driveType === '2' || volume.driveType === '3'))
    .map((volume): VolumeFacts => {
      const disk = disks.get(diskOfLetter.get(volume.letter));

      return {
        id: volumeId({ uuid: volume.serial, sizeBytes: volume.size ?? disk?.size ?? null }),
        label: volume.label ?? null,
        mountPoint: `${volume.letter}:\\`,
        fileSystem: volume.fileSystem ?? null,
        sizeBytes: volume.size ?? disk?.size ?? null,
        freeBytes: volume.free ?? null,
        removable: removableOf(volume.driveType),
        bus: busOf(disk?.bus),
        device: `${volume.letter}:`,
        serial: (disk?.serial ?? '').trim() || null,
      };
    })
    .map(toDrive)
    .filter((drive): drive is Drive => drive !== null);
}

/** The mounted volumes with a letter on this computer. Throws when PowerShell does not answer. */
export async function listWindowsDrives(run: Run): Promise<Drive[]> {
  const text = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_DRIVES_SCRIPT]);

  try {
    return readWindowsDrives(JSON.parse(text));
  } catch {
    return [];
  }
}
