// What is in the working folder, as the observer reads it (04, section 9): every video file
// under the folder, with its size and time, and which of them has stopped growing.
import { promises as fs } from 'fs';
import { join } from 'path';
import { DEFAULT_EXTENSIONS, SYSTEM_FOLDERS, listDeps, type Entry, type ListDeps } from '../ingest/listFiles';

/** A video file under the working folder: `path` is the whole path on this computer */
export type Found = { path: string; size: number; mtime: number };

const extension = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/**
 * Every video file under the folder, in path order. What the system drops, what begins with a
 * dot, a copy still under way (`.part`) and a file of another kind are left out; a folder that
 * cannot be entered is skipped and said. The folders named in `skip` are not entered: the
 * computer's trash is one, since what is in it is not a copy the person put in (04, section 17).
 */
export async function scanWorkingFolder(root: string, extensions: string[] = DEFAULT_EXTENSIONS, deps: ListDeps = listDeps, skip: string[] = []): Promise<{ found: Found[]; skipped: string[] }> {
  const wanted = new Set(extensions.map((name) => name.toLowerCase()));
  const notEntered = new Set(skip);
  const skipped: string[] = [];
  const found: Found[] = [];

  const walk = async (folder: string, below: string): Promise<void> => {
    let entries: Entry[];

    try {
      entries = await deps.readdir(folder);
    } catch (error) {
      skipped.push(`${below || '/'}: ${(error as Error)?.message ?? 'could not be read'}`);

      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') || SYSTEM_FOLDERS.includes(entry.name)) continue;

      // A folder that is none of the observer's business: walked past without a word
      if (entry.isDirectory && notEntered.has(entry.name)) continue;

      const at = join(folder, entry.name);
      const relative = below ? `${below}/${entry.name}` : entry.name;

      if (entry.isDirectory) {
        await walk(at, relative);
        continue;
      }

      if (!wanted.has(extension(entry.name))) continue;

      try {
        const stat = await deps.stat(at);

        found.push({ path: at, size: stat.size, mtime: Math.floor(stat.mtimeMs / 1000) });
      } catch (error) {
        skipped.push(`${relative}: ${(error as Error)?.message ?? 'could not be sized'}`);
      }
    }
  };

  await walk(root, '');

  return { found: found.sort((a, b) => a.path.localeCompare(b.path)), skipped };
}

/**
 * Which of the files have stopped growing: one seen at the last look with the same size it has
 * now. A file being written (a person dragging it in, a camera's software exporting) is left
 * for a later look. Says too what the next look should compare with.
 */
export function settled(found: Found[], seenBefore: ReadonlyMap<string, number>): { settled: Found[]; seen: Map<string, number> } {
  const seen = new Map(found.map((file) => [file.path, file.size]));

  return { settled: found.filter((file) => seenBefore.get(file.path) === file.size), seen };
}
