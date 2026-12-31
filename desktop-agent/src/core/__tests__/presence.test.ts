import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IngestView } from '../ingest/session';
import { activityOf, sayLeaving } from '../presence';

const SESSION: IngestView = {
  sessionId: 1, cardId: 7, cardLabel: 'CAM-003', volumeId: 'v', mountPoint: '/Volumes/CAM-003', eventName: null,
  state: 'copying', files: 12, bytesTotal: 3000, bytesDone: 1000, filesVerified: 0, filesFailed: 0,
  current: { path: '/Volumes/CAM-003/A.mp4', bytesDone: 1000, bytesTotal: 1500 }, rateBytesPerSecond: 50, unsaid: 0,
};

describe('what the server is told the person is doing', () => {
  it('the card being copied, by what is happening to it', () => {
    expect(activityOf({ session: SESSION, uploading: 0, toName: 3 })).toBe('Copying CAM-003');
    expect(activityOf({ session: { ...SESSION, state: 'paused' }, uploading: 2, toName: 0 })).toBe('Copying CAM-003, paused');
    expect(activityOf({ session: { ...SESSION, state: 'finishing' }, uploading: 0, toName: 0 })).toBe('Finishing CAM-003');
    expect(activityOf({ session: { ...SESSION, state: 'cancelling' }, uploading: 0, toName: 0 })).toBe('Cancelling CAM-003');
  });

  it('then what goes up, then what waits for a name, then the desk', () => {
    // A card that is done copying says nothing
    expect(activityOf({ session: { ...SESSION, state: 'done' }, uploading: 1, toName: 2 })).toBe('Uploading clips');
    expect(activityOf({ session: null, uploading: 0, toName: 1 })).toBe('1 clip to name');
    expect(activityOf({ session: null, uploading: 0, toName: 4 })).toBe('4 clips to name');
    expect(activityOf({ session: null, uploading: 0, toName: 0 })).toBe('At the desk');
  });
});

describe('saying that the person has left', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits for the word to be taken, and no longer than the time given when the server does not answer', async () => {
    let took: ((value: unknown) => void) | null = null;
    const send = vi.fn(() => new Promise((resolve) => { took = resolve; }));
    const left = sayLeaving(send, 1500);
    await vi.advanceTimersByTimeAsync(1499);
    expect(send).toHaveBeenCalledTimes(1);

    took?.(null);
    await left;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends by itself when the server cannot be reached in time', async () => {
    const left = sayLeaving(() => new Promise(() => undefined), 1500);
    const done = vi.fn();
    void left.then(done);
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('ends when the server refuses or fails', async () => {
    await expect(sayLeaving(async () => { throw new Error('refused'); }, 1500)).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
