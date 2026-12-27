// What is on a card, as the copy engine wants it (docs/upgrade/04-editor-agent.md, section 4).
import { promises as fs } from 'fs';
import { join } from 'path';

/** Video files, by extension; the meeting's settings may add to these */
export const DEFAULT_EXTENSIONS = ['mp4', 'mov', 'mts', 'm2ts', 'mxf', 'avi'];

/** Files that travel with a clip: the same base name, one of these extensions */
export const DEFAULT_SIDECARS = ['jpg', 'thm', 'xmp', 'wav', 'nrt'];

/** What every system drops on a card; never a clip, never copied */
export const SYSTEM_FOLDERS = ['System Volume Information', '.Trashes', '.fseventsd', '.Spotlight-V100', '.DocumentRevisions-V100', '.TemporaryItems', '$RECYCLE.BIN', 'FOUND.000', 'LOST.DIR'];

export type CardFile = {
  /** From the root of the card, with forward slashes: DCIM/100MEDIA/FILE0001.MP4 */
  path: string;
  name: string;
  size: number;
  mtime: number;
  /** The files that travel with it, by the same rule */
  sidecars: Array<{ path: string; name: string; size: number; mtime: number }>;
  /** Why it could not be sized; such a file is copied never and said at once */
  unreadable?: string;
};

export type Entry = { name: string; isDirectory: boolean };
export type ListDeps = {
  readdir: (target: string) => Promise<Entry[]>;
  stat: (target: string) => Promise<{ size: number; mtimeMs: number }>;
};

export const listDeps: ListDeps = {
  readdir: async (target) => (await fs.readdir(target, { withFileTypes: true })).map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() })),
  stat: async (target) => {
    const stat = await fs.stat(target);

    return { size: stat.size, mtimeMs: stat.mtimeMs };
  },
};

const extension = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');
const baseName = (name: string) => (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name);

/** Every file under a folder, by relative path; what cannot be entered is said and skipped */
async function walk(target: string, below: string, deps: ListDeps, skipped: string[]): Promise<string[]> {
  let entries: Entry[];

  try {
    entries = await deps.readdir(target);
  } catch (error) {
    skipped.push(`${below || '/'}: ${(error as Error)?.message ?? 'could not be read'}`);

    return [];
  }

  const files: string[] = [];

  for (const entry of entries) {
    if (SYSTEM_FOLDERS.includes(entry.name) || entry.name.startsWith('.')) continue;

    const relative = below ? `${below}/${entry.name}` : entry.name;

    if (entry.isDirectory) files.push(...(await walk(join(target, entry.name), relative, deps, skipped)));
    else files.push(relative);
  }

  return files;
}

async function sized(target: string, deps: ListDeps): Promise<{ size: number; mtime: number; error?: string }> {
  try {
    const stat = await deps.stat(target);

    return { size: stat.size, mtime: Math.floor(stat.mtimeMs / 1000) };
  } catch (error) {
    return { size: 0, mtime: 0, error: (error as Error)?.message ?? 'could not be sized' };
  }
}

/**
 * The clips on a card, each with the sidecars that travel with it, in path order (the
 * card's folders are read in whatever order the system gives them). Files the system
 * drops are left alone; so is everything else.
 */
export async function listCardFiles(
  mountPoint: string,
  { extensions = DEFAULT_EXTENSIONS, sidecars = DEFAULT_SIDECARS }: { extensions?: string[]; sidecars?: string[] } = {},
  deps: ListDeps = listDeps,
): Promise<{ files: CardFile[]; skipped: string[] }> {
  const skipped: string[] = [];
  const all = (await walk(mountPoint, '', deps, skipped)).sort();
  const wanted = new Set(extensions);
  const travelling = new Set(sidecars);
  const files: CardFile[] = [];

  for (const path of all) {
    const name = path.slice(path.lastIndexOf('/') + 1);

    if (!wanted.has(extension(name))) continue;

    const found = await sized(join(mountPoint, path), deps);
    const file: CardFile = { path, name, size: found.size, mtime: found.mtime, sidecars: [] };

    if (found.error) file.unreadable = found.error;

    // A sidecar has the clip's base name, in its folder, and a sidecar's extension; names on a card
    // may be in any case, so both are compared as lower case
    const folder = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    const stem = `${folder ? `${folder}/` : ''}${baseName(name)}`.toLowerCase();

    for (const other of all) {
      // The stem ends at the clip's base name: FILE0001.JPG travels, FILE0001A.JPG does not
      if (other === path || !other.toLowerCase().startsWith(`${stem}.`)) continue;
      if (!travelling.has(extension(other.slice(other.lastIndexOf('/') + 1)))) continue;

      const side = await sized(join(mountPoint, other), deps);

      file.sidecars.push({ path: other, name: other.slice(other.lastIndexOf('/') + 1), size: side.size, mtime: side.mtime });
    }

    files.push(file);
  }

  return { files, skipped };
}

/** The bytes a card's clips take, sidecars included */
export function bytesOf(files: CardFile[]): number {
  return files.reduce((sum, file) => sum + file.size + file.sidecars.reduce((side, sidecar) => side + sidecar.size, 0), 0);
}
