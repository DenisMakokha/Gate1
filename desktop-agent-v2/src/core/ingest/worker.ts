// The entry of the copy thread: runner.ts starts it with the files as its data. It says
// every block, every file begun and every file done, and stops when told.
import { parentPort, workerData } from 'worker_threads';
import { bringInAll, type Job } from './engine';

const port = parentPort;
const jobs: Job[] = workerData.jobs;
const controller = new AbortController();

port?.on('message', (message: { type?: string }) => {
  if (message?.type === 'abort') controller.abort();
});

void (async () => {
  const results = await bringInAll(jobs, {
    signal: controller.signal,
    onBlock: (done, job) => port?.postMessage({ type: 'block', index: jobs.indexOf(job), done }),
    onCopy: (phase, job) => port?.postMessage({ type: 'copy', index: jobs.indexOf(job), phase }),
    onDone: (job, result) => port?.postMessage({ type: 'done', index: jobs.indexOf(job), result }),
  });

  port?.postMessage({ type: 'finished', results });
})();
