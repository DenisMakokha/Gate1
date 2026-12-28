import { describe, expect, it } from 'vitest';
import { badgeOf, canRetry, forTheScreen, stateText, whyText } from '../parts';
import type { SyncView } from '../types';

const MB = 1024 ** 2;

function clip(at: number, state: SyncView['state'], over: Partial<SyncView> = {}): SyncView {
  return { mediaId: `MED-${at}`, name: `MARY_${at}__C000${at}.mp4`, clipTag: `C000${at}.MP4`, kept: false, state, offset: 0, totalBytes: 100 * MB, percent: 0, error: null, position: null, ...over };
}

describe('the queue as a person reads it', () => {
  it('shows what needs them first, then what goes now, what waits, what is not going, and what is on the server last', () => {
    const clips = [clip(1, 'stored'), clip(2, 'queued'), clip(3, 'uploading'), clip(4, 'failed'), clip(5, 'waiting'), clip(6, 'skipped'), clip(7, 'queued')];

    expect(forTheScreen(clips).map((here) => here.mediaId)).toEqual(['MED-4', 'MED-3', 'MED-5', 'MED-2', 'MED-7', 'MED-6', 'MED-1']);
  });

  it('says where each clip stands: its place in the queue, its percent, or that it is on the server', () => {
    expect(stateText(clip(1, 'queued'))).toBe('Queued');
    expect(stateText(clip(1, 'queued', { position: 4 }))).toBe('Queued · place 4');
    expect(stateText(clip(1, 'waiting', { position: 2 }))).toBe('Waiting · place 2');
    expect(stateText(clip(1, 'uploading', { percent: 42 }))).toBe('Uploading · 42%');
    expect(stateText(clip(1, 'stored', { percent: 100 }))).toBe('On the server');
    expect(stateText(clip(1, 'failed'))).toBe('Failed');
    expect(stateText(clip(1, 'skipped'))).toBe('Not going');
  });

  it('says why a clip failed or is not going in the server’s word, and nothing for a clip that goes or went', () => {
    expect(whyText(clip(1, 'failed', { error: 'hash_mismatch' }))).toBe('The server got a file that is not the one that was copied here. Retry sends it again from the start.');
    expect(whyText(clip(1, 'skipped', { error: 'clip_discarded' }))).toBe('Set aside: nothing goes for it.');
    expect(whyText(clip(1, 'failed', { error: 'something_new' }))).toBe('The server said: something_new');
    expect(whyText(clip(1, 'failed', { error: null }))).toBeNull();
    expect(whyText(clip(1, 'uploading'))).toBeNull();
    expect(whyText(clip(1, 'stored'))).toBeNull();
  });

  it('offers Retry for what failed, except a copy that is no longer on this computer', () => {
    expect(canRetry(clip(1, 'failed', { error: 'hash_mismatch' }))).toBe(true);
    expect(canRetry(clip(1, 'failed', { error: 'copy_missing' }))).toBe(false);
    expect(canRetry(clip(1, 'skipped'))).toBe(false);
    expect(canRetry(clip(1, 'queued'))).toBe(false);
  });

  it('gives each state its look: going up in the primary colour, on the server in green, failed in red, not going with a dash', () => {
    expect(badgeOf(clip(1, 'uploading'))).toEqual({ tone: 'primary', icon: 'cloud' });
    expect(badgeOf(clip(1, 'stored'))).toEqual({ tone: 'success', icon: 'check' });
    expect(badgeOf(clip(1, 'failed'))).toEqual({ tone: 'danger', icon: 'alert' });
    expect(badgeOf(clip(1, 'skipped'))).toEqual({ tone: 'neutral', icon: 'dash' });
    expect(badgeOf(clip(1, 'queued'))).toEqual({ tone: 'neutral', icon: null });
  });
});
