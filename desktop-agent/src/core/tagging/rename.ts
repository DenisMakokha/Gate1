import { promises as fs } from 'fs';
import path from 'path';
import type { HeldSidecar } from '../ingest/registry';

// Giving a clip on this computer the name the server made for it (04, section 7). The copy
// keeps its folder and its extension, and what travelled with it from the card (its sidecars)
// takes the same name with its own extension, so that what belongs together stays together.

export type RenameResult =
  | { ok: true; path: string; changed: boolean; sidecars: HeldSidecar[] }
  | { ok: false; reason: 'missing' | 'taken' | 'failed'; message: string };

/** The name without its last extension; a name that starts with a dot has none */
function withoutExtension(name: string): string {
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(0, dot) : name;
}

/** The extension as it is written in the name, or null when there is none */
function extensionAsWritten(name: string): string | null {
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(dot + 1) : null;
}

const messages = {
  missing: 'The file is not on this computer any more.',
  taken: 'A file with that name is already in the folder.',
};

/**
 * Renames the copy to the name the server gave the clip. Nothing is overwritten: a file that
 * already has the name is left alone and said, since it may be another clip's copy. A copy
 * that already carries the name is left as it is.
 */
export async function renameClip(
  localPath: string,
  displayName: string,
  sidecars: HeldSidecar[] = [],
  options: { rename?: typeof fs.rename } = {},
): Promise<RenameResult> {
  const rename = options.rename ?? fs.rename;
  const folder = path.dirname(localPath);
  const target = path.join(folder, displayName);
  const same = (a: string, b: string) => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);

  if (same(target, localPath)) return { ok: true, path: localPath, changed: false, sidecars };

  try {
    if (!(await fs.stat(localPath)).isFile()) return { ok: false, reason: 'missing', message: messages.missing };
  } catch {
    return { ok: false, reason: 'missing', message: messages.missing };
  }

  try {
    await fs.access(target);

    return { ok: false, reason: 'taken', message: messages.taken };
  } catch {
    // The name is free
  }

  try {
    await rename(localPath, target);
  } catch (error) {
    return { ok: false, reason: 'failed', message: (error as Error)?.message ?? String(error) };
  }

  // The sidecars follow, each with the clip's new name and its own extension as the camera wrote
  // it; one that cannot is left where it is
  const base = withoutExtension(displayName);
  const moved: HeldSidecar[] = [];

  for (const sidecar of sidecars) {
    const extension = extensionAsWritten(sidecar.localPath);
    const to = path.join(path.dirname(sidecar.localPath), extension ? `${base}.${extension}` : base);

    if (same(to, sidecar.localPath)) {
      moved.push(sidecar);
      continue;
    }

    try {
      await fs.access(to);

      moved.push(sidecar);
    } catch {
      try {
        await rename(sidecar.localPath, to);
        moved.push({ path: sidecar.path, localPath: to });
      } catch {
        moved.push(sidecar);
      }
    }
  }

  return { ok: true, path: target, changed: true, sidecars: moved };
}
