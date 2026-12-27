import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Field, InlineNotice, TextInput, cx } from '@gate1/ui';
import { t } from '../messages';
import type { FolderReport } from '../onboarding/types';
import { formatRate } from '../today/format';
import type { Diagnostics } from '../today/types';

/**
 * Settings (docs/upgrade/04-editor-agent.md, section 10): the server, the folder for copies,
 * start at login, and what is known about copying on this computer. Each change is saved as it
 * is made; nothing here needs a Save button.
 */
type Props = { coreStatus: any; diagnostics: Diagnostics | null; onSaved: () => void };

export function SettingsPage({ coreStatus, diagnostics, onSaved }: Props) {
  const api = window.gate1!;
  const onboarding = api.onboarding!;
  const settings = api.settings!;
  const [folderReport, setFolderReport] = useState<FolderReport | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [startAtLogin, setStartAtLogin] = useState<boolean>(coreStatus?.autoStart !== false);
  const [couldNotSet, setCouldNotSet] = useState(false);
  /** Of the folder: whether the server could not be told of the change */
  const [folderUnsaid, setFolderUnsaid] = useState(false);
  /** The words of what was just saved */
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => { setStartAtLogin(coreStatus?.autoStart !== false); }, [coreStatus?.autoStart]);

  const word = (path: string, key: string, params: Record<string, string | number> = {}) => {
    const at = `${path}.${key}`;

    return t(at, params) === at ? key : t(at, params);
  };

  const chooseFolder = async () => {
    const picked = await onboarding.chooseFolder({ current: diagnostics?.workingRoot ?? undefined });

    if (picked.cancelled || !picked.folder) return;
    setFolderError(null);

    const answer = await settings.setWorkingFolder({ folder: picked.folder });

    if (answer.ok) {
      // Kept only when nothing is the matter with the folder; the one chosen before is used otherwise
      setFolderReport(answer.folder);
      setSaved(answer.kept ? 'settings.folder.changed' : null);
      setFolderUnsaid(answer.kept && !answer.said);
      onSaved();
    } else {
      setFolderError(t('settings.folder.failed', { message: answer.message ?? '' }));
    }
  };

  const toggleStartAtLogin = async (enabled: boolean) => {
    setStartAtLogin(enabled);

    const answer = await settings.setStartAtLogin({ enabled });

    setCouldNotSet(!answer.ok);
    if (answer.ok) onSaved();
  };

  const summary = folderReport
    ? t('settings.folder.summary', { disk: word('settings.folder.disk', folderReport.diskType), free: folderReport.freeGb ?? 0, encryption: word('settings.folder.encryption', folderReport.encryption) })
    : null;

  return (
    <div className="gate1-kit flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-0.5">
        <h1 className="text-title text-ink">{t('settings.title')}</h1>
        {saved && <span role="status" className="text-caption text-success">{t(saved)}</span>}
      </header>

      <Section title={t('settings.server.title')}>
        <Field label={t('settings.server.address')} help={coreStatus?.serverUrl ? (coreStatus.online ? t('settings.server.reachable') : t('settings.server.waiting')) : t('shell.server.none')}>
          {(input) => <TextInput {...input} readOnly value={coreStatus?.serverUrl ?? ''} />}
        </Field>
        {coreStatus?.device && coreStatus.device.state === 'pending' && <InlineNotice tone="warning">{t('settings.server.waitingApproval')}</InlineNotice>}
        <div><Button variant="secondary" onClick={() => { void settings.signOut().then(onSaved); }}>{t('settings.server.signOut')}</Button></div>
      </Section>

      <Section title={t('settings.folder.title')}>
        <p className="break-all text-caption text-ink-secondary">{t('settings.folder.current', { path: diagnostics?.workingRoot ?? '—' })}</p>
        {folderReport && (
          <div className="flex flex-col gap-2" aria-live="polite">
            {summary && <p className={cx('text-caption', folderReport.ok ? 'text-ink' : 'text-ink-secondary')}>{summary}</p>}
            {!folderReport.ok && <InlineNotice tone="warning">{t('settings.folder.notKept', { path: diagnostics?.workingRoot ?? '—' })}</InlineNotice>}
            {folderReport.problems.map((at) => <InlineNotice key={at} role="alert" tone="danger">{word('settings.folder.problems', at, { free: folderReport.freeGb ?? 0, gb: 100 })}</InlineNotice>)}
            {folderReport.warnings.map((at) => <InlineNotice key={at} tone="warning">{word('settings.folder.warnings', at)}</InlineNotice>)}
          </div>
        )}
        {folderError && <InlineNotice role="alert" tone="danger">{folderError}</InlineNotice>}
        {folderUnsaid && <InlineNotice tone="warning">{t('settings.folder.unsaid')}</InlineNotice>}
        <div><Button variant="secondary" onClick={() => { void chooseFolder(); }}>{t('settings.folder.choose')}</Button></div>
      </Section>

      <Section title={t('settings.computer.title')}>
        <Checkbox checked={startAtLogin} onChange={(event) => { void toggleStartAtLogin(event.target.checked); }} label={t('settings.computer.startAtLogin')} />
        {couldNotSet && <InlineNotice role="alert" tone="warning">{t('settings.computer.couldNotSet')}</InlineNotice>}
      </Section>

      <Section title={t('settings.copying.title')}>
        <p className="text-caption text-ink-secondary">{t('settings.copying.version', { version: diagnostics?.appVersion ?? coreStatus?.appVersion ?? '—' })} · {t('settings.copying.held', { n: diagnostics?.held ?? 0 })}</p>
        {diagnostics?.rates.length ? (
          <dl className="flex flex-col gap-2">
            <dt className="text-label text-ink-secondary">{t('settings.copying.speeds')}</dt>
            {diagnostics.rates.map((rate) => (
              <dd key={rate.volumeId} className="flex items-baseline justify-between gap-3">
                <span className="truncate text-caption text-ink-secondary" title={rate.volumeId}>{rate.volumeId}</span>
                <span className="shrink-0 text-caption tabular text-ink">{t('settings.copying.speed', { rate: formatRate(rate.bytesPerSecond) ?? '', date: new Date(rate.atIso).toLocaleDateString() })}</span>
              </dd>
            ))}
          </dl>
        ) : <p className="text-caption text-ink-secondary">{t('settings.copying.noSpeeds')}</p>}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4">
      <h2 className="text-body font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}
