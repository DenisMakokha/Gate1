import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { words } from '../../messages';
import protectionWords from '../../messages/protection';
import { archiveFrom, orderRetention, protectionService, REFRESH_MS, retentionTone } from '../../services/protection';
import { Button, Count, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Skeleton, StatusPill, TextArea, TextInput, calendarDay, formatBytes, formatCount, useToast } from '../../ui';
import { shortDay } from './parts';

const say = words(protectionWords);

const reasonsOf = (meeting) => (meeting?.reasons ?? []).map((reason) => {
  if (reason.code === 'too_recent') return say('retention.reasons.too_recent', { day: calendarDay(reason.day) });
  if (reason.code === 'not_on_disks') return reason.n === 1 ? say('retention.reasons.not_on_disks_one') : say('retention.reasons.not_on_disks', { n: formatCount(reason.n) });
  if (reason.code === 'on_computers') return reason.n === 1 ? say('retention.reasons.on_computers_one') : say('retention.reasons.on_computers', { n: formatCount(reason.n) });

  return say(`retention.reasons.${reason.code}`);
});

const clipsOf = (n) => (n === 1 ? say('retention.table.clip') : say('retention.table.clipsOf', { n: formatCount(n) }));

/**
 * The retention report (docs/upgrade/07-delivery-plan.md, 6.6; 06, section 5): what each closed
 * meeting holds on the server, where its second copies are, and whether it may be archived, with
 * every reason it may not. An administrator sets the days once and archives a meeting as a
 * record. Nothing is moved from here. Read again every ten seconds while on screen.
 */
export default function Retention({ mayDecide }) {
  const toast = useToast();

  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [days, setDays] = useState(null);
  const [saving, setSaving] = useState(false);
  const [policyError, setPolicyError] = useState(null);
  const [archiving, setArchiving] = useState(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState('');
  const reading = useRef(false);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) return;

    reading.current = true;

    try {
      const answer = await protectionService.retention();

      setBoard(answer);
      setDays(Number(answer?.policy?.archive_after_days ?? 30));
      setFailed(false);
      setStale(false);
    } catch {
      if (quiet) setStale(true);
      else setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void read();

    const again = () => {
      if (document.visibilityState === 'hidden') return;

      void read({ quiet: true });
    };
    const timer = setInterval(again, REFRESH_MS);

    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read]);

  const policy = board?.policy ?? null;
  const draft = days !== null && policy && days !== Number(policy.archive_after_days);

  const save = async () => {
    setSaving(true);
    setPolicyError(null);

    try {
      const answer = await protectionService.saveRetention(days);

      setBoard((standing) => (standing ? { ...standing, policy: answer?.policy ?? { archive_after_days: days } } : standing));
      toast.show(say('retention.policy.saved'));
    } catch (error) {
      setPolicyError(error?.status != null ? error.message : say('retention.loadFailed'));
    } finally {
      setSaving(false);
    }
  };

  const archive = async (note) => {
    setSending(true);
    setRefused('');

    try {
      const answer = await protectionService.archive(archiving.id, note);
      const meeting = answer?.meeting;

      setNote('');

      // The answer carries the meeting as it stands now: the board takes it at once
      setBoard((standing) => (standing ? { ...standing, meetings: (standing.meetings ?? []).map((one) => (one.id === meeting?.id ? meeting : one)) } : standing));
      toast.show(say('retention.archiveDialog.done', { name: archiving.name }));
      setArchiving(null);
    } catch (error) {
      setRefused(error?.status != null ? error.message : say('retention.loadFailed'));
    } finally {
      setSending(false);
    }
  };

  const totals = board?.totals ?? { meetings: 0, archived: 0, may_archive: 0, may_archive_bytes: 0, bytes: 0, on_computers: 0, not_on_disks: 0 };

  return (
    <div className="flex flex-col gap-6">
      <InlineNotice tone="primary" className="items-start">
        <span className="flex flex-col gap-0.5">
          <span className="text-label font-semibold text-ink">{say('retention.rule.title')}</span>
          <span className="text-caption text-ink-secondary">{say('retention.rule.text')}</span>
        </span>
      </InlineNotice>

      {loading && <Loading><div className="flex flex-col gap-4"><Skeleton kind="card" /><Skeleton kind="card" /></div></Loading>}

      {failed && !board && (
        <InlineNotice tone="danger">
          {say('retention.loadFailed')}
          {' '}
          <Button variant="quiet" onClick={() => { void read(); }}>{say('retry')}</Button>
        </InlineNotice>
      )}

      {stale && board && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

      {board && (
        <>
          <section aria-labelledby="retention-policy" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
            <div className="flex flex-col gap-0.5">
              <h2 id="retention-policy" className="text-title text-ink">{say('retention.policy.heading')}</h2>
              <p className="max-w-3xl text-caption text-ink-secondary">{mayDecide ? say('retention.policy.help') : say('retention.policy.notYours')}</p>
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <Field id="retention-days" label={say('retention.policy.title')}>
                {(input) => <TextInput {...input} type="number" min="7" max="3650" className="w-32" value={days ?? ''} disabled={!mayDecide} onChange={(e) => setDays(Number(e.target.value))} />}
              </Field>
              {policy && <p className="pb-2 text-caption text-ink-secondary">{say('retention.policy.preview', { day: calendarDay(archiveFrom(policy).toISOString()) })}</p>}
              {mayDecide && (
                <span className="flex items-center gap-3 pb-1">
                  <Button variant="secondary" busy={saving} busyLabel={say('retention.policy.saving')} disabled={!draft} onClick={save}>{say('retention.policy.save')}</Button>
                  {draft && <Button variant="quiet" onClick={() => setDays(Number(policy.archive_after_days))}>{say('cancel')}</Button>}
                </span>
              )}
            </div>
            {policyError && <InlineNotice tone="danger">{policyError}</InlineNotice>}
          </section>

          <section aria-labelledby="retention-numbers" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
            <h2 id="retention-numbers" className="text-label text-ink-secondary">{say('retention.headline.kept', { meetings: formatCount(totals.meetings - totals.archived), bytes: formatBytes(totals.bytes) })}</h2>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Count label={say('retention.headline.mayArchive')} value={totals.may_archive} className={totals.may_archive > 0 ? '[&>span:first-of-type]:text-primary' : undefined} />
              <Count label={say('retention.headline.notReady')} value={orderRetention(board.meetings).filter((one) => one.state === 'not_ready').length} className={orderRetention(board.meetings).some((one) => one.state === 'not_ready') ? '[&>span:first-of-type]:text-warning' : undefined} />
              <Count label={say('retention.headline.waiting')} value={orderRetention(board.meetings).filter((one) => one.state === 'waiting').length} />
              <Count label={say('retention.headline.archived')} value={totals.archived} />
            </div>
            <p className="text-caption text-ink-secondary">
              {totals.may_archive > 0 && `${say(totals.may_archive === 1 ? 'retention.headline.mayLeaveOne' : 'retention.headline.mayLeave', { bytes: formatBytes(totals.may_archive_bytes), n: formatCount(totals.may_archive), meetings: formatCount(totals.may_archive) })} `}
              {totals.on_computers > 0 && `${say('retention.headline.onComputers', { n: formatCount(totals.on_computers) })} `}
              {totals.not_on_disks > 0 && say('retention.headline.notOnDisks', { n: formatCount(totals.not_on_disks) })}
            </p>
          </section>

          <MeetingsTable meetings={orderRetention(board.meetings)} mayDecide={mayDecide} onArchive={setArchiving} />
        </>
      )}

      <Dialog
        open={Boolean(archiving)}
        title={archiving ? say('retention.archiveDialog.title', { name: archiving.name }) : ''}
        onClose={() => {
          if (sending) return;

          setRefused('');
          setArchiving(null);
        }}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => { setRefused(''); setArchiving(null); } },
          { label: say('retention.archiveDialog.send'), variant: 'primary', busy: sending, onClick: () => archive(note.trim()) },
        ]}
      >
        {archiving && (
          <div className="flex flex-col gap-3">
            <p className="text-body text-ink-secondary">{archiving.clips > 0 ? say('retention.archiveDialog.lead', { clips: clipsOf(archiving.clips), bytes: formatBytes(archiving.bytes) }) : say('retention.archiveDialog.leadNone')}</p>
            <Field id="archive-note" label={say('retention.archiveDialog.note')} help={say('retention.archiveDialog.noteHelp')}>
              {(input) => <TextArea {...input} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
            </Field>
            {refused && <InlineNotice tone="danger">{refused}</InlineNotice>}
          </div>
        )}
      </Dialog>
    </div>
  );
}

/** Every closed meeting, what may be archived first */
export function MeetingsTable({ meetings, mayDecide, onArchive }) {
  const columns = [
    { key: 'meeting', header: say('retention.table.meeting'), width: 'w-56', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold text-ink">{row.name}</span>
        <span className="truncate text-caption text-ink-secondary">{row.code}{row.closed_at ? ` · ${say('retention.table.closedOn', { day: shortDay(row.closed_at) })}` : ''}</span>
      </span>
    ) },
    { key: 'kept', header: say('retention.table.kept'), align: 'end', compact: true, render: (row) => <span className="tabular whitespace-nowrap"><span className="font-semibold text-ink">{formatCount(row.clips)}</span><span className="text-ink-secondary"> · {formatBytes(row.bytes)}</span></span> },
    { key: 'disks', header: say('retention.table.onDisks'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap">
        <span className={row.not_on_disks > 0 ? 'text-warning' : 'text-ink'}>{row.clips === 0 ? say('retention.table.nothing') : say('retention.table.onDisksOf', { on: formatCount(row.on_disks), n: formatCount(row.clips) })}</span>
        <span className="truncate text-caption text-ink-secondary" title={row.disks.map((disk) => disk.label).join(', ')}>{row.disks.length === 0 ? '' : row.disks.length === 1 ? `${say('retention.table.disksOne')} · ${row.disks[0].label}${row.disks[0].state === 'in_service' ? '' : ` (${say(`retention.table.${row.disks[0].state}`)})`}` : `${say('retention.table.disksOf', { n: formatCount(row.disks.length) })}`}</span>
      </span>
    ) },
    { key: 'computers', header: say('retention.table.computers'), align: 'end', compact: true, render: (row) => <span className={row.on_computers > 0 ? 'tabular text-warning' : 'tabular text-ink-muted'}>{row.on_computers > 0 ? say(row.on_computers === 1 ? 'retention.table.copy' : 'retention.table.copies', { n: formatCount(row.on_computers) }) : say('retention.table.none')}</span> },
    { key: 'state', header: say('retention.table.standing'), width: 'w-56', render: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusPill tone={retentionTone[row.state] ?? 'neutral'}>{row.state === 'waiting' ? say(row.days_left === 1 ? 'retention.states.waitingOne' : 'retention.states.waiting', { n: formatCount(row.days_left) }) : say(`retention.states.${row.state}`)}</StatusPill>
        {row.state === 'archived' && row.archived_by && <span className="max-w-56 text-caption text-ink-secondary">{say('retention.archivedBy', { name: row.archived_by.name, day: calendarDay(row.archived_at) })}</span>}
        {row.state === 'not_ready' && <span className="max-w-56 text-caption text-ink-secondary">{reasonsOf(row).join('; ')}</span>}
        {row.removed > 0 && <span className="text-caption text-ink-muted">{say(row.removed === 1 ? 'retention.table.removedOne' : 'retention.table.removed', { n: formatCount(row.removed) })}</span>}
      </span>
    ) },
    { key: 'actions', header: say('retention.table.actions'), width: 'w-32', render: (row) => (
      <span className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
        {mayDecide && row.may_archive && <Button size="sm" icon={Archive} onClick={() => onArchive(row)}>{say('retention.table.archive')}</Button>}
      </span>
    ) },
  ];

  const empty = (
    <EmptyState icon={Archive} title={say('retention.none.title')}>
      <p className="max-w-md text-caption text-ink-secondary">{say('retention.none.text')}</p>
    </EmptyState>
  );

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-title text-ink">{say('retention.table.caption')}</h2>
      <DataTable columns={columns} rows={meetings} rowKey={(row) => String(row.id)} caption={say('retention.table.caption')} empty={empty} />
    </section>
  );
}
