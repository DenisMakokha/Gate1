// The entry of the hashing thread: observation.ts starts it with the file as its data. A file a
// person put in the working folder is hashed in full before it is taken in, and the work is
// done off the main thread, as a copy's is (core/ingest/worker.ts).
import { parentPort, workerData } from 'worker_threads';
import { hashFile } from '../ingest/engine';

const port = parentPort;

void (async () => {
  try {
    port?.postMessage({ type: 'done', result: await hashFile(String(workerData.file)) });
  } catch (error) {
    port?.postMessage({ type: 'failed', error: (error as Error)?.message ?? String(error) });
  }
})();
