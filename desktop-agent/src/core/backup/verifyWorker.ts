// The entry of the read-back thread: verify.ts starts it with the files as its data. Each file
// is hashed and said; it stops when told.
import { parentPort, workerData } from 'worker_threads';
import { readOne } from './verify';

const port = parentPort;
const files: string[] = workerData.files;
const controller = new AbortController();

port?.on('message', (message: { type?: string }) => {
  if (message?.type === 'abort') controller.abort();
});

void (async () => {
  for (const [index, file] of files.entries()) {
    if (controller.signal.aborted) {
      port?.postMessage({ type: 'aborted' });
      return;
    }

    port?.postMessage({ type: 'done', index, result: await readOne(file) });
  }

  port?.postMessage({ type: 'finished' });
})();
