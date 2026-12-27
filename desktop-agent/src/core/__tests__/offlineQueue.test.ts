import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineQueue, isFinalRejection as finalRejection } from '../offlineQueue';

// Only an answer that means "never" lets the queue give up on an item.

describe('OfflineQueue', () => {
  const dirs: string[] = [];

  async function newQueue(options: { isFinalRejection?: (error: unknown) => boolean } = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-queue-'));
    dirs.push(dir);

    const queue = new OfflineQueue({ dir, ...options });
    await queue.init();
    queue.enqueue({ endpoint: '/media/batch-sync', method: 'POST', payload: { files: [] } });

    return queue;
  }

  const later = () => Date.now() + 60 * 60_000;

  afterEach(async () => {
    // The queue saves itself a moment after a change; let that finish before tidying up
    await new Promise((resolve) => setTimeout(resolve, 20));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)));
  });

  it('drops an item the server will never accept, and says which', async () => {
    const queue = await newQueue({ isFinalRejection: finalRejection });
    const error = { response: { status: 422 } };
    const onDropped = vi.fn();

    const result = await queue.drain({
      isOnline: () => true,
      send: async () => {
        throw error;
      },
      nowMs: later,
      onDropped,
    });

    expect(result).toEqual({ processed: 0, remaining: 0, dropped: 1 });
    expect(queue.size()).toBe(0);
    expect(onDropped).toHaveBeenCalledWith(expect.objectContaining({ endpoint: '/media/batch-sync' }), error);
  });

  it('keeps an item that failed for any other reason, and sends it later', async () => {
    const queue = await newQueue({ isFinalRejection: finalRejection });
    const send = vi.fn(async () => {
      throw { response: { status: 503 } };
    });

    const failed = await queue.drain({ isOnline: () => true, send, nowMs: later });
    expect(failed).toEqual({ processed: 0, remaining: 1, dropped: 0 });

    send.mockImplementation(async () => undefined);
    const recovered = await queue.drain({ isOnline: () => true, send, nowMs: () => later() + 60_000 });

    expect(recovered).toEqual({ processed: 1, remaining: 0, dropped: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps an item while the person is signed out or the server is busy', async () => {
    for (const status of [401, 403, 429]) {
      const queue = await newQueue({ isFinalRejection: finalRejection });

      const result = await queue.drain({
        isOnline: () => true,
        send: async () => {
          throw { response: { status } };
        },
        nowMs: later,
      });

      expect(result.dropped, `status ${status}`).toBe(0);
      expect(queue.size(), `status ${status}`).toBe(1);
    }
  });

  it('never gives up on an item unless told how to tell a final answer', async () => {
    const queue = await newQueue();

    const result = await queue.drain({
      isOnline: () => true,
      send: async () => {
        throw { response: { status: 422 } };
      },
      nowMs: later,
    });

    expect(result).toEqual({ processed: 0, remaining: 1, dropped: 0 });
  });

  it('does not try or count anything while offline', async () => {
    const queue = await newQueue({ isFinalRejection: finalRejection });
    const send = vi.fn();

    const result = await queue.drain({ isOnline: () => false, send, nowMs: later });

    expect(result).toEqual({ processed: 0, remaining: 1, dropped: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});
