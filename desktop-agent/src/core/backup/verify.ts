// The read-back of a backup disk (04, section 16): every file the server believes is on the disk
// is hashed again, off the main process, so the window stays responsive; the main process only
// listens, and can stop it.
import { Worker } from 'worker_threads';
import { hashFile } from '../ingest/engine';

export type ReadResult = { ok: true; sha256: string; sizeBytes: number } | { ok: false; reason: 'missing' | 'unreadable'; message: string };

export type Verifier = (files: string[], onDone: (index: number, result: ReadResult) => void, signal: AbortSignal) => Promise<void>;

/** The same thread as the caller: for tests, and wherever a thread cannot be had */
export const inProcessVerifier: Verifier = async (files, onDone, signal) => {
  for (const [index, file] of files.entries()) {
    if (signal.aborted) return;

    onDone(index, await readOne(file));
  }
};

export async function readOne(file: string): Promise<ReadResult> {
  try {
    return await hashFile(file);
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';

    return { ok: false, reason: code === 'ENOENT' ? 'missing' : 'unreadable', message: (error as Error)?.message ?? 'The file could not be read.' };
  }
}

type FromThread = { type: 'done'; index: number; result: ReadResult } | { type: 'finished' } | { type: 'aborted' };

/** The read-back in its own thread, from the compiled entry beside this file. */
export function workerVerifier(workerFile: string): Verifier {
  return (files, onDone, signal) => {
    if (signal.aborted || files.length === 0) return Promise.resolve();

    return new Promise<void>((resolve, reject) => {
      const thread = new Worker(workerFile, { workerData: { files } });
      const stop = () => thread.postMessage({ type: 'abort' });

      signal.addEventListener('abort', stop, { once: true });

      thread.on('message', (message: FromThread) => {
        if (message.type === 'done') onDone(message.index, message.result);
        else if (message.type === 'finished' || message.type === 'aborted') resolve();
      });
      thread.on('error', reject);
      thread.on('exit', (code) => {
        signal.removeEventListener('abort', stop);

        if (code !== 0) reject(new Error(`The read-back thread stopped with code ${code}.`));
      });
    });
  };
}
