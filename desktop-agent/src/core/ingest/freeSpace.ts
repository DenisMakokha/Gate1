// Whether the local disk has room for a card before anything is copied (04, section 5.3).
import { promises as fs } from 'fs';

/** Kept free besides the card's files, for what the computer writes meanwhile */
export const ROOM_MARGIN_BYTES = 2 * 1024 * 1024 * 1024;

export type Room = {
  ok: boolean;
  /** What the disk has, as the system says just now */
  freeBytes: number;
  /** The card's files and the margin */
  neededBytes: number;
  missingBytes: number;
};

/** Whether a folder's disk has room for so many bytes, with the margin kept. */
export async function roomFor(target: string, bytesNeeded: number, deps: { statfs?: (at: string) => Promise<{ bavail: number; bsize: number }>; margin?: number } = {}): Promise<Room> {
  const neededBytes = bytesNeeded + (deps.margin ?? ROOM_MARGIN_BYTES);
  let freeBytes = 0;

  try {
    const space = await (deps.statfs ?? ((at) => fs.statfs(at)))(target);

    freeBytes = space.bavail * space.bsize;
  } catch {
    // Nothing is claimed of a disk that cannot be asked
    freeBytes = 0;
  }

  return { ok: freeBytes >= neededBytes, freeBytes, neededBytes, missingBytes: Math.max(0, neededBytes - freeBytes) };
}
