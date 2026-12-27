import React, { useCallback, useEffect, useState } from 'react';
import { TaggingPage } from './TaggingPage';
import { useTagging } from './useTagging';

/**
 * The small form beside the system's player (04, section 7.3; section 10, FloatingTagWindow): the
 * tagging screen without its player, in a window of its own that stays on top. It opens on the
 * clip the window was on and opens each clip that comes on screen in the player; a clip the
 * window's own player can play is handed back to the window, and at the end the form closes by
 * itself. What is typed is written as the clip's draft before the form goes, whoever closes it.
 */
export function FloatingTagWindow({ clipId }: { clipId: string | null }) {
  const api = window.gate1;
  const [platform, setPlatform] = useState('');
  const done = useCallback((mediaId: string | null) => { void api?.floating?.done?.({ mediaId }); }, [api]);
  const tagging = useTagging(api, true, { onDone: done });
  const { openAt } = tagging;

  useEffect(() => {
    void openAt(clipId);
  }, [openAt, clipId]);

  // The window asked for the form while it was open, on another clip: the form goes there
  useEffect(() => api?.floating?.onShow?.(({ mediaId }) => { void openAt(mediaId); }), [api, openAt]);

  // The shortcuts are printed with this computer's own key
  useEffect(() => {
    void api?.core?.getStatus?.().then((found) => setPlatform(String(found?.platform ?? ''))).catch(() => undefined);
  }, [api]);

  const close = () => {
    void (async () => {
      await tagging.flush();
      await api?.floating?.done?.({ mediaId: tagging.current?.mediaId ?? null });
    })();
  };

  return (
    <div className="flex h-screen flex-col bg-canvas">
      <TaggingPage tagging={tagging} platform={platform} onLeave={close} floating />
    </div>
  );
}
