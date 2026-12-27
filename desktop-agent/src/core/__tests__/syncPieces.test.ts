import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chunkCount, chunkLength, fileBytes, readChunk } from '../sync/chunker';
import { TokenBucket } from '../sync/throttle';

const folders: string[] = [];

async function file(bytes: number): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-sync-'));

  folders.push(folder);

  const clip = path.join(folder, 'clip.mp4');

  await fs.writeFile(clip, Buffer.from(Array.from({ length: bytes }, (_, at) => (at * 7) % 251)));

  return clip;
}

afterEach(async () => {
  vi.useRealTimers();

  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

describe('a copy read in pieces', () => {
  it('is counted in pieces of the chunk, the last one shorter; an empty file is one piece', () => {
    expect(chunkCount(100, 40)).toBe(3);
    expect(chunkCount(80, 40)).toBe(2);
    expect(chunkCount(0, 40)).toBe(1);
    expect(chunkLength(100, 0, 40)).toBe(40);
    expect(chunkLength(100, 80, 40)).toBe(20);
  });

  it('gives exactly the bytes asked for, from where they were asked', async () => {
    const clip = await file(1000);
    const middle = await readChunk(clip, 400, 300);

    expect(middle).toHaveLength(300);
    expect([...middle]).toEqual(Array.from({ length: 300 }, (_, at) => ((400 + at) * 7) % 251));
    expect(await fileBytes(clip)).toBe(1000);
  });

  it('a file shorter than it was said to be gives what there is, and no more', async () => {
    const clip = await file(250);

    expect(await readChunk(clip, 200, 300)).toHaveLength(50);
    expect(await readChunk(clip, 250, 300)).toHaveLength(0);
  });

  it('says when there is no file, or a folder where the file should be', async () => {
    const clip = await file(10);

    await expect(readChunk(clip + '.gone', 0, 10)).rejects.toThrow();
    await expect(fileBytes(path.dirname(clip))).rejects.toThrow('There is no file at');
  });
});

describe('the share of the link one computer takes', () => {
  const mb = (n: number) => n * 1048576;

  it('with no limit, everything goes at once', async () => {
    const bucket = new TokenBucket(0);

    expect(bucket.waitingCount).toBe(0);
    await bucket.take(mb(500));
    await bucket.take(mb(500));
    expect(bucket.waitingCount).toBe(0);
  });

  it('lets the burst go at once, then one second\'s worth each second', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const bucket = new TokenBucket(mb(60), mb(32));
    const went: Array<number | string> = [];

    // Room for two chunks of 16 MB: both go now
    await bucket.take(mb(16)).then(() => went.push(Date.now()));
    await bucket.take(mb(16)).then(() => went.push(Date.now()));
    expect(went).toEqual([0, 0]);

    // The third waits for the allowance to fill
    const third = bucket.take(mb(16)).then(() => went.push(Date.now()));

    expect(bucket.waitingCount).toBe(1);
    await vi.advanceTimersByTimeAsync(266);
    expect(went).toEqual([0, 0]);
    await vi.advanceTimersByTimeAsync(2);
    await third;
    expect(went).toEqual([0, 0, 267]);
  });

  it('earlier askers go first, however small a later one is', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const bucket = new TokenBucket(mb(10), mb(10));
    const order: string[] = [];

    await bucket.take(mb(10));
    const big = bucket.take(mb(10)).then(() => order.push('big'));
    const small = bucket.take(mb(1)).then(() => order.push('small'));

    expect(bucket.waitingCount).toBe(2);
    // A second's worth of allowance arrives for the big one; the small one takes its tenth of a second after
    await vi.advanceTimersByTimeAsync(1100);
    await Promise.all([big, small]);
    expect(order).toEqual(['big', 'small']);
  });

  it('a smaller allowance during a copy counts from then; a held bucket lets nothing go until it is let go', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const bucket = new TokenBucket(mb(60), mb(32));
    let went = false;

    await bucket.take(mb(16));
    bucket.setRate(mb(20));

    const next = bucket.take(mb(16)).then(() => { went = true; });

    // 16 MB were in hand out of the burst, so 16 more of a 20 MB/s allowance is a moment
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(went).toBe(true);

    bucket.setHeld(true);
    const held = bucket.take(mb(1)).then(() => { went = false; });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(bucket.waitingCount).toBe(1);
    expect(went).toBe(true);

    bucket.setHeld(false);
    await held;
    expect(went).toBe(false);
    expect(bucket.waitingCount).toBe(0);
  });
});
