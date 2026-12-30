import React, { useEffect, useState } from 'react';
import { Loader2, VideoOff } from 'lucide-react';
import { playbackService } from '../../services/playback';
import { mediaService } from '../../services/api';
import player from '../../messages/player';
import { words } from '../../messages';
import { cx } from '../../ui';

const say = words(player);

const Notice = ({ icon: Icon, spin = false, children }) => (
  <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-control border border-line bg-canvas px-6 text-center">
    <Icon className={cx('h-6 w-6 text-ink-muted', spin && 'motion-safe:animate-spin')} aria-hidden="true" />
    <p className="text-body text-ink">{children}</p>
  </div>
);

const Said = ({ source }) => (
  <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-control border border-line bg-canvas px-6 text-center" role="status">
    <VideoOff className="h-6 w-6 text-ink-muted" aria-hidden="true" />
    <p className="text-body text-ink">{source.label}</p>
    {source.note && <p className="text-caption text-ink-secondary">{source.note}</p>}
  </div>
);

/**
 * Watching a clip on the kit (03, section 7): the server says where a clip may be watched from and
 * whether it may at all. The player asks, says so while it waits and when the server refuses, plays
 * the preview it is given, and records who watched, once, at the first play. Without a clip to ask
 * about it says so at once and asks for nothing. A player closed while the server is still answering
 * changes nothing afterwards. `onSource` is told what the server said, so that a page may offer the
 * link it was given.
 *
 * @param {{ mediaId?: string | null; reason?: string; className?: string; onSource?: (source: object | null) => void }} props
 */
export function ClipPlayer({ mediaId, reason = 'review', className, onSource }) {
  const [source, setSource] = useState(null);
  const [logged, setLogged] = useState(false);

  useEffect(() => {
    let gone = false;

    setSource(null);
    setLogged(false);

    if (!mediaId) return undefined;

    playbackService.source(mediaId).then((said) => {
      if (gone) return;
      setSource(said);
      onSource?.(said);
    });

    return () => { gone = true; };
  }, [mediaId]);

  if (!mediaId) {
    return (
      <div className={cx('w-full', className)}>
        <Notice icon={VideoOff}>{say('noClip')}</Notice>
      </div>
    );
  }

  return (
    <div className={cx('w-full', className)}>
      {!source && <Notice icon={Loader2} spin>{say('asking')}</Notice>}
      {source && !source.available && <Said source={source} />}
      {source?.available && (
        <video
          className="aspect-video w-full rounded-control bg-black"
          controls
          autoPlay
          src={source.url}
          onPlay={() => {
            if (logged) return;

            setLogged(true);
            mediaService.logPlayback(mediaId, { source: source.type, reason }).catch(() => undefined);
          }}
        >
          Your browser does not support video playback.
        </video>
      )}
    </div>
  );
}
