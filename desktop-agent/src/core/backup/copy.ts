// One file onto the backup disk (04, section 16): copied whole and read back by the engine,
// given its name only once the two hashes agree, and then held against the server's own hash for
// the clip. A copy that hashes otherwise is taken off the disk and made once more; still
// otherwise, it is not left there, and what was written is reported so the disk is not believed.
import { ROOM_MARGIN_BYTES } from '../ingest/freeSpace';
import type { Copied, CopyFailure, CopyResult } from '../ingest/engine';
import type { JobResult } from '../ingest/runner';

/** What the copy needs of the computer; the real one is the file system and the engine */
export type CopyIo = {
  /** Copies a file whole, reads it back, flushes it and gives it its name (core/ingest/engine.ts, `bringIn`) */
  bring: (source: string, target: string, size: number) => Promise<JobResult>;
  hash: (target: string) => Promise<Copied>;
  exists: (target: string) => Promise<boolean>;
  remove: (target: string) => Promise<void>;
  /** The room on the disk, in bytes; null when the system does not say */
  room: (mountPoint: string) => Promise<number | null>;
};

export type CopyJob = { source: string; target: string; expected: string | null; bytes: number };

export type CopyOutcome =
  | { ok: true; sha256: string; bytes: number; /** Already there, and right: nothing was written */ already: boolean }
  | { ok: false; reason: 'hash_mismatch' | 'no-room' | 'read-error' | 'write-error' | 'aborted' | 'source_gone'; message: string; /** What was written, when it was wrong */ sha256?: string };

export const ROOM_MARGIN = ROOM_MARGIN_BYTES;

const failed = (reason: Extract<CopyOutcome, { ok: false }>['reason'], message: string, sha256?: string): CopyOutcome => ({ ok: false, reason, message, ...(sha256 ? { sha256 } : {}) });

/** What a failure of the engine is called here */
export function reasonOf(result: CopyFailure): Extract<CopyOutcome, { ok: false }>['reason'] {
  if (result.reason === 'no-room') return 'no-room';
  if (result.reason === 'aborted') return 'aborted';
  if (result.reason === 'read-error') return 'source_gone';
  return 'write-error';
}

const same = (found: Copied, expected: string | null) => expected === null || found.sha256.toLowerCase() === expected.toLowerCase();

export async function copyToDisk(io: CopyIo, mountPoint: string, job: CopyJob): Promise<CopyOutcome> {
  // A file already there is from a run that ended before the server heard of it: read, not written again
  if (await io.exists(job.target).catch(() => false)) {
    const there = await io.hash(job.target).catch(() => null);

    if (there && same(there, job.expected)) return { ok: true, sha256: there.sha256, bytes: there.sizeBytes, already: true };

    await io.remove(job.target).catch(() => undefined);
  }

  const room = await io.room(mountPoint).catch(() => null);

  if (room !== null && room < job.bytes + ROOM_MARGIN) {
    return failed('no-room', `The disk has ${room} bytes left; the file is ${job.bytes}.`);
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const made = await io.bring(job.source, job.target, job.bytes);

    if (!made.ok) return failed(reasonOf(made), made.message);

    if (same(made, job.expected)) return { ok: true, sha256: made.sha256, bytes: made.sizeBytes, already: false };

    // Not the clip the server holds: off the disk, and once more from the start
    await io.remove(job.target).catch(() => undefined);

    if (attempt === 1) return failed('hash_mismatch', 'The copy does not read as the server holds this clip.', made.sha256);
  }

  return failed('write-error', 'The copy was not made.');
}
