// A stand-in for the main process's queue of clips going to the server, so that the Sync screen
// can be seen and tried in a browser while it is built (04, section 8). main.tsx lets it in only
// when Vite's development server is running and the address asks for it (?preview&sync=…); nothing
// here is in what is built. It stands on Today's stand-in (previewToday.ts), which is installed first.
//
//   http://localhost:5173/?preview&today=caughtup&tab=sync&sync=working
//
//   sync  working (the default: one going up, its percent moving, some queued, one waiting for a
//         place, one that needs a look, some on the server) | waiting (the server is busy) |
//         failed (two need a look) | paused | offline | copying (one at a time, slower) |
//         copying-hdd (nothing until the copy ends) | done (every clip on the server) | empty
import type { SyncCounting, SyncQueueView, SyncState, SyncView } from '../sync/types';

const MB = 1024 ** 2;

type Shape = Partial<SyncView> & { state: SyncState };

function clip(at: number, { state, ...over }: Shape): SyncView {
  const totalBytes = (1_300 + at * 870) * MB;
  const done: Record<SyncState, number> = { queued: 0, uploading: 0.38, stored: 1, failed: 1, waiting: 0, skipped: 0 };

  return {
    mediaId: `MED-${at}`, name: `AMINA_OTIENO_34_STABLE_KISUMU__C000${at}.mp4`, clipTag: `C000${at}.MP4`, kept: false, state,
    offset: Math.round(totalBytes * done[state]), totalBytes, percent: Math.round(done[state] * 100),
    error: state === 'failed' ? 'hash_mismatch' : null, position: state === 'waiting' ? 3 : null, ...over,
  };
}

function clipsFor(state: string): SyncView[] {
  const stored = [clip(1, { state: 'stored' }), clip(2, { state: 'stored' }), clip(3, { state: 'stored' })];

  switch (state) {
    case 'empty': return [];
    case 'done': return [...stored, clip(4, { state: 'stored' }), clip(5, { state: 'stored' }), clip(6, { state: 'stored' })];
    case 'waiting': return [...stored, clip(4, { state: 'waiting', position: 2 }), clip(5, { state: 'waiting', position: 5 }), clip(6, { state: 'queued' }), clip(7, { state: 'queued' })];
    case 'failed': return [...stored, clip(4, { state: 'failed', error: 'hash_mismatch' }), clip(5, { state: 'failed', error: 'copy_missing', offset: 0, percent: 0 }), clip(6, { state: 'skipped', error: 'clip_discarded', offset: 0, percent: 0 }), clip(7, { state: 'uploading' })];
    case 'paused': return [...stored, clip(4, { state: 'queued', offset: 900 * MB, percent: 62 }), clip(5, { state: 'queued' }), clip(6, { state: 'queued' })];
    case 'offline': return [clip(4, { state: 'waiting', position: null }), clip(5, { state: 'waiting', position: null }), ...stored];
    case 'copying':
    case 'copying-hdd': return [...stored, clip(4, { state: state === 'copying' ? 'uploading' : 'queued' }), clip(5, { state: 'queued' }), clip(6, { state: 'queued' })];
    default: return [...stored, clip(4, { state: 'uploading' }), clip(5, { state: 'queued' }), clip(6, { state: 'queued' }), clip(7, { state: 'waiting' }), clip(8, { state: 'failed' }), clip(9, { state: 'queued', kept: true, name: 'FILE0001.MP4', clipTag: 'FILE0001.MP4' })];
  }
}

function countingOf(clips: SyncView[]): SyncCounting {
  const counting: SyncCounting = { queued: 0, uploading: 0, stored: 0, failed: 0, waiting: 0, skipped: 0 };

  for (const clip of clips) counting[clip.state] += 1;

  return counting;
}

export function installSyncPreview(params: URLSearchParams) {
  const state = params.get('sync') ?? 'working';
  let clips = clipsFor(state);
  let paused = state === 'paused';

  const before = window.gate1!;
  const listeners = new Set<(view: SyncQueueView) => void>();
  const view = (): SyncQueueView => ({
    paused, counting: countingOf(clips), clips: clips.map((here) => ({ ...here })), online: state !== 'offline',
    copy: { underWay: state.startsWith('copying'), hardDisk: state === 'copying-hdd' },
  });
  const tell = () => { const now = view(); for (const call of listeners) call(now); };
  const settle = (next: SyncView[]) => { clips = next; tell(); return view(); };

  if (state === 'working' || state === 'failed') {
    // The clip going up moves as the link would have it, about 18 MB a second; when its last piece
    // is there it is on the server, and the next queued clip starts
    window.setInterval(() => {
      if (paused) return;

      const going = clips.find((here) => here.state === 'uploading');
      const next = clips.find((here) => here.state === 'queued');

      if (going) {
        const offset = going.offset + 7 * MB;

        settle(clips.map((here) => (here !== going ? here : offset >= here.totalBytes ? { ...here, state: 'stored', offset: here.totalBytes, percent: 100 } : { ...here, offset, percent: Math.floor((offset / here.totalBytes) * 100) })));
      } else if (next) {
        settle(clips.map((here) => (here === next ? { ...here, state: 'uploading', offset: 0, percent: 0 } : here)));
      }
    }, 400);
  }

  window.gate1 = {
    ...before,
    sync: {
      status: async () => view(),
      retry: async ({ mediaId }: { mediaId: string }) => {
        const found = clips.find((here) => here.mediaId === mediaId);

        if (!found) return false;

        settle(clips.map((here) => (here === found ? { ...here, state: 'queued', offset: 0, percent: 0, error: null, position: null } : here)));

        return true;
      },
      pause: async () => { paused = true; tell(); return view(); },
      resume: async () => { paused = false; tell(); return view(); },
      onProgress: (call: (view: SyncQueueView) => void) => { listeners.add(call); return () => { listeners.delete(call); }; },
    },
  } as NonNullable<Window['gate1']>;
}
