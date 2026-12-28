// @vitest-environment jsdom
import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSync } from '../useSync';
import type { SyncQueueView, SyncView } from '../types';

const MB = 1024 ** 2;

function clip(at: number, state: SyncView['state'], over: Partial<SyncView> = {}): SyncView {
  return { mediaId: `MED-${at}`, name: `MARY_${at}__C000${at}.mp4`, clipTag: `C000${at}.MP4`, kept: false, state, offset: 0, totalBytes: 100 * MB, percent: 0, error: null, position: null, ...over };
}

function view(clips: SyncView[], over: Partial<SyncQueueView> = {}): SyncQueueView {
  const counting = { queued: 0, uploading: 0, stored: 0, failed: 0, waiting: 0, skipped: 0 };

  for (const here of clips) counting[here.state] += 1;

  return { paused: false, counting, clips, online: true, copy: { underWay: false, hardDisk: false }, ...over };
}

/** The bridge as the preload makes it, with what it is told kept */
function bridge(standing: SyncQueueView | null) {
  let told: ((found: SyncQueueView) => void) | null = null;

  return {
    status: vi.fn(async () => standing),
    retry: vi.fn(async () => true),
    pause: vi.fn(async () => standing),
    resume: vi.fn(async () => standing),
    onProgress: vi.fn((call: (found: SyncQueueView) => void) => { told = call; return () => { told = null; }; }),
    say: (found: SyncQueueView) => act(() => { told?.(found); }),
    get listening() { return told !== null; },
  };
}

describe('the queue of clips going to the server, as the window holds it', () => {
  it('reads where the queue stands when it opens, and again with every change', async () => {
    const api = bridge(view([clip(1, 'queued')]));

    const { result } = renderHook(() => useSync(api));

    expect(result.current.view).toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(result.current.view?.clips.map((here) => here.state)).toEqual(['queued']);

    api.say(view([clip(1, 'uploading', { percent: 40 })]));

    expect(result.current.view?.clips[0]).toMatchObject({ state: 'uploading', percent: 40 });
    expect(api.onProgress).toHaveBeenCalledOnce();
    expect(result.current.bytesPerSecond).toBeNull();
  });

  it('says how fast the bytes go, from one telling to the next, and nothing when none goes', async () => {
    const clock = vi.spyOn(Date, 'now');
    let now = 10_000;

    clock.mockImplementation(() => now);
    const api = bridge(view([clip(1, 'uploading', { offset: 16 * MB })]));
    const { result } = renderHook(() => useSync(api));

    api.say(view([clip(1, 'uploading', { offset: 16 * MB })]));
    now += 1000;
    api.say(view([clip(1, 'uploading', { offset: 34 * MB })]));
    expect(result.current.bytesPerSecond).toBe(18 * MB);

    now += 1000;
    api.say(view([clip(1, 'uploading', { offset: 52 * MB })]));
    expect(result.current.bytesPerSecond).toBe(18 * MB);

    // A telling that comes too soon after the last one says nothing of the speed
    api.say(view([clip(1, 'uploading', { offset: 52 * MB })]));
    expect(result.current.bytesPerSecond).toBe(18 * MB);

    api.say(view([clip(1, 'stored', { offset: 100 * MB, percent: 100 })]));
    expect(result.current.bytesPerSecond).toBeNull();
    clock.mockRestore();
  });

  it('stops listening when the screen goes', () => {
    const api = bridge(view([]));
    const { unmount } = renderHook(() => useSync(api));

    expect(api.listening).toBe(true);
    unmount();
    expect(api.listening).toBe(false);
  });

  it('the person’s words go to the queue by the clip', async () => {
    const api = bridge(view([clip(1, 'failed', { error: 'hash_mismatch' })]));
    const { result } = renderHook(() => useSync(api));

    await act(async () => { await result.current.retry('MED-1'); });
    await act(async () => { await result.current.pause(); });
    await act(async () => { await result.current.resume(); });

    expect(api.retry).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(api.pause).toHaveBeenCalledOnce();
    expect(api.resume).toHaveBeenCalledOnce();
  });

  it('with no bridge (a main process of an earlier build) nothing is asked', () => {
    const { result } = renderHook(() => useSync(undefined));

    expect(result.current.view).toBeNull();
  });
});
