// Which card a volume is, and whether it is a camera's at all (docs/upgrade/04-editor-agent.md,
// section 4; 03-api.md, section 3).
import { readdir } from 'fs/promises';
import type { Dirent } from 'fs';
import path from 'path';
import { isExternal, type Drive } from '../drives';
import { DEFAULT_EXTENSIONS } from '../ingest/listFiles';

/** The folders a camera makes on its card */
export const CAMERA_FOLDERS = ['DCIM', 'PRIVATE', 'AVCHD', 'MPROOT', 'VIDEO'];

/** What cameras format their cards with */
export const CARD_FILE_SYSTEMS = ['fat32', 'exfat'];

/** The files that are clips, by extension: what the copy engine copies (core/ingest/listFiles.ts) */
export const CLIP_EXTENSIONS = DEFAULT_EXTENSIONS;

/** How many entries are looked at on a disk before it is taken to hold no clip */
export const LOOK_AT_MOST = 50_000;

const extensionOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/**
 * Whether a clip lies anywhere on the volume, by what the copy engine would copy (its list of
 * kinds, `CLIP_EXTENSIONS`). Only names are read, not the files, and the look stops at the first
 * clip; a disk that holds none is looked through until `LOOK_AT_MOST` entries, so that a large disk
 * that is not a card does not hold up the window. A root that cannot be read throws, as the walk
 * is no use then; a folder that cannot be opened is passed over. The walk is once, as the disk arrives.
 */
export async function holdsClips(mountPoint: string, lookAtMost: number = LOOK_AT_MOST): Promise<boolean> {
  const pending = [mountPoint];
  let looked = 0;

  while (pending.length > 0) {
    const target = pending.pop() as string;
    let entries: Dirent[];

    try {
      entries = await readdir(target, { withFileTypes: true });
    } catch (error) {
      if (target === mountPoint) throw error;
      continue;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) pending.push(path.join(target, entry.name));
      else if (CLIP_EXTENSIONS.includes(extensionOf(entry.name))) return true;

      if (++looked > lookAtMost) return false;
    }
  }

  return false;
}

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
 * Is it a camera card by what lies at its root? Removable or on a USB or SD bus, FAT32 or exFAT, and
 * carrying one of the folders a camera makes, or a clip at the root. Anything else is left alone
 * unless the person says to copy it. `entriesThere` is what the root of the volume holds, names of
 * folders and files alike.
 */
export function looksLikeCameraCard(drive: Drive, entriesThere: string[]): boolean {
  if (!isExternal(drive) || !CARD_FILE_SYSTEMS.includes(drive.fileSystem)) return false;

  const upper = new Set(entriesThere.map((name) => name.toUpperCase()));

  if (CAMERA_FOLDERS.some((name) => upper.has(name))) return true;

  return entriesThere.some((name) => CLIP_EXTENSIONS.includes(extensionOf(name)));
}

/**
 * Is it a camera card, as far as this computer can tell without the person: by its root (above), and
 * when the root says nothing, by whether a clip lies anywhere on it. Until 31 December 2026 the five
 * folder names alone decided, and the venue's cameras, which keep .MP4, .MTS and .MXF in folders of
 * their own naming, were never recognised: the agent said nothing, card after card.
 */
export async function isCameraCard(drive: Drive, entriesThere: string[], holds: (mountPoint: string) => Promise<boolean> = holdsClips): Promise<boolean> {
  if (!isExternal(drive) || !CARD_FILE_SYSTEMS.includes(drive.fileSystem)) return false;

  if (looksLikeCameraCard(drive, entriesThere)) return true;

  try {
    return await holds(drive.mountPoint);
  } catch {
    return false;
  }
}
