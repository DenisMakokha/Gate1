import React from 'react';
import { UploadCloud } from 'lucide-react';
import { Count, InlineNotice } from '@gate1/ui';
import { t } from '../messages';
import type { Diagnostics } from '../today/types';

/**
 * Sync (docs/upgrade/04-editor-agent.md, section 8): the queue of clips going to the server.
 * The queue comes with the tagging workspace (Phase 3); until then this says what is true:
 * what this computer holds, and what it still owes the server.
 */
export function SyncPage({ diagnostics }: { diagnostics: Diagnostics | null }) {
  return (
    <div className="gate1-kit flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-0.5">
        <h1 className="text-title text-ink">{t('sync.title')}</h1>
        <p className="text-caption text-ink-secondary">{t('sync.intro')}</p>
      </header>

      <section className="grid grid-cols-2 gap-2" aria-live="polite">
        <Count label={t('today.numbers.onThisComputer')} value={diagnostics?.held ?? 0} className="rounded-control border border-line bg-surface p-3" />
        <Count label={t('today.numbers.waiting')} value={diagnostics?.reportsWaiting ?? 0} className="rounded-control border border-line bg-surface p-3" />
      </section>

      {(diagnostics?.reportsWaiting ?? 0) > 0 && (
        <InlineNotice role="status" tone="warning">{t('sync.waiting', { n: diagnostics?.reportsWaiting ?? 0 })}</InlineNotice>
      )}

      <section className="flex flex-col items-center gap-3 rounded-control border border-dashed border-line bg-surface px-6 py-10 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary"><UploadCloud className="h-5 w-5" aria-hidden="true" /></span>
        <h2 className="text-body font-semibold text-ink">{diagnostics?.held ? t('sync.onThisComputer', { n: diagnostics.held }) : t('sync.none')}</h2>
      </section>
    </div>
  );
}
