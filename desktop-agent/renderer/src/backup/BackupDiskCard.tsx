import React, { useId, useState } from 'react';
import { Button, InlineNotice, Progress, TextInput } from '@gate1/ui';
import { t } from '../messages';
import { formatBytes } from '../today/format';
import type { Backup } from './useBackup';
import type { BackupView, BindAnswer } from './types';

/**
 * The backup disk at this desk (docs/upgrade/04-editor-agent.md, section 16): what it is doing in
 * a few words, and the one thing asked of the person, when anything is: the code that marks a new
 * disk, the word to start on a disk that is not the usual one, or to stop. A disk nobody
 * registered shows nothing.
 */
export function BackupDiskCard({ backup }: { backup: Backup }) {
  const { view } = backup;

  if (!view || view.state === 'none') return null;

  const name = view.disk.label ?? t('backup.theDisk');

  if (view.state === 'offline') {
    return <InlineNotice role="status" tone="primary">{t('backup.offline')}</InlineNotice>;
  }

  if (view.state === 'unmarked') {
    return <CodeForm disk={name} bind={backup.bind} />;
  }

  if (view.state !== 'in_service') {
    return <InlineNotice role="status" tone="warning">{view.message ?? t('backup.nothingNew', { disk: name })}</InlineNotice>;
  }

  if (view.reading) {
    return (
      <section aria-label={t('backup.reading', { disk: name })} className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3">
        <Progress value={view.reading.done} max={view.reading.total} of={t('backup.readingOf', { done: view.reading.done, total: view.reading.total })} label={t('backup.reading', { disk: name })} />
        {view.reading.wrong > 0 && <p className="text-caption text-warning">{t('backup.readingWrong', { n: view.reading.wrong })}</p>}
      </section>
    );
  }

  if (view.run) {
    const done = view.run.copied + view.run.failed + view.run.skipped;

    return (
      <section aria-label={t('backup.copying', { disk: name })} className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3">
        <Progress value={done} max={view.run.planned} of={t('backup.copyingOf', { done, planned: view.run.planned })} label={t('backup.copying', { disk: name })} tone="primary" />
        <div className="flex items-center justify-between gap-3">
          <p className="text-caption text-ink-secondary">{t('backup.soFar', { size: formatBytes(view.run.bytes) })}</p>
          <Button size="sm" variant="quiet" onClick={() => { void backup.stop(); }}>{t('backup.stop')}</Button>
        </div>
      </section>
    );
  }

  if (view.last) {
    return <After last={view.last} disk={name} />;
  }

  if (view.askToStart) {
    return (
      <section aria-label={t('backup.askTitle', { disk: name })} className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3">
        <p className="text-body font-semibold text-ink">{t('backup.askTitle', { disk: name })}</p>
        <p className="text-caption text-ink-secondary">{t('backup.askIntro', { n: view.plan?.to_copy ?? 0, size: formatBytes(view.plan?.bytes ?? 0) })}</p>
        <Button size="sm" variant="primary" className="self-start" onClick={() => { void backup.start(); }}>{t('backup.askStart')}</Button>
      </section>
    );
  }

  return (
    <InlineNotice role="status" tone="primary">
      {view.plan && view.plan.to_copy > 0
        ? t('backup.plugged', { disk: name, n: view.plan.to_copy, size: formatBytes(view.plan.bytes) })
        : t('backup.nothingNew', { disk: name })}
    </InlineNotice>
  );
}

/** What is asked when a registered disk is plugged in for the first time */
function CodeForm({ disk, bind }: { disk: string; bind: Backup['bind'] }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<BindAnswer | null>(null);
  const id = useId();
  // Only what a code can be: capital letters and digits
  const word = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const canSend = word.length === 6 && !busy;

  const mark = async () => {
    if (!canSend) return;
    setBusy(true);
    const answer = await bind(word);
    setRefused(answer && !answer.ok ? answer : null);
    if (answer?.ok) setCode('');
    setBusy(false);
  };

  return (
    <section aria-label={t('backup.codeTitle')} className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3">
      <p className="text-body font-semibold text-ink">{t('backup.codeTitle')}</p>
      <p className="text-caption text-ink-secondary">{t('backup.codeIntro', { disk })}</p>
      <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void mark(); }}>
        <label htmlFor={id} className="text-caption font-medium text-ink">{t('backup.codeLabel')}</label>
        <div className="flex gap-2">
          <TextInput
            id={id}
            value={word}
            onChange={(event) => { setCode(event.target.value); setRefused(null); }}
            placeholder={t('backup.codePlaceholder')}
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            maxLength={6}
            aria-invalid={refused ? true : undefined}
            className="font-mono text-body tracking-[0.3em]"
          />
          <Button type="submit" variant="primary" busy={busy} disabled={!canSend}>{t('backup.codeMark')}</Button>
        </div>
        {refused && <p role="alert" className="text-caption text-danger">{refused.ok ? '' : (t(`backup.codeRefused.${refused.error}`) || t('backup.codeRefused.not_waiting'))}</p>}
      </form>
    </section>
  );
}

/** How the last run went, in one line with its colour */
function After({ last, disk }: { last: BackupView['last'] & object; disk: string }) {
  const skipped = last.skipped > 0 ? <span className="block">{t('backup.someSkipped', { n: last.skipped })}</span> : null;

  if (last.reason === 'disk_full') {
    return <InlineNotice role="status" tone="warning">{t('backup.full', { disk })}</InlineNotice>;
  }

  if (last.reason === 'stopped' || last.reason === 'disk_removed') {
    return <InlineNotice role="status" tone="primary">{t('backup.stopped', { copied: last.copied, planned: last.planned })}</InlineNotice>;
  }

  if (last.failed > 0) {
    return <InlineNotice role="status" tone="warning">{t('backup.someFailed', { n: last.failed })}{skipped}</InlineNotice>;
  }

  const said = last.copied === 0 ? t('backup.nothingToCopy', { disk }) : t('backup.allThere', { n: last.copied, disk });

  return <InlineNotice role="status" tone="success">{said}{skipped}</InlineNotice>;
}

/** What Today says of the disk, when the person has something to do or know; nothing otherwise */
export function backupNotice(view: BackupView | null): { tone: 'warning' | 'primary'; text: string } | null {
  if (!view || view.state === 'none' || view.state === 'offline') return null;

  const name = view.disk.label ?? t('backup.theDisk');

  if (view.state === 'unmarked') return { tone: 'primary', text: t('backup.today.code') };
  if (view.state === 'lost' || view.state === 'retired') return { tone: 'warning', text: view.message ?? '' };
  if (view.state === 'in_service' && !view.run && !view.reading && view.askToStart) return { tone: 'primary', text: t('backup.today.ask', { disk: name }) };
  if (view.last?.reason === 'disk_full') return { tone: 'warning', text: t('backup.today.full', { disk: name }) };
  if (view.last && view.last.failed > 0) return { tone: 'warning', text: t('backup.today.failed', { n: view.last.failed, disk: name }) };
  return null;
}
