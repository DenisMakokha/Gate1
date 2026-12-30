import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, CheckCircle2, Laptop, RotateCcw, Save } from 'lucide-react';
import { deviceService, settingsService } from '../../services/api';
import { Button, Checkbox, DataTable, EmptyState, InlineNotice, Loading, Skeleton, StatusPill, Tabs, absoluteTime, useToast } from '../../ui';
import { LetInDialog, WithdrawDialog } from './Dialogs';
import { AUTO_APPROVE, autoApproveFrom, momentOf, say, standingOf, systemOf } from './shared';

/** A standing is never said by colour alone: the pill carries its word; the colour only agrees with it */
const STANDING_TONE = { pending: 'warning', approved: 'success', revoked: 'danger' };

/**
 * Devices (08, section 8.1; 03, section 2: devices for the administrator): the computers that run
 * the Gate 1 app, the newest first, and which of them may work. A computer joins under the account
 * signed in on it; it is let in as it asks or waits here, touching nothing, until an administrator
 * lets it in; a withdrawn computer is refused everywhere until it is let back in. Each decision is
 * recorded in Audit by the server, and the computer hears of it on its next call. The page also
 * holds the switch that decides whether a computer waits at all (devices.auto_approve). Until 31
 * December 2026 the server served all of this and no page read it.
 */
export default function Devices() {
  const toast = useToast();
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState('all');
  const [lettingIn, setLettingIn] = useState(null);
  const [withdrawing, setWithdrawing] = useState(null);

  // The switch, as the server keeps it and as it is shown. A read moves the shown value only while
  // nothing is being changed, so that a list read again after a decision never undoes a tick.
  const [saved, setSavedState] = useState(null);
  const [shown, setShownState] = useState(null);
  const savedNow = useRef(null);
  const shownNow = useRef(null);
  const setSaved = (value) => { savedNow.current = value; setSavedState(value); };
  const setShown = (value) => { shownNow.current = value; setShownState(value); };
  const [saving, setSaving] = useState(false);
  const [saveRefused, setSaveRefused] = useState(null);

  // One read at a time; a change while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const [list, settings] = await Promise.all([deviceService.getAll(), settingsService.getDevices()]);
      const kept = autoApproveFrom(settings);
      const unchanged = shownNow.current === null || shownNow.current === savedNow.current;

      setAnswer({ devices: list?.devices ?? [] });
      setSaved(kept);
      if (unchanged) setShown(kept);
      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);

      if (pending.current) {
        pending.current = false;
        void latest.current?.();
      }
    }
  }, []);

  latest.current = read;

  useEffect(() => {
    void read();
  }, [read]);

  const devices = answer?.devices ?? [];
  const dirty = shown !== null && shown !== saved;

  const save = async () => {
    if (saving || !dirty) return;

    setSaving(true);
    setSaveRefused(null);

    try {
      await settingsService.update([{ key: AUTO_APPROVE, value: shown }]);

      // Read again, so that what is shown is what is kept
      const kept = autoApproveFrom(await settingsService.getDevices());

      setSaved(kept);
      setShown(kept);
      toast.show(say(kept ? 'joining.savedOn' : 'joining.savedOff'));
    } catch (caught) {
      setSaveRefused(say('joining.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // After a decision the list is read again, so what is shown is what the server holds
  const changed = (wordsOf) => {
    void read({ quiet: true });
    toast.show(wordsOf);
  };

  const counts = useMemo(() => ({
    all: devices.length,
    pending: devices.filter((one) => one.enrollment_state === 'pending').length,
    approved: devices.filter((one) => one.enrollment_state === 'approved').length,
    revoked: devices.filter((one) => one.enrollment_state === 'revoked').length,
  }), [devices]);

  const rows = tab === 'all' ? devices : devices.filter((one) => one.enrollment_state === tab);

  const columns = useMemo(() => [
    // Everything that names a computer in one place: its name, whose account it joined under, its number
    { key: 'computer', header: say('columns.computer'), width: 'w-64', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium text-ink">{row.device_name || row.agent_id}</span>
        <span className="truncate text-caption text-ink-secondary">{row.owner ? say('whose', { name: row.owner.name }) : say('noAccount')}</span>
        <span className="truncate font-mono text-caption text-ink-secondary">{row.agent_id}{row.device_type === 'backup_station' ? ` · ${say('backupStation')}` : ''}</span>
      </span>
    ) },
    { key: 'system', header: say('columns.system'), width: 'w-56', render: (row) => {
      const system = systemOf(row);

      if (!system && !row.app_version && !row.working_root) return <span className="text-ink-secondary">—</span>;

      return (
        <span className="flex min-w-0 flex-col gap-0.5">
          {system && <span className="truncate text-ink">{system}</span>}
          {row.app_version && <span className="truncate text-caption text-ink-secondary">{say('app', { version: row.app_version })}</span>}
          {row.working_root && <span className="truncate font-mono text-caption text-ink-secondary" title={row.working_root}>{row.working_root}</span>}
        </span>
      );
    } },
    // A reason is cut here and never pushes the buttons off the card
    { key: 'standing', header: say('columns.standing'), width: 'w-44', render: (row) => (
      <span className="flex min-w-0 flex-col items-start gap-1">
        <StatusPill tone={STANDING_TONE[row.enrollment_state] ?? 'neutral'}>{standingOf(row)}</StatusPill>
        {row.enrollment_state === 'revoked' && <span className="line-clamp-2 w-36 whitespace-normal text-caption text-ink-secondary">{row.revoke_reason || say('noReason')}</span>}
      </span>
    ) },
    { key: 'seen', header: say('columns.seen'), width: 'w-48', render: (row) => {
      const moment = momentOf(row);

      return (
        <span className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap">
          {row.online
            ? <span className="text-caption font-medium text-success">{say('online')}</span>
            : <span className="text-caption tabular text-ink-secondary">{row.last_seen_at ? say('lastSeen', { when: absoluteTime(row.last_seen_at) }) : '—'}</span>}
          {moment && <span className="text-caption tabular text-ink-secondary">{moment}</span>}
        </span>
      );
    } },
    // What may be decided for a computer follows from how it stands
    { key: 'actions', header: '', width: 'w-56 whitespace-nowrap', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        {row.enrollment_state === 'revoked'
          ? <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => setLettingIn(row)}>{say('actions.letBack')}</Button>
          : (
            <>
              <Button size="sm" variant="quiet" icon={Ban} onClick={() => setWithdrawing(row)}>{say('actions.withdraw')}</Button>
              {row.enrollment_state === 'pending' && <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => setLettingIn(row)}>{say('actions.letIn')}</Button>}
            </>
          )}
      </span>
    ) },
  ], []);

  const tabs = [
    { key: 'all', label: say('tabs.all'), count: counts.all },
    { key: 'pending', label: say('tabs.pending'), count: counts.pending },
    { key: 'approved', label: say('tabs.approved'), count: counts.approved },
    { key: 'revoked', label: say('tabs.revoked'), count: counts.revoked },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {loading && answer === null && <Loading><Skeleton kind="card" /><Skeleton kind="card" /></Loading>}

      {failed && <InlineNotice role="alert" tone="danger" action={<Button size="sm" variant="quiet" onClick={() => { void read(); }}>{say('readAgain')}</Button>}>{say('loadFailed')}</InlineNotice>}

      {answer && (
        <>
          <section aria-labelledby="devices-joining" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 lg:p-5">
            <h2 id="devices-joining" className="text-title text-ink">{say('joining.title')}</h2>
            <Checkbox checked={shown} disabled={saving} onChange={(e) => { setShown(e.target.checked); setSaveRefused(null); }} label={say('joining.switch')} />
            {/* What a change means is said while it is being made, before anything is saved */}
            <p className="text-body text-ink-secondary">{say(shown ? 'joining.on' : 'joining.off')}</p>
            <p className="text-caption text-ink-secondary">{say('joining.note')}</p>
            {saveRefused && <InlineNotice role="alert" tone="danger">{saveRefused}</InlineNotice>}
            {dirty && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption text-ink-secondary">{say('joining.unsaved')}</span>
                <Button variant="quiet" icon={RotateCcw} disabled={saving} onClick={() => { setShown(saved); setSaveRefused(null); }}>{say('joining.undo')}</Button>
                <Button variant="primary" icon={Save} busy={saving} busyLabel={say('joining.saving')} onClick={save}>{say('joining.save')}</Button>
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs id="devices" tabs={tabs} value={tab} aria-label={say('tabs.label')} onChange={setTab} />
            <span className="flex items-center gap-3">
              <span className="text-caption tabular text-ink-secondary" role="status">{say(counts.all === 1 ? 'countOne' : 'countMany', { n: counts.all })}</span>
              <Button variant="quiet" onClick={() => { void read({ quiet: true }); }}>{say('readAgain')}</Button>
            </span>
          </div>

          <div id={`devices-${tab}-panel`} role="tabpanel" aria-labelledby={`devices-${tab}`}>
            {devices.length === 0
              ? <EmptyState icon={Laptop} title={say('empty.title')}>{say('empty.text')}</EmptyState>
              : <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.agent_id)} caption={say('title')} empty={<EmptyState icon={Laptop} title={say(`empty.${tab}`)} />} />}
          </div>
        </>
      )}

      <LetInDialog device={lettingIn} onClose={() => setLettingIn(null)} onGone={() => void read({ quiet: true })} onDone={(name, back) => { setLettingIn(null); changed(say(back ? 'letInDialog.doneBack' : 'letInDialog.done', { name })); }} />
      <WithdrawDialog device={withdrawing} onClose={() => setWithdrawing(null)} onGone={() => void read({ quiet: true })} onDone={(name) => { setWithdrawing(null); changed(say('withdrawDialog.done', { name })); }} />
    </div>
  );
}
