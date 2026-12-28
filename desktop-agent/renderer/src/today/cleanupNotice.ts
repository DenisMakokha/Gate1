// What Today says of this computer's cleanup (docs/upgrade/04-editor-agent.md, section 17): one
// line, and only when there is something to say. What went wrong comes first, then what is in
// the trash, then what was removed, then what is to come.
import { t } from '../messages';
import { formatBytes } from './format';

export type CleanupStatus = {
  running?: boolean;
  inTrash: number;
  inTrashBytes: number;
  purged: number;
  purgedBytes: number;
  nextPurgeIso: string | null;
  nextTrashIso: string | null;
  failed: number;
  lastError: string | null;
};

/** 3 Jan · 17 Dec, in this computer's time: the day, as a person reads it, the same on every system */
export const dayOf = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export function cleanupNotice(status: CleanupStatus | null | undefined): { tone: 'warning' | 'primary'; text: string } | null {
  if (!status) return null;

  if (status.failed > 0) {
    return { tone: 'warning', text: t('today.cleanup.failed', { n: status.failed, error: status.lastError ?? 'the reason is not known' }) };
  }

  if (status.inTrash > 0) {
    return { tone: 'primary', text: t('today.cleanup.inTrash', { n: status.inTrash, bytes: formatBytes(status.inTrashBytes), date: status.nextPurgeIso ? dayOf(status.nextPurgeIso) : 'a later day' }) };
  }

  if (status.purged > 0) {
    return { tone: 'primary', text: t('today.cleanup.purged', { n: status.purged, bytes: formatBytes(status.purgedBytes) }) };
  }

  if (status.nextTrashIso) {
    return { tone: 'primary', text: t('today.cleanup.pending', { date: dayOf(status.nextTrashIso) }) };
  }

  return null;
}
