import React, { useId, useState } from 'react';
import { Button, Checkbox, Count, DataTable, Dialog, Field, InlineNotice, StatusPill, TextArea, TextInput, calendarDay, cx, formatBytes, formatCount, parseDate, relativeTime } from '../../ui';
import { stateTone } from '../../services/protection';
import { words } from '../../messages';
import protectionWords from '../../messages/protection';

const say = words(protectionWords);

/** A moment as a day, or the words for one not set */
export const dayOf = (value) => (value ? calendarDay(value) : '—');

/** A day as a table says it: the year only when it is not this one, so that a row stays narrow */
export function shortDay(value, now = new Date()) {
  if (!value) return '—';

  const at = parseDate(value);
  const sameYear = at.getFullYear() === now.getFullYear();

  return Number.isNaN(at.getTime()) ? '—' : at.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "48 · 612 GB" for a count with its size, or "48" with the size for a pointer; "—" for nothing at all */
export function Clips({ clips, bytes, tone, sizeOnlyInTitle = false }) {
  if (!clips) return <span className="text-ink-muted">—</span>;

  return (
    <span className={cx('tabular whitespace-nowrap', tone === 'warning' && 'text-warning')} title={sizeOnlyInTitle && bytes != null ? formatBytes(bytes) : undefined}>
      <span className="font-semibold text-ink">{formatCount(clips)}</span>
      {bytes != null && !sizeOnlyInTitle && <span className="text-ink-secondary"> · {formatBytes(bytes)}</span>}
    </span>
  );
}

/** The rule of Gate 6, said once at the top of the page: it is not a setting */
export function Rule() {
  const id = useId();

  return (
    <InlineNotice tone="primary" className="items-start">
      <span className="flex flex-col gap-0.5">
        <span id={`${id}-title`} className="text-label font-semibold text-ink">{say('rule.title')}</span>
        <span className="text-caption text-ink-secondary">{say('rule.text')}</span>
      </span>
    </InlineNotice>
  );
}

/**
 * The policy as an administrator sets it and a coordinator reads. The boxes start from the
 * server's words; a server that sends none leaves them as they are, and never a blank card.
 * A save the server refuses keeps what was typed, so that one number can be changed alone.
 */
export function PolicyCard({ policy, mayDecide, busy, onSave, error }) {
  const id = useId();
  const [draft, setDraft] = useState(null);
  // What is shown: the server's policy, with the administrator's unsaved changes over it
  const shown = { ...policy, ...(draft ?? {}) };
  const set = (key) => (value) => setDraft((standing) => ({ ...(standing ?? policy), [key]: value }));
  const preview = shown.enabled ? say('policy.preview', { trash: dayOf(new Date(Date.now() + Number(shown.trash_after_days) * 86_400_000).toISOString()), purge: dayOf(new Date(Date.now() + (Number(shown.trash_after_days) + Number(shown.purge_after_days)) * 86_400_000).toISOString()) }) : say('policy.previewOff');

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('policy.title')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('policy.lead')}</p>
      </div>

      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Checkbox label={say('policy.enabled')} checked={Boolean(shown.enabled)} disabled={!mayDecide} onChange={(e) => set('enabled')(e.target.checked)} />
            <p className="pl-6 text-caption text-ink-secondary">{say('policy.enabledHelp')}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Checkbox label={say('policy.unkept')} checked={Boolean(shown.unkept)} disabled={!mayDecide} onChange={(e) => set('unkept')(e.target.checked)} />
            <p className="pl-6 text-caption text-ink-secondary">{say('policy.unkeptHelp')}</p>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={`${id}-trash`} label={say('policy.trashAfter')} help={say('policy.trashAfterHelp')}>
              {(input) => <TextInput {...input} type="number" min="0" max="365" value={String(shown.trash_after_days ?? '')} disabled={!mayDecide} onChange={(e) => set('trash_after_days')(Number(e.target.value))} />}
            </Field>
            <Field id={`${id}-purge`} label={say('policy.purgeAfter')}>
              {(input) => <TextInput {...input} type="number" min="1" max="90" value={String(shown.purge_after_days ?? '')} disabled={!mayDecide} onChange={(e) => set('purge_after_days')(Number(e.target.value))} />}
            </Field>
          </div>
          <p className="text-caption text-ink-secondary">{preview}</p>
        </div>
      </div>

      <p className="text-caption text-ink-secondary">{say('policy.trashFolder')}</p>

      {error && <InlineNotice tone="danger">{error}</InlineNotice>}

      {mayDecide && (
        <div className="flex items-center gap-3">
          <Button variant="secondary" busy={busy} busyLabel={say('policy.saving')} disabled={draft === null} onClick={async () => { if (await onSave?.(draft)) setDraft(null); }}>{say('policy.save')}</Button>
          {draft !== null && <Button variant="quiet" onClick={() => setDraft(null)}>{say('cancel')}</Button>}
        </div>
      )}
    </section>
  );
}

/** The numbers of the closed meetings, over the board */
export function Headline({ totals }) {
  const id = useId();

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h2 id={`${id}-title`} className="text-label text-ink-secondary">{say('headline.title')}</h2>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
        <Count label={say('headline.computers')} value={totals.computers} />
        <Count label={say('headline.toClean')} value={totals.to_clean} className={totals.to_clean > 0 ? '[&>span:first-of-type]:text-primary' : undefined} />
        <Count label={say('headline.inTrash')} value={totals.in_trash} />
        <Count label={say('headline.purged')} value={totals.purged} />
        <Count label={say('headline.keptBack')} value={totals.kept_back} className={totals.kept_back > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
      </div>
      <p className="text-caption text-ink-secondary">
        {say('headline.keptBackHelp')}
        {totals.to_clean_bytes > 0 && ` ${say('meetings.toClean')}: ${formatBytes(totals.to_clean_bytes)}.`}
        {totals.in_trash_bytes > 0 && ` ${say('meetings.inTrash')}: ${formatBytes(totals.in_trash_bytes)}.`}
        {totals.purged_bytes > 0 && ` ${say('meetings.purged')}: ${formatBytes(totals.purged_bytes)}.`}
      </p>
    </section>
  );
}

/** The standing of a meeting's cleanup, as a word with a tone */
export function StatePill({ meeting }) {
  const held = meeting.state === 'held';

  return (
    <span className="flex flex-col items-start gap-0.5">
      <StatusPill tone={stateTone[meeting.state] ?? 'neutral'}>{say(`states.${meeting.state}`)}</StatusPill>
      {held && meeting.held && <span className="max-w-36 truncate text-caption text-ink-secondary" title={say('meetings.heldBy', { name: meeting.held.by ?? '—', reason: meeting.held.reason ?? '' })}>{say('meetings.heldBy', { name: meeting.held.by ?? '—', reason: meeting.held.reason ?? '' })}</span>}
    </span>
  );
}

/**
 * Every meeting whose clips are on a computer. The numbers are the server's; the day a cleanup
 * begins is the server's too. What an administrator may do about one is at the end of its row.
 */
export function MeetingsTable({ meetings, mayDecide, onComputers, onHold, onRelease, onStart }) {
  // The meeting's closing and its two days are said under its name and in one cell of two lines, so that the row keeps its width at 1440 px
  const columns = [
    { key: 'meeting', header: say('meetings.meeting'), width: 'w-48', render: (row) => (
      <span className="flex flex-col gap-0.5">
        <span className="whitespace-nowrap font-semibold text-ink">{row.name}</span>
        <span className="whitespace-nowrap text-caption text-ink-secondary">{row.code}{row.closed_at ? ` · ${say('meetings.closedOn', { day: shortDay(row.closed_at) })}` : ''}</span>
      </span>
    ) },
    { key: 'trash_from', header: say('meetings.schedule'), render: (row) => (
      <span className="flex flex-col gap-0.5 whitespace-nowrap">
        <span>{row.in_progress ? <span className="text-ink-secondary">{say('meetings.afterClosing')}</span> : say('meetings.trashOn', { day: shortDay(row.trash_from) })}</span>
        <span className="text-caption text-ink-secondary">{row.purge_from ? say('meetings.purgeOn', { day: shortDay(row.purge_from) }) : ''}</span>
      </span>
    ) },
    { key: 'to_clean', header: say('meetings.toClean'), align: 'end', compact: true, render: (row) => <Clips clips={row.to_clean} bytes={row.to_clean_bytes} /> },
    { key: 'in_trash', header: say('meetings.inTrash'), align: 'end', compact: true, render: (row) => <Clips clips={row.in_trash} bytes={row.in_trash_bytes} sizeOnlyInTitle /> },
    { key: 'purged', header: say('meetings.purged'), align: 'end', compact: true, render: (row) => <Clips clips={row.purged} bytes={row.purged_bytes} sizeOnlyInTitle /> },
    { key: 'kept_back', header: say('meetings.keptBack'), align: 'end', compact: true, render: (row) => <Clips clips={row.kept_back} tone="warning" /> },
    { key: 'state', header: say('meetings.state'), width: 'w-32', render: (row) => <StatePill meeting={row} /> },
    { key: 'actions', header: say('meetings.actions'), render: (row) => (
      <span className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
        <Button size="sm" variant="quiet" onClick={() => onComputers(row)}>{row.with_copies === 1 ? say('meetings.computerOf') : say('meetings.computersOf', { n: formatCount(row.with_copies ?? 0) })}</Button>
        {mayDecide && !row.in_progress && row.state !== 'disabled' && (
          <>
            {row.may_hold && <Button size="sm" variant="quiet" onClick={() => onHold(row)}>{say('meetings.hold')}</Button>}
            {row.may_release && <Button size="sm" variant="quiet" onClick={() => onRelease(row)}>{say('meetings.release')}</Button>}
            {row.may_start && <Button size="sm" variant="secondary" onClick={() => onStart(row)}>{say('meetings.start')}</Button>}
          </>
        )}
      </span>
    ) },
  ];

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-title text-ink">{say('meetings.title')}</h2>
      <DataTable columns={columns} rows={meetings} rowKey={(row) => String(row.id)} caption={say('meetings.caption')} />
    </section>
  );
}

/** What each computer of one meeting still holds */
export function ComputersDialog({ meeting, onClose }) {
  const rows = meeting?.computers ?? [];
  const columns = [
    { key: 'editor', header: say('computersDialog.editor'), width: 'w-40', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="whitespace-nowrap font-semibold text-ink">{row.editor}</span>
        <span className="truncate text-caption text-ink-secondary" title={row.computer}>{row.computer}</span>
      </span>
    ) },
    { key: 'online', header: say('computersDialog.online'), render: (row) => <StatusPill tone={row.online ? 'success' : 'neutral'}>{row.online ? say('computersDialog.here') : row.last_seen_at ? say('computersDialog.offline', { when: relativeTime(row.last_seen_at) }) : say('computersDialog.neverSeen')}</StatusPill> },
    { key: 'on_computer', header: say('computersDialog.onComputer'), align: 'end', compact: true, render: (row) => <Clips clips={row.on_computer} bytes={row.on_computer_bytes} sizeOnlyInTitle /> },
    { key: 'to_clean', header: say('computersDialog.toClean'), align: 'end', compact: true, render: (row) => <Clips clips={row.to_clean} bytes={row.to_clean_bytes} sizeOnlyInTitle /> },
    { key: 'in_trash', header: say('computersDialog.inTrash'), align: 'end', compact: true, render: (row) => <Clips clips={row.in_trash} bytes={row.in_trash_bytes} sizeOnlyInTitle /> },
    { key: 'purged', header: say('computersDialog.purged'), align: 'end', compact: true, render: (row) => <Clips clips={row.purged} bytes={row.purged_bytes} sizeOnlyInTitle /> },
    { key: 'kept_back', header: say('computersDialog.keptBack'), align: 'end', compact: true, render: (row) => <Clips clips={row.kept_back} tone="warning" /> },
    { key: 'gone', header: say('computersDialog.gone'), align: 'end', compact: true, render: (row) => <Clips clips={row.gone} /> },
  ];

  return (
    <Dialog open={Boolean(meeting)} title={meeting ? say('computersDialog.title', { name: meeting.name }) : ''} onClose={onClose} width="max-w-3xl">
      <div className="flex flex-col gap-3">
        <p className="text-caption text-ink-secondary">{say('computersDialog.lead')}</p>
        <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.agent_id)} caption={say('computersDialog.caption', { name: meeting?.name ?? '' })} pageSize={20} />
      </div>
    </Dialog>
  );
}

/** An administrator's step about one meeting, asked for in a dialog: the title says the step, the button names it */
export function StepDialog({ open, title, lead, reason = false, sending, refused, sendLabel, onSend, onCancel }) {
  const id = useId();
  const [why, setWhy] = useState('');

  return (
    <Dialog open={open} title={title} onClose={onCancel} actions={[
      { label: say('cancel'), variant: 'quiet', onClick: onCancel },
      { label: sendLabel, variant: 'primary', busy: sending, disabled: reason && why.trim() === '', onClick: () => onSend(reason ? why.trim() : undefined) },
    ]}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{lead}</p>
        {reason && (
          <Field id={`${id}-reason`} label={say('holdDialog.reason')} help={say('holdDialog.reasonHelp')}>
            {(input) => <TextArea {...input} rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />}
          </Field>
        )}
        {refused && <InlineNotice tone="danger">{refused}</InlineNotice>}
      </div>
    </Dialog>
  );
}
