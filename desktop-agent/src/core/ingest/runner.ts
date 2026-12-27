// The copy runs off the main process (04, section 5.2, the fifth rule): the window stays
// responsive while the card is read. A thread is given the files and says every block, every
// file begun and every file done; the main process only listens, and can stop it.
import { Worker } from 'worker_threads';
import { bringInAll, type CopyResult, type Job } from './engine';

export type JobResult = CopyResult & { path?: string };
export type RunHooks = {
  onBlock: (doneBytes: number, job: Job) => void;
  onCopy: (phase: 'start' | 'end', job: Job) => void;
  onDone: (job: Job, result: JobResult) => void;
};

/** Brings the files in, saying each as it goes; stopping the signal stops what is in hand and begins nothing more. */
export type CopyRunner = (jobs: Job[], hooks: RunHooks, signal: AbortSignal) => Promise<JobResult[]>;

/** The same thread as the caller: for tests, and wherever a thread cannot be had */
export const inProcessRunner: CopyRunner = (jobs, hooks, signal) => bringInAll(jobs, { ...hooks, signal });

type FromThread =
  | { type: 'block'; index: number; done: number }
  | { type: 'copy'; index: number; phase: 'start' | 'end' }
  | { type: 'done'; index: number; result: JobResult }
  | { type: 'finished'; results: JobResult[] };

/** The copy in its own thread, from the compiled entry beside this file. */
export function workerRunner(workerFile: string): CopyRunner {
  return (jobs, hooks, signal) => {
    // Stopped before the thread is up: the card is not touched at all
    if (signal.aborted) {
      return Promise.resolve(jobs.map(() => ({ ok: false, reason: 'aborted', message: 'Stopped before the file was begun.' })));
    }

    return new Promise<JobResult[]>((resolve, reject) => {
    const thread = new Worker(workerFile, { workerData: { jobs } });
    const results: JobResult[] = new Array(jobs.length);
    let settled = false;

    const stop = () => thread.postMessage({ type: 'abort' });

    signal.addEventListener('abort', stop, { once: true });

    thread.on('message', (message: FromThread) => {
      if (message.type === 'finished') {
        settled = true;
        signal.removeEventListener('abort', stop);
        message.results.forEach((result, index) => { results[index] = result; });
        resolve(results);

        return;
      }

      const job = jobs[message.index];

      if (message.type === 'block') hooks.onBlock(message.done, job);
      else if (message.type === 'copy') hooks.onCopy(message.phase, job);
      else hooks.onDone(job, message.result);
    });

    thread.on('error', (error) => {
      settled = true;
      reject(error);
    });

    thread.on('exit', (code) => {
      signal.removeEventListener('abort', stop);
      if (!settled) reject(new Error(`The copy thread stopped with code ${code}.`));
    });

    });
  };
}
