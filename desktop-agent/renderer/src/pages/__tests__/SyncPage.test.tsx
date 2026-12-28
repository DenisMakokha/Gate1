// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncPage } from '../SyncPage';
import type { Sync } from '../../sync/useSync';
import { formatBytes, formatRate } from '../../today/format';
import type { SyncQueueView, SyncView } from '../../sync/types';

afterEach(cleanup);

const MB = 1024 ** 2;

function clip(at: number, state: SyncView['state'], over: Partial<SyncView> = {}): SyncView {
  const percent = { queued: 0, uploading: 38, stored: 100, failed: 100, waiting: 0, skipped: 0 }[state];
  const totalBytes = (1300 + at * 870) * MB;

  return {
    mediaId: `MED-${at}`, name: `AMINA_OTIENO_34_STABLE_KISUMU__C000${at}.mp4`, clipTag: `C000${at}.MP4`, kept: false, state, offset: Math.round(totalBytes * percent / 100), totalBytes, percent,
    error: state === 'failed' ? 'hash_mismatch' : null, position: state === 'waiting' ? 3 : null, ...over,
  };
}

function view(clips: SyncView[], over: Partial<SyncQueueView> = {}): SyncQueueView {
  const counting = { queued: 0, uploading: 0, stored: 0, failed: 0, waiting: 0, skipped: 0 };

  for (const here of clips) counting[here.state] += 1;

  return { paused: false, counting, clips, online: true, copy: { underWay: false, hardDisk: false }, ...over };
}

/** The queue as the hook holds it, with the person's words as spies */
function sync(standing: SyncQueueView | null, over: Partial<Sync> = {}): Sync {
  return { view: standing, bytesPerSecond: null, retry: vi.fn(async () => undefined), pause: vi.fn(async () => undefined), resume: vi.fn(async () => undefined), ...over };
}

const rows = () => within(screen.getByRole('list', { name: 'The clips' })).getAllByRole('listitem');

describe('Sync', () => {
  it('while the queue is read: the shapes of what comes', () => {
    render(<SyncPage sync={sync(null)} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sync');
    expect(document.querySelectorAll('[data-skeleton], .animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('how many are on the server out of how many, what goes up, what waits, and what needs a look', () => {
    render(<SyncPage sync={sync(view([clip(1, 'stored'), clip(2, 'stored'), clip(3, 'uploading'), clip(4, 'queued'), clip(5, 'waiting'), clip(6, 'failed')]))} />);

    expect(screen.getByText('2 of 6 clips')).toBeInTheDocument();
    expect(screen.getByText('Going up')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText('Needs a look')).toBeInTheDocument();
    expect(screen.getByText('3 clips are still to go.')).toBeInTheDocument();
  });

  it('each clip says where it stands: the percent of one going up, the place of one waiting, the why of one that failed', () => {
    render(<SyncPage sync={sync(view([clip(1, 'stored'), clip(2, 'uploading'), clip(3, 'waiting', { position: 7 }), clip(4, 'failed')]))} />);

    const shown = rows();

    // What needs a look is first, then what goes, then what waits; what is on the server is behind its own switch
    expect(shown.map((row) => row.getAttribute('aria-label'))).toEqual(['AMINA_OTIENO_34_STABLE_KISUMU__C0004.mp4', 'AMINA_OTIENO_34_STABLE_KISUMU__C0002.mp4', 'AMINA_OTIENO_34_STABLE_KISUMU__C0003.mp4']);
    expect(within(shown[0]).getByText('Failed')).toBeInTheDocument();
    expect(within(shown[0]).getByText(/not the one that was copied here/)).toBeInTheDocument();
    expect(within(shown[1]).getByText('Uploading · 38%')).toBeInTheDocument();
    expect(within(shown[1]).getByRole('progressbar', { name: 'Uploading' })).toHaveAttribute('aria-valuenow', String(Math.round(3040 * MB * 0.38)));
    expect(within(shown[2]).getByText('Waiting · place 7')).toBeInTheDocument();
    expect(within(shown[2]).getByText(`C0003.MP4 · ${formatBytes(3910 * MB)}`)).toBeInTheDocument();
  });

  it('a clip kept without a name is said so, with the camera’s name for its file under it, not as a name', () => {
    render(<SyncPage sync={sync(view([clip(1, 'queued', { kept: true, name: 'FILE0001.MP4', clipTag: 'FILE0001.MP4' }), clip(2, 'uploading')]))} />);

    const shown = rows();

    expect(shown.map((row) => row.getAttribute('aria-label'))).toEqual(['AMINA_OTIENO_34_STABLE_KISUMU__C0002.mp4', 'Kept without a name']);
    expect(within(shown[1]).getByText('Kept without a name')).toBeInTheDocument();
    expect(within(shown[1]).getByText(`FILE0001.MP4 · ${formatBytes((1300 + 870) * MB)}`)).toBeInTheDocument();
    expect(within(shown[1]).getByText('Queued')).toBeInTheDocument();
  });

  it('Retry sends the clip again from zero, by its id; a copy that is gone offers nothing', async () => {
    const queue = sync(view([clip(1, 'failed', { error: 'hash_mismatch' }), clip(2, 'failed', { error: 'copy_missing' })]));

    render(<SyncPage sync={queue} />);

    const retry = screen.getByRole('button', { name: 'Retry' });

    fireEvent.click(retry);
    await Promise.resolve();

    expect(queue.retry).toHaveBeenCalledWith('MED-1');
    expect(within(rows()[1]).getByText('The copy is no longer on this computer.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('a clip that is not going says why, without a Retry', () => {
    render(<SyncPage sync={sync(view([clip(1, 'skipped', { error: 'clip_discarded', percent: 0 })]))} />);

    expect(within(rows()[0]).getByText('Not going')).toBeInTheDocument();
    expect(within(rows()[0]).getByText('Set aside: nothing goes for it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('the speed is said while a clip goes up', () => {
    render(<SyncPage sync={sync(view([clip(1, 'uploading')]), { bytesPerSecond: 18 * MB })} />);

    expect(screen.getByText(`1 clip is still to go. About ${formatRate(18 * MB)} a second.`)).toBeInTheDocument();
  });

  it('Pause stops the queue, and Go on lets it go on: the person’s word goes to the queue', async () => {
    const queue = sync(view([clip(1, 'uploading'), clip(2, 'queued')]));

    const { rerender } = render(<SyncPage sync={queue} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await Promise.resolve();
    expect(queue.pause).toHaveBeenCalledOnce();

    rerender(<SyncPage sync={{ ...queue, view: view([clip(1, 'queued'), clip(2, 'queued')], { paused: true }) }} />);

    expect(screen.getByText('Sync is paused. When you say Go on, the clips continue from where they were.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();

    // One way to let it go on, in the header
    expect(screen.getAllByRole('button', { name: 'Go on' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Go on' }));
    await Promise.resolve();
    expect(queue.resume).toHaveBeenCalledOnce();
  });

  it('while the server is away the clips say they wait (the way around already says the server cannot be reached)', () => {
    render(<SyncPage sync={sync(view([clip(1, 'waiting', { position: null })], { online: false }))} />);

    expect(within(rows()[0]).getByText('Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('while a card is copied: one at a time and slower, or nothing on a hard disk', () => {
    const { rerender } = render(<SyncPage sync={sync(view([clip(1, 'uploading')], { copy: { underWay: true, hardDisk: false } }))} />);

    expect(screen.getByText('A card is being copied: one clip goes up at a time, slower, so that the copy has the disk.')).toBeInTheDocument();

    rerender(<SyncPage sync={sync(view([clip(1, 'queued')], { copy: { underWay: true, hardDisk: true } }))} />);

    expect(screen.getByText('A card is being copied on a hard disk: clips wait until the copy has ended.')).toBeInTheDocument();
  });

  it('what is on the server is behind a switch, and shown when asked', () => {
    const { rerender } = render(<SyncPage sync={sync(view([clip(1, 'stored'), clip(2, 'stored'), clip(3, 'failed')]))} />);

    expect(screen.getByText('Show the 2 clips on the server')).toBeInTheDocument();
    expect(rows()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Show the 2 clips on the server' }));
    rerender(<SyncPage sync={sync(view([clip(1, 'stored'), clip(2, 'stored'), clip(3, 'failed')]))} />);

    expect(screen.getByRole('button', { name: 'Hide the clips on the server' })).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    expect(within(rows()[2]).getByText('On the server')).toBeInTheDocument();
  });

  it('with nothing to go up the screen says so, and that clips go up once named', () => {
    render(<SyncPage sync={sync(view([]))} />);

    expect(screen.getByText('No clip is waiting.')).toBeInTheDocument();
    expect(screen.getByText('Clips go up as soon as they are named.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });

  it('with everything on the server the bar is done, and there is nothing to do', () => {
    render(<SyncPage sync={sync(view([clip(1, 'stored'), clip(2, 'stored')]))} />);

    expect(screen.getByText('2 of 2 clips')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('reports that have not reached the server are still said', () => {
    render(<SyncPage sync={sync(view([]))} diagnostics={{ rates: [], workingRoot: '/Users/mary/Movies/Gate1', held: 12, reportsWaiting: 2, appVersion: '3.0.0' }} />);

    expect(screen.getByText('2 reports are waiting for the server')).toBeInTheDocument();
  });
});
