// What a copy that was interrupted leaves behind: `.part` files. On a restart they are swept
// before anything else is copied (04, section 5.3): a file that is not whole is worth nothing.
import { promises as fs } from 'fs';
import { join } from 'path';
import { PART_SUFFIX } from './engine';

/** Every `.part` under the folders given, deepest first; nothing else is touched. */
export async function sweepParts(folders: string[]): Promise<string[]> {
  const swept: string[] = [];

  const walk = async (folder: string): Promise<void> => {
    let entries;

    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const at = join(folder, entry.name);

      if (entry.isDirectory()) await walk(at);
      else if (entry.name.endsWith(PART_SUFFIX)) {
        await fs.rm(at, { force: true });
        swept.push(at);
      }
    }
  };

  for (const folder of folders) await walk(folder);

  return swept;
}
