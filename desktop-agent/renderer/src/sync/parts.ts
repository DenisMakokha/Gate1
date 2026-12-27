import { t } from '../messages';
import type { SyncState, SyncView } from './types';

// The queue as a person reads it (04, section 8): what needs them first, then what goes now, then
// what waits, then what is not going; what is on the server last. The server's words for why a
// clip did not go are said in plain words.

const ORDER: Record<SyncState, number> = { failed: 0, uploading: 1, waiting: 2, queued: 3, skipped: 4, stored: 5 };

/** The clips in the order the screen shows them; among one kind, the oldest renamed first (as the queue lists them) */
export function forTheScreen(clips: SyncView[]): SyncView[] {
  return clips
    .map((clip, at) => ({ clip, at }))
    .sort((a, b) => ORDER[a.clip.state] - ORDER[b.clip.state] || a.at - b.at)
    .map(({ clip }) => clip);
}

/** The badge of a clip: queued with its place, uploading with its percent, synced, failed, or a dash */
export function stateText(clip: SyncView): string {
  switch (clip.state) {
    case 'uploading': return t('sync.state.uploadingPercent', { percent: clip.percent });
    case 'queued': return clip.position !== null ? t('sync.state.queuedPlace', { n: clip.position }) : t('sync.state.queued');
    case 'waiting': return clip.position !== null ? t('sync.state.waitingPlace', { n: clip.position }) : t('sync.state.waiting');
    case 'stored': return t('sync.state.stored');
    case 'failed': return t('sync.state.failed');
    default: return t('sync.state.skipped');
  }
}

/** Why a clip failed or is not going, in the server's own word; nothing for a clip that goes or went */
export function whyText(clip: SyncView): string | null {
  if (clip.state !== 'failed' && clip.state !== 'skipped') return null;
  if (!clip.error) return null;

  const known = [
    'hash_mismatch', 'file_changed', 'file_changed_since_copy', 'copy_missing', 'offset_not_moved', 'bad_answer', 'unknown_clip',
    'clip_not_tagged', 'clip_discarded', 'not_your_clip', 'upload_refused',
  ];

  return known.includes(clip.error) ? t(`sync.reason.${clip.error}`) : t('sync.reason.other', { error: clip.error });
}

/** Whether Retry is worth offering: not when the copy is gone from this computer */
export function canRetry(clip: SyncView): boolean {
  return clip.state === 'failed' && clip.error !== 'copy_missing';
}

export type Badge = { tone: 'neutral' | 'primary' | 'success' | 'danger' | 'warning'; icon: 'check' | 'alert' | 'dash' | 'cloud' | null };

/** How a clip's badge looks */
export function badgeOf(clip: SyncView): Badge {
  switch (clip.state) {
    case 'uploading': return { tone: 'primary', icon: 'cloud' };
    case 'stored': return { tone: 'success', icon: 'check' };
    case 'failed': return { tone: 'danger', icon: 'alert' };
    case 'skipped': return { tone: 'neutral', icon: 'dash' };
    default: return { tone: 'neutral', icon: null };
  }
}
