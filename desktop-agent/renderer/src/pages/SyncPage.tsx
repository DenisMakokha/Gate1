import React, { useState } from 'react';
import { AlertTriangle, Check, Minus, Pause, Play, RotateCcw, UploadCloud } from 'lucide-react';
import { Button, Count, EmptyState, InlineNotice, Progress, Skeleton, StatusPill, cx } from '@gate1/ui';
import { t } from '../messages';
import { formatBytes, formatRate } from '../today/format';
import type { Diagnostics } from '../today/types';
import type { Sync } from '../sync/useSync';
import type { SyncView } from '../sync/types';
import { BackupDiskCard } from '../backup/BackupDiskCard';
import type { Backup } from '../backup/useBackup';
import { badgeOf, canRetry, forTheScreen, stateText, whyText } from '../sync/parts';

/**
 * Sync (docs/upgrade/04-editor-agent.md, section 8): the queue of named clips going to the server.
 * There is nothing to do here unless a clip needs a look: each clip says where it stands (its
 * place in the queue, its percent, or that it is on the server), a failed one says why and offers
 * Retry, and the person can pause the queue and let it go on.
 */
const glyphs = { check: Check, alert: AlertTriangle, dash: Minus, cloud: UploadCloud };

export function SyncPage({ sync, diagnostics, backup }: { sync: Sync; diagnostics?: Diagnostics | null; backup?: Backup }) {
  const { view, bytesPerSecond } = sync;
  const [showStored, setShowStored] = useState(false);

  if (!view) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <header className="flex flex-col gap-0.5">
          <h1 className="text-title text-ink">{t('sync.title')}</h1>
          <p className="text-caption text-ink-secondary">{t('sync.intro')}</p>
        </header>
        <Skeleton kind="card" className="w-full" />
        <Skeleton kind="card" className="w-full" />
        <Skeleton kind="card" className="w-full" />
      </div>
    );
  }

  const { counting } = view;
  const total = view.clips.length;
  const going = counting.uploading + counting.queued + counting.waiting;
  const done = counting.stored;
  const shown = forTheScreen(view.clips).filter((clip) => clip.state !== 'stored' || showStored);
  const rate = formatRate(bytesPerSecond);

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-title text-ink">{t('sync.title')}</h1>
          <p className="text-caption text-ink-secondary">{t('sync.intro')}</p>
        </div>
        {view.paused
          ? <Button size="sm" onClick={() => { void sync.resume(); }}><Play className="h-4 w-4" aria-hidden="true" />{t('sync.resume')}</Button>
          : going > 0 && (
            <Button size="sm" variant="quiet" onClick={() => { void sync.pause(); }}>
              <Pause className="h-4 w-4" aria-hidden="true" />{t('sync.pause')}
            </Button>
          )}
      </header>

      {backup && <BackupDiskCard backup={backup} />}

      {total === 0 ? (
        <EmptyState icon={UploadCloud} title={t('sync.none')}>{t('sync.noneYet')}</EmptyState>
      ) : (
        <section aria-label={t('sync.summary')} className="flex flex-col gap-3 rounded-control border border-line bg-surface p-3">
          <Progress value={done} max={total} show="of" of={t('sync.of', { done, total })} tone={done === total ? 'success' : 'primary'} label={t('sync.ofLabel')} />
          <div className="grid grid-cols-3 gap-2">
            <Count label={t('sync.goingUp')} value={counting.uploading} className="rounded-control border border-line bg-canvas p-2" />
            <Count label={t('sync.waitingCount')} value={counting.queued + counting.waiting} className="rounded-control border border-line bg-canvas p-2" />
            <Count label={t('sync.needsALook')} value={counting.failed} className={cx('rounded-control border border-line bg-canvas p-2', counting.failed > 0 && 'border-danger')} />
          </div>
          {going > 0 && (
            <p className="text-caption text-ink-secondary">
              {t('sync.left', { n: going })}
              {counting.uploading > 0 && rate ? ` ${t('sync.speed', { rate })}` : ''}
            </p>
          )}
        </section>
      )}

      {view.paused && going > 0 && (
        <InlineNotice role="status" tone="primary">{t('sync.paused')}</InlineNotice>
      )}
      {view.copy.underWay && going > 0 && (
        <InlineNotice role="status" tone="primary">{t(view.copy.hardDisk ? 'sync.copyingHardDisk' : 'sync.copying')}</InlineNotice>
      )}
      {(diagnostics?.reportsWaiting ?? 0) > 0 && (
        <InlineNotice role="status" tone="warning">{t('sync.waiting', { n: diagnostics?.reportsWaiting ?? 0 })}</InlineNotice>
      )}

      {shown.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={t('sync.list')}>
          {shown.map((clip) => <ClipRow key={clip.mediaId} clip={clip} onRetry={sync.retry} />)}
        </ul>
      )}

      {done > 0 && (
        <Button size="sm" variant="quiet" className="self-start" onClick={() => { setShowStored(!showStored); }}>
          {showStored ? t('sync.hideStored') : t('sync.showStored', { n: done })}
        </Button>
      )}
    </div>
  );
}

function ClipRow({ clip, onRetry }: { clip: SyncView; onRetry: (mediaId: string) => Promise<void> }) {
  const badge = badgeOf(clip);
  const why = whyText(clip);
  // A clip kept without a name has no name to show: it is said so, with the camera's name for the file under it
  const name = clip.kept ? t('sync.kept') : clip.name;

  return (
    <li className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3" aria-label={name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-body font-semibold text-ink">{name}</p>
          <p className="truncate text-caption text-ink-secondary">{clip.clipTag} · {formatBytes(clip.totalBytes)}</p>
        </div>
        <StatusPill tone={badge.tone} icon={badge.icon ? glyphs[badge.icon] : null}>{stateText(clip)}</StatusPill>
      </div>

      {clip.state === 'uploading' && (
        <Progress value={clip.offset} max={clip.totalBytes} show="percent" label={t('sync.state.uploading')} />
      )}

      {why && (
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-caption text-ink-secondary">{why}</p>
          {canRetry(clip) && (
            <Button size="sm" variant="secondary" className="shrink-0" onClick={() => { void onRetry(clip.mediaId); }}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />{t('sync.retry')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
