import { useCallback, useEffect, useState } from 'react';
import type { BackupView, BindAnswer } from './types';

type Api = NonNullable<Window['gate1']>['backup'];

/**
 * The backup disk at this desk as it stands, told again with every change (the event
 * `backup:changed`), and the person's word on it: the code that marks a disk, start and stop.
 */
export function useBackup(api: Api | undefined) {
  // Undefined until the main process has answered: nothing is shown for a disk before that
  const [view, setView] = useState<BackupView | null | undefined>(undefined);

  useEffect(() => {
    if (!api) return undefined;

    let live = true;

    api.status().then((found: BackupView | null) => { if (live) setView(found); }).catch(() => undefined);

    const off = api.onChanged((found: BackupView) => { if (live) setView(found); });

    return () => { live = false; off(); };
  }, [api]);

  const bind = useCallback(async (code: string): Promise<BindAnswer | null> => {
    try {
      return await api?.bind({ code }) ?? null;
    } catch {
      return { ok: false, error: 'offline', message: '' };
    }
  }, [api]);
  const start = useCallback(async () => api?.start() ?? false, [api]);
  const stop = useCallback(async () => api?.stop() ?? false, [api]);

  return { view: view ?? null, bind, start, stop };
}

export type Backup = ReturnType<typeof useBackup>;
