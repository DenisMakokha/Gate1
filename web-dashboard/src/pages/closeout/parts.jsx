import React, { useId } from 'react';
import { words } from '../../messages';
import closeoutWords from '../../messages/closeout';
import { problemsOf, stepOf, STEPS } from '../../services/closeout';
import { Button, Checkbox, Count, DataTable, Dialog, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, Stepper, TextArea, absoluteTime, calendarDay, cx, formatBytes, formatCount } from '../../ui';

const say = words(closeoutWords);

const number = 'tabular whitespace-nowrap';
const presenceDot = { online: 'bg-success', stale: 'bg-warning', off: 'bg-ink-muted' };
const signoffTone = { open: 'warning', ready: 'primary', signed_off: 'success', exempt: 'neutral' };

/** "12 min" in the viewer's words, nothing when the server has no time for it */
const minutes = (count) => (count == null ? '' : say('minutes', { count }));

/**
 * Where the close-out stands (05, section 6): the five steps, the numbers of the moment, and the
 * one thing to do next, with who may do it.
 */
export function Headline({ board, readyInScope, busy, onStart, onBulkSign, onClose }) {
  const id = useId();
  const { event, totals } = board;
  const state = event.closeout_state;
  const waiting = state === 'open' || state === 'in_progress';
  const title = state === 'not_started'
    ? say('state.not_started.title')
    : waiting
      ? say(totals.open === 1 ? 'state.waiting.title' : 'state.waiting.titleMany', { count: formatCount(totals.open) })
      : state === 'ready'
        ? say('state.ready.title')
        : <>{say('closedOn')} {absoluteTime(event.closed_at)} {say('by')} {event.closed_by}.</>;

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h2 id={`${id}-title`} className="text-label text-ink-secondary">{say('whereTitle')}</h2>

      <Stepper steps={STEPS.map((step) => say(`steps.${step}`))} current={stepOf(state)} label={say('steppersLabel')} />

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
        <Count label={say('headline.editors')} value={totals.editors} />
        <Count label={say('headline.undecided')} value={totals.undecided} className={totals.undecided > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
        <Count label={say('headline.syncPending')} value={totals.sync_pending} className={totals.sync_pending > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
        <Count label={say('headline.open')} value={totals.open} className={totals.open > 0 ? '[&>span:first-of-type]:text-danger' : undefined} />
        <Count label={say('headline.ready')} value={totals.ready} className={totals.ready > 0 ? '[&>span:first-of-type]:text-primary' : undefined} />
      </div>

      <p className="text-caption text-ink-secondary">
        {event.closeout_started_at
          ? <>{say('startedAt')} {absoluteTime(event.closeout_started_at)}{event.minutes_since_start != null && ` (${minutes(event.minutes_since_start)})`}</>
          : say('endDate', { date: event.end_date ? calendarDay(event.end_date) : '—' })}
        {/* The second copy (07, 6.3e): said here and on each row, since a leader signs an editor knowing whether their clips are also on a disk */}
        {(totals.backup_clips ?? 0) > 0 && ` · ${say('headline.backup', { on: formatCount(totals.backup_on_disk), total: formatCount(totals.backup_clips), percent: totals.backup_percent })}`}
      </p>

      <div className="flex flex-wrap items-start justify-between gap-4 rounded-control bg-canvas p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-title text-ink">{title}</p>
          <p className="max-w-2xl text-body text-ink-secondary">
            {state === 'not_started' ? say('state.not_started.body') : waiting ? say('state.waiting.body') : state === 'ready' ? say('state.ready.body') : say('state.closed.body')}
          </p>
          {waiting && !event.may_close && (
            <p className="text-caption text-ink-secondary">{event.block_close ? say('state.waiting.cantClose') : say('state.waiting.mayCloseAnyway')}</p>
          )}
          {(state === 'not_started' || state === 'ready') && !event.may_close && !(state === 'not_started' && board.may_start) && (
            <p className="text-caption text-ink-secondary">{say(`state.${state}.notYours`)}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {state === 'not_started' && board.may_start && (
            <Button variant="primary" busy={busy === 'start'} busyLabel={say('starting')} onClick={onStart}>{say('state.not_started.action')}</Button>
          )}
          {waiting && readyInScope > 0 && (
            <Button variant="secondary" busy={busy === 'bulk'} busyLabel={say('signing')} onClick={onBulkSign}>{say('state.waiting.signReady')}</Button>
          )}
          {event.may_close && (state === 'ready' || waiting) && (
            <Button variant="primary" onClick={onClose}>{say('state.ready.action')}</Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** One row per editor: what is outstanding, what went wrong, where the sign-off stands, and what may be done about it. */
export function EditorTable({ rows, onSign, onExempt, onKeep }) {
  const id = useId();
  const columns = [
    {
      key: 'name',
      header: say('editors.name'),
      width: 'w-64',
      render: (row) => (
        <div className="flex min-w-56 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', presenceDot[row.presence] ?? presenceDot.off)} aria-hidden="true" />
            <span className="whitespace-nowrap font-semibold text-ink">{row.name}</span>
          </span>
          <span className="whitespace-nowrap text-caption text-ink-secondary">{[row.groups.join(', '), row.phone].filter(Boolean).join(' · ')}</span>
          {/* Clips kept without a name (05, section 6): said here, where there is room, so that the board still fits without scrolling sideways */}
          {(row.untagged?.count ?? 0) > 0 && (
            <span className="text-caption text-ink-secondary">
              {say(row.untagged.count === 1 ? 'editors.keptOne' : 'editors.keptMany', { count: formatCount(row.untagged.count) })}
              {row.untagged.stored > 0 && ` · ${say(row.untagged.stored === 1 ? 'editors.keptStoredOne' : 'editors.keptStoredMany', { count: formatCount(row.untagged.stored) })}`}
            </span>
          )}
        </div>
      ),
    },
    { key: 'undecided', header: say('editors.undecided'), align: 'end', width: 'w-28', compact: true, render: (row) => <span className={cx(number, row.undecided > 0 ? 'font-semibold text-warning' : 'text-ink')}>{formatCount(row.undecided)}</span> },
    { key: 'sync_pending', header: say('editors.syncPending'), align: 'end', width: 'w-28', compact: true, render: (row) => <span className={cx(number, row.sync_pending > 0 ? 'font-semibold text-warning' : 'text-ink')}>{formatCount(row.sync_pending)}</span> },
    {
      key: 'backup',
      header: say('editors.backup'),
      align: 'end',
      width: 'w-28',
      compact: true,
      render: (row) => (row.backup && row.backup.clips > 0
        ? <span className={cx(number, 'whitespace-nowrap text-ink')}>{formatCount(row.backup.on_disk)} <span className={row.backup.percent === 100 ? 'text-success' : 'text-ink-secondary'}>· {row.backup.percent}%</span></span>
        : <span className="text-caption text-ink-muted">—</span>),
    },
    {
      key: 'problems',
      header: say('editors.problems'),
      width: 'w-56',
      render: (row) => (problemsOf(row).length === 0
        ? <span className="text-caption text-ink-muted">—</span>
        : (
          <ul className="flex flex-wrap gap-1">
            {problemsOf(row).map((key) => <li key={key}><StatusPill tone={key === 'deleted_locally' ? 'danger' : 'warning'} icon={null}>{say(`problems.${key}`, { count: formatCount(row[key]) })}</StatusPill></li>)}
          </ul>
        )),
    },
    {
      key: 'signoff',
      header: say('editors.signoff'),
      width: 'w-52',
      render: (row) => (row.signoff
        ? (
          <span className="flex flex-col items-start gap-0.5">
            <StatusPill tone={signoffTone[row.signoff.state] ?? 'neutral'}>{say(`signoff.${row.signoff.state}`)}{row.signoff.minutes != null && row.signoff.state !== 'signed_off' && row.signoff.state !== 'exempt' ? ` · ${minutes(row.signoff.minutes)}` : ''}</StatusPill>
            {row.signoff.state === 'signed_off' && row.signoff.signed_off_by && <span className="text-caption text-ink-secondary">{say('signedBy', { name: row.signoff.signed_off_by })}</span>}
            {row.signoff.state === 'exempt' && row.signoff.exempt_reason && <span className="block max-w-[13rem] truncate text-caption text-ink-secondary" title={row.signoff.exempt_reason}>{say('exemptReason', { reason: row.signoff.exempt_reason })}</span>}
          </span>
        )
        : <span className="text-caption text-ink-muted">{say('signoff.none')}</span>),
    },
    {
      key: 'actions',
      header: say('editors.actions'),
      width: 'w-64',
      render: (row) => (
        <span className="flex flex-wrap items-center justify-end gap-2">
          {row.may_keep && <Button size="sm" variant="quiet" onClick={() => onKeep(row)} aria-label={say('keep.actionLabel', { name: row.name })}>{say('keep.action')}</Button>}
          {row.may_exempt && <Button size="sm" variant="quiet" onClick={() => onExempt(row)} aria-label={say('exemptLabel', { name: row.name })}>{say('exempt')}</Button>}
          {row.may_sign && <Button size="sm" variant="secondary" onClick={() => onSign(row)} aria-label={say('signLabel', { name: row.name })}>{say('sign')}</Button>}
        </span>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-title text-ink">{say('editors.title')}</h2>
      <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.user_id)} caption={say('editors.title')} empty={say('noEditors')} />
    </section>
  );
}

/** The way to choose a group, for signing its ready editors together. */
export function GroupSelect({ groups, chosen, onChoose }) {
  return (
    <div className="w-full max-w-xs">
    <Select
      aria-label={say('groupLabel')}
      value={chosen ?? ''}
      onChange={(e) => onChoose(e.target.value === '' ? null : Number(e.target.value))}
      options={[{ value: '', label: say('allGroups') }, ...groups.map((group) => ({ value: String(group.id), label: group.name }))]}
    />
    </div>
  );
}

/** An administrator exempts an editor: the reason is asked for and kept. */
export function ExemptDialog({ row, reason, refused, sending, onReason, onSend, onClose }) {
  return (
    <Dialog
      open={Boolean(row)}
      title={row ? say('exemptTitle', { name: row.name }) : ''}
      onClose={onClose}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: onClose },
        { label: say('exemptSend'), variant: 'primary', busy: sending, disabled: reason.trim() === '', onClick: onSend },
      ]}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{say('exemptLead')}</p>
        {refused && <p className="text-caption text-danger" role="alert">{refused}</p>}
        <Field id="closeout-exempt-reason" label={say('exemptReasonLabel')}>
          {(input) => <TextArea {...input} rows={3} value={reason} placeholder={say('exemptReasonPlaceholder')} onChange={(e) => onReason(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

/**
 * An administrator keeps clips without a name (05, section 6): which of the editor's clips still
 * to name, and why. They go to the server as they are, so none is chosen for them: each clip is
 * the administrator's own choice, and the reason is asked for. While the meeting does not allow
 * it, its one switch is offered first, with what it means.
 */
export function KeepDialog({ row, allowed, clips, loading, failed, chosen, reason, refused, outcome, busy, onChoose, onToggle, onReason, onTurnOn, onSend, onClose }) {
  const count = chosen.size;
  const tags = new Map((clips ?? []).map((clip) => [clip.media_id, clip.clip_tag || clip.media_id]));
  const actions = outcome
    ? [{ label: say('keep.done'), variant: 'primary', onClick: onClose }]
    : [
        { label: say('cancel'), variant: 'quiet', disabled: Boolean(busy), onClick: onClose },
        ...(allowed
          ? [{ label: count === 1 ? say('keep.sendOne') : say('keep.sendMany', { count: formatCount(count) }), variant: 'primary', busy: busy === 'send', busyLabel: say('keep.sending'), disabled: count === 0 || reason.trim() === '' || loading || failed, onClick: onSend }]
          : [{ label: say('keep.turnOn'), variant: 'primary', busy: busy === 'turn-on', busyLabel: say('keep.turningOn'), onClick: onTurnOn }]),
      ];

  return (
    <Dialog open={Boolean(row)} title={row ? say('keep.title', { name: row.name }) : ''} width="max-w-2xl" onClose={busy ? undefined : onClose} actions={actions}>
      {outcome ? (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink" role="status">
            {outcome.queued.length === 0 ? say('keep.queuedNone') : outcome.queued.length === 1 ? say('keep.queuedOne') : say('keep.queuedMany', { count: formatCount(outcome.queued.length) })}
          </p>
          {outcome.refused.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-body text-ink-secondary">{outcome.refused.length === 1 ? say('keep.refusedOne') : say('keep.refusedMany', { count: formatCount(outcome.refused.length) })}</p>
              <ul className="flex flex-col gap-0.5">
                {outcome.refused.map((one) => (
                  <li key={one.media_id} className="text-caption text-ink">
                    <span className="font-mono">{tags.get(one.media_id) ?? one.media_id}</span>
                    {' '}
                    <span className="text-ink-secondary">— {say(`keep.why.${one.reason}`)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-body text-ink-secondary">{say('keep.lead')}</p>
          {refused && <p className="text-caption text-danger" role="alert">{refused}</p>}

          {!allowed && <InlineNotice role="status" tone="warning">{say('keep.off')}</InlineNotice>}

          {allowed && loading && (
            <Loading>
              <div className="flex flex-col gap-2">{[0, 1, 2].map((at) => <Skeleton key={at} kind="text" />)}</div>
            </Loading>
          )}
          {allowed && failed && <InlineNotice role="alert" tone="danger">{say('keep.loadFailed')}</InlineNotice>}
          {allowed && !loading && !failed && (clips ?? []).length === 0 && <p className="text-body text-ink">{say('keep.none')}</p>}

          {allowed && !loading && !failed && (clips ?? []).length > 0 && (
            <fieldset className="flex flex-col gap-2 disabled:opacity-60" disabled={Boolean(busy)}>
              <legend className="text-label text-ink-secondary">{say('keep.choose')}</legend>
              {clips.length > 1 && (
                <Checkbox checked={count === clips.length} onChange={(e) => onChoose(e.target.checked ? clips.map((clip) => clip.media_id) : [])} label={say('keep.chooseAll', { count: formatCount(clips.length) })} />
              )}
              <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto rounded-control border border-line bg-surface p-3">
                {clips.map((clip) => (
                  <li key={clip.media_id}>
                    <Checkbox checked={chosen.has(clip.media_id)} onChange={() => onToggle(clip.media_id)} label={(
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                        <span className="font-mono text-caption text-ink">{clip.clip_tag || clip.media_id}</span>
                        <span className="break-all text-caption text-ink-secondary">{clip.filename}</span>
                        <span className="text-caption text-ink-secondary">{formatBytes(clip.size_bytes)}</span>
                        <span className="text-caption text-ink-secondary">{say('keep.copied', { when: absoluteTime(clip.copied_at) })}</span>
                      </span>
                    )} />
                  </li>
                ))}
              </ul>
            </fieldset>
          )}

          {allowed && (
            <Field id="closeout-keep-reason" label={say('keep.reasonLabel')}>
              {(input) => <TextArea {...input} rows={3} value={reason} placeholder={say('keep.reasonPlaceholder')} disabled={Boolean(busy)} onChange={(e) => onReason(e.target.value)} />}
            </Field>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Closing the meeting is a decision with no way back from here, so it is asked for. */
export function CloseDialog({ open, name, refused, sending, onConfirm, onClose }) {
  return (
    <Dialog
      open={open}
      title={say('closeTitle', { name })}
      onClose={onClose}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: onClose },
        { label: say('closeConfirm'), variant: 'primary', busy: sending, onClick: onConfirm },
      ]}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{say('closeLead')}</p>
        {refused && <p className="text-caption text-danger" role="alert">{refused}</p>}
      </div>
    </Dialog>
  );
}
