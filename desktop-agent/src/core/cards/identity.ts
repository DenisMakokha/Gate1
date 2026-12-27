// Which card a volume is, and whether it is a camera's at all (docs/upgrade/04-editor-agent.md,
// section 4; 03-api.md, section 3).
import { isExternal, type Drive } from '../drives';

/** The folders a camera makes on its card */
export const CAMERA_FOLDERS = ['DCIM', 'PRIVATE', 'AVCHD', 'MPROOT', 'VIDEO'];

/** What cameras format their cards with */
export const CARD_FILE_SYSTEMS = ['fat32', 'exfat'];

/** What is said of a volume when the server is asked which card it is */
export type Sighting = {
  volume_id: string;
  label: string;
  capacity_bytes: number;
  free_bytes: number | null;
  mount: string;
  filesystem: string;
};

export function describeDrive(drive: Drive): Sighting {
  return {
    volume_id: drive.id,
    label: drive.label,
    capacity_bytes: drive.sizeBytes,
    free_bytes: drive.freeBytes,
    mount: drive.mountPoint,
    filesystem: drive.fileSystem,
  };
}

/**
 * Is it a camera card? Removable or on a USB or SD bus, FAT32 or exFAT, and carrying one of the
 * folders a camera makes. Anything else is left alone unless the person says to copy it.
 * `foldersThere` is what the root of the volume holds, in any case.
 */
export function looksLikeCameraCard(drive: Drive, foldersThere: string[]): boolean {
  if (!isExternal(drive) || !CARD_FILE_SYSTEMS.includes(drive.fileSystem)) return false;

  const upper = new Set(foldersThere.map((name) => name.toUpperCase()));

  return CAMERA_FOLDERS.some((name) => upper.has(name));
}
