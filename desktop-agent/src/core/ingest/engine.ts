// The copy itself (docs/upgrade/04-editor-agent.md, section 5.2): each file is read once from
// the card in blocks; every block goes to the SHA-256 and to the output; the copy is read back
// from the local disk and hashed again while the next file is still copying; the two must agree;
// and only then is the output flushed and given its final name. The card is never read twice.
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { dirname } from 'path';

export const BLOCK_BYTES = 8 * 1024 * 1024;
/** Files above this are read one at a time, so the card sees one stream */
export const LARGE_FILE_BYTES = 64 * 1024 * 1024;
/** Smaller files are read this many at a time */
export const SMALL_FILES_AT_ONCE = 4;
export const PART_SUFFIX = '.part';

export type Copied = { ok: true; sha256: string; sizeBytes: number };
export type CopyFailure =
  | { ok: false; reason: 'read-error' | 'write-error' | 'no-room' | 'aborted' | 'short' | 'mismatch'; message: string };
export type CopyResult = Copied | CopyFailure;

export type CopyDeps = {
  blockSize?: number;
  /** Called after every block with how many bytes of the file are done */
  onBlock?: (doneBytes: number) => void;
  signal?: AbortSignal;
};

const failed = (reason: CopyFailure['reason'], message: string): CopyFailure => ({ ok: false, reason, message });

/** What a failure to read or write is called, by the system's own word for it */
export function reasonOf(error: unknown, writing: boolean): CopyFailure['reason'] {
  const code = (error as { code?: string })?.code ?? '';

  if (code === 'ABORTED') return 'aborted';
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'no-room';
  if (code === 'SHORT_READ') return 'short';
  if (writing) return 'write-error';

  return 'read-error';
}

const aborted = () => Object.assign(new Error('Stopped before the file was whole.'), { code: 'ABORTED' });

/**
 * Reads a file once and writes another, hashing as it goes. The output is made its final
 * size before the first block is written. Says the hash of what was read.
 */
export async function copyAndHash(source: string, target: string, deps: CopyDeps = {}): Promise<CopyResult> {
  const blockSize = deps.blockSize ?? BLOCK_BYTES;
  const buffer = Buffer.allocUnsafe(blockSize);
  const hash = createHash('sha256');
  let input: Awaited<ReturnType<typeof fs.open>> | null = null;
  let output: Awaited<ReturnType<typeof fs.open>> | null = null;
  let reading = true;

  // Stopped before it began: the card is not touched at all
  if (deps.signal?.aborted) return failed('aborted', 'Stopped before the file was begun.');

  try {
    const size = (await fs.stat(source)).size;

    input = await fs.open(source, 'r');
    reading = false;
    output = await fs.open(target, 'w');
    await output.truncate(size);

    let position = 0;

    while (position < size) {
      if (deps.signal?.aborted) throw aborted();

      reading = true;
      const { bytesRead } = await input.read(buffer, 0, Math.min(blockSize, size - position), position);

      if (bytesRead === 0) throw Object.assign(new Error(`The card said ${size} bytes and gave ${position}.`), { code: 'SHORT_READ' });

      reading = false;
      const block = buffer.subarray(0, bytesRead);

      hash.update(block);
      await output.write(block, 0, bytesRead, position);
      position += bytesRead;
      deps.onBlock?.(position);
    }

    return { ok: true, sha256: hash.digest('hex'), sizeBytes: size };
  } catch (error) {
    // A block that would not come off the card is the card's; one that would not go to the disk is the disk's
    return failed(reasonOf(error, !reading), (error as Error)?.message ?? 'The file could not be copied.');
  } finally {
    await input?.close().catch(() => undefined);
    await output?.close().catch(() => undefined);
  }
}

/** Reads a file from the local disk and says its hash and size. */
export async function hashFile(target: string, deps: CopyDeps = {}): Promise<Copied> {
  const blockSize = deps.blockSize ?? BLOCK_BYTES;
  const buffer = Buffer.allocUnsafe(blockSize);
  const hash = createHash('sha256');
  const size = (await fs.stat(target)).size;
  const input = await fs.open(target, 'r');

  try {
    let position = 0;

    while (position < size) {
      const { bytesRead } = await input.read(buffer, 0, Math.min(blockSize, size - position), position);

      if (bytesRead === 0) break;

      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }

    return { ok: true, sha256: hash.digest('hex'), sizeBytes: size };
  } finally {
    await input.close();
  }
}

/** Reads the copy back from the local disk: the two hashes must agree, and the size with them. */
export async function verifyCopy(target: string, expected: Copied, deps: CopyDeps = {}): Promise<CopyResult> {
  let again: Copied;

  try {
    again = await hashFile(target, deps);
  } catch (error) {
    return failed('read-error', `The copy could not be read back: ${(error as Error)?.message ?? ''}`.trim());
  }

  if (again.sizeBytes !== expected.sizeBytes) return failed('mismatch', `The copy is ${again.sizeBytes} bytes; the card's file is ${expected.sizeBytes}.`);
  if (again.sha256 !== expected.sha256) return failed('mismatch', 'The copy does not read back as the card gave it.');

  return again;
}

/** Makes the folder a copy goes into; says why it could not, or nothing */
async function makeFolderFor(target: string): Promise<string | null> {
  try {
    await fs.mkdir(dirname(target), { recursive: true });

    return null;
  } catch (error) {
    return (error as Error)?.message ?? 'The folder for the copy could not be made.';
  }
}

/**
 * The whole of one file: copied, read back, flushed once, and given its final name only
 * once the two hashes agree. A file that fails leaves no `.part` behind.
 */
export async function bringIn(source: string, finalPath: string, deps: CopyDeps = {}): Promise<CopyResult & { path?: string }> {
  const part = `${finalPath}${PART_SUFFIX}`;
  const noFolder = await makeFolderFor(finalPath);

  if (noFolder) return failed('write-error', noFolder);

  const copied = await copyAndHash(source, part, deps);

  if (!copied.ok) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return copied;
  }

  const verified = await verifyCopy(part, copied, deps);

  if (!verified.ok) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return verified;
  }

  try {
    // One flush per file, when its verification passes
    const handle = await fs.open(part, 'r');

    await handle.sync();
    await handle.close();
    await fs.rename(part, finalPath);
  } catch (error) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return failed('write-error', (error as Error)?.message ?? 'The copy could not be put in its place.');
  }

  return { ok: true, sha256: verified.sha256, sizeBytes: verified.sizeBytes, path: finalPath };
}

export type Job = { source: string; target: string; size: number; name?: string };

export type PipelineDeps = Omit<CopyDeps, 'onBlock'> & {
  /** After every block: how many bytes of that file are done */
  onBlock?: (doneBytes: number, job: Job) => void;
  /** A file's copy began or ended: the card is asked for one large file at a time */
  onCopy?: (phase: 'start' | 'end', job: Job) => void;
  /** A file was brought in, or failed; said once for every job, in no particular order */
  onDone?: (job: Job, result: CopyResult & { path?: string }) => void;
};

/** Puts a copied file in its final name once it reads back as the card gave it; no `.part` is left either way. */
async function settle(job: Job, part: string, copied: CopyResult, deps: PipelineDeps): Promise<CopyResult & { path?: string }> {
  if (!copied.ok) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return copied;
  }

  const verified = await verifyCopy(part, copied, { blockSize: deps.blockSize });

  if (!verified.ok) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return verified;
  }

  try {
    // One flush per file, when its verification passes
    const handle = await fs.open(part, 'r');

    await handle.sync();
    await handle.close();
    await fs.rename(part, job.target);

    return { ok: true, sha256: verified.sha256, sizeBytes: verified.sizeBytes, path: job.target };
  } catch (error) {
    await fs.rm(part, { force: true }).catch(() => undefined);

    return failed('write-error', (error as Error)?.message ?? 'The copy could not be put in its place.');
  }
}

/**
 * Brings the files of a card in, in the order listed. Large files are read one at a time;
 * small ones four at a time; and each file's read-back runs while the next file is still
 * being copied (at most two read-backs at once, so the local disk is not asked for everything).
 * Each file is said once it is done.
 */
export async function bringInAll(jobs: Job[], deps: PipelineDeps = {}): Promise<Array<CopyResult & { path?: string }>> {
  const said = new Map<Job, CopyResult & { path?: string }>();
  const readbacks = new Set<Promise<void>>();

  const copy = async (job: Job) => {
    const part = `${job.target}${PART_SUFFIX}`;

    // Stopped meanwhile: the rest is not begun
    if (deps.signal?.aborted) {
      const result = failed('aborted', 'Stopped before the file was begun.');

      said.set(job, result);
      deps.onDone?.(job, result);

      return;
    }

    const noFolder = await makeFolderFor(job.target);

    if (noFolder) {
      const result = failed('write-error', noFolder);

      said.set(job, result);
      deps.onDone?.(job, result);

      return;
    }

    deps.onCopy?.('start', job);
    const copied = await copyAndHash(job.source, part, { ...deps, onBlock: (done) => deps.onBlock?.(done, job) });
    deps.onCopy?.('end', job);

    // The read-back goes on while the next file copies
    const back = settle(job, part, copied, deps)
      .then((result) => {
        said.set(job, result);
        deps.onDone?.(job, result);
      })
      .finally(() => readbacks.delete(back));

    readbacks.add(back);

    while (readbacks.size >= 2) await Promise.race(readbacks);
  };

  let batch: Job[] = [];
  const copyBatch = async () => {
    await Promise.all(batch.map(copy));
    batch = [];
  };

  for (const job of jobs) {
    if (job.size > LARGE_FILE_BYTES) {
      // The card is asked for one stream: nothing small is read meanwhile
      await copyBatch();
      await copy(job);
    } else {
      batch.push(job);
      if (batch.length >= SMALL_FILES_AT_ONCE) await copyBatch();
    }
  }
  await copyBatch();
  await Promise.all(readbacks);

  return jobs.map((job) => said.get(job) ?? failed('read-error', 'The file was not copied.'));
}
