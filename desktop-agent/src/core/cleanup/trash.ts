// The computer's trash (docs/upgrade/04-editor-agent.md, section 17): a folder under the working
// folder, on the same volume as the copies, so that putting a copy there is a move and not a
// copy; a meeting's copies in a folder of their own; each named for its clip, so that two clips
// with one file name never meet. What is in it is none of the observer's business (core/observe).
import { promises as fs } from 'fs';
import path from 'path';

/** What the cleanup does to files; the real one is the disk, the tests give another */
export type TrashIo = {
  exists(file: string): Promise<boolean>;
  size(file: string): Promise<number>;
  mkdir(folder: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  remove(file: string): Promise<void>;
  /** The folder gone when nothing is left in it; left as it is otherwise */
  removeFolderIfEmpty(folder: string): Promise<void>;
};

export const TRASH_FOLDER = 'Gate 1 Trash';

export const diskIo: TrashIo = {
  exists: (file) => fs.access(file).then(() => true, () => false),
  size: async (file) => (await fs.stat(file)).size,
  mkdir: async (folder) => {
    await fs.mkdir(folder, { recursive: true });
  },
  move: (from, to) => fs.rename(from, to),
  remove: async (file) => {
    await fs.rm(file, { force: true });
  },
  removeFolderIfEmpty: async (folder) => {
    try {
      if ((await fs.readdir(folder)).length === 0) {
        await fs.rmdir(folder);
      }
    } catch {
      // Gone already, or not this computer's to remove: nothing more to do
    }
  },
};

/** A name a folder can have on any system: no separator, nothing that begins with a dot */
export function safeFolderName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();

  return cleaned === '' || cleaned.startsWith('.') ? `meeting-${cleaned.replace(/^\.+/, '') || 'x'}` : cleaned;
}

export const trashFolderOf = (root: string): string => path.join(root, TRASH_FOLDER);

/** Where a copy goes: the meeting's folder under the trash, with the clip's tag before its own name */
export function trashFileOf(root: string, meetingCode: string, clipTag: string, name: string): string {
  return path.join(trashFolderOf(root), safeFolderName(meetingCode), `${clipTag} ${path.basename(name)}`);
}
