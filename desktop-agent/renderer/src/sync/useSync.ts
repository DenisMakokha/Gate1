import { useCallback, useEffect, useRef, useState } from 'react';
import type { SyncQueueView } from './types';

type Api = NonNullable<Window['gate1']>['sync'];

/** How much a second of samples counts in the speed shown: the last few seconds, no single piece */
const SMOOTHING = 0.3;

/**
 * The queue of clips going to the server as it stands, told again with every change (the event
 * `sync:progress`), and how fast the bytes are going just now, from one telling to the next.
 */
export function useSync(api: Api | undefined) {
  const [view, setView] = useState<SyncQueueView | null>(null);
  const [bytesPerSecond, setBytesPerSecond] = useState<number | null>(null);
  const speed = useRef<{ value: number | null; last: { at: number; offset: number } | null }>({ value: null, last: null });

  useEffect(() => {
    if (!api) return undefined;

    let live = true;

    // What stands now, before the first change
    api.status().then((found: SyncQueueView | null) => { if (live && found) setView(found); }).catch(() => undefined);

    const measure = (found: SyncQueueView): SyncQueueView => {
      const going = found.clips.filter((clip) => clip.state === 'uploading').reduce((sum, clip) => sum + clip.offset, 0);
      const now = Date.now();
      const { last } = speed.current;

      if (last && found.counting.uploading > 0 && last.offset <= going) {
        const seconds = (now - last.at) / 1000;

        if (seconds > 0.2) {
          const seen = (going - last.offset) / seconds;

          speed.current.value = speed.current.value === null ? seen : speed.current.value * (1 - SMOOTHING) + seen * SMOOTHING;
        }
      } else if (found.counting.uploading === 0) {
        speed.current.value = null;
      }

      speed.current.last = { at: now, offset: going };
      if (live) setBytesPerSecond(speed.current.value);

      return found;
    };

    const off = api.onProgress((found: SyncQueueView) => { if (live) setView(measure(found)); });

    return () => { live = false; off(); };
  }, [api]);

  const retry = useCallback(async (mediaId: string) => { await api?.retry({ mediaId }); }, [api]);
  const pause = useCallback(async () => { await api?.pause(); }, [api]);
  const resume = useCallback(async () => { await api?.resume(); }, [api]);

  return { view, bytesPerSecond, retry, pause, resume };
}

export type Sync = ReturnType<typeof useSync>;
