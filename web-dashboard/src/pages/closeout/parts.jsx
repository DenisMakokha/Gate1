import React, { useId } from 'react';
import { words } from '../../messages';
import closeoutWords from '../../messages/closeout';
import { problemsOf, stepOf, STEPS } from '../../services/closeout';
import { Button, Count, DataTable, Dialog, Field, Select, StatusPill, Stepper, TextArea, absoluteTime, calendarDay, cx, formatCount } from '../../ui';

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
export function EditorTable({ rows, onSign, onExempt }) {
  const id = useId();
  const columns = [
    {
      key: 'name',
      header: say('editors.name'),
      width: 'w-72',
      render: (row) => (
        <div className="flex min-w-56 flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', presenceDot[row.presence] ?? presenceDot.off)} aria-hidden="true" />
            <span className="whitespace-nowrap font-semibold text-ink">{row.name}</span>
          </span>
          <span className="whitespace-nowrap text-caption text-ink-secondary">{[row.groups.join(', '), row.phone].filter(Boolean).join(' · ')}</span>
        </div>
      ),
    },
    { key: 'undecided', header: say('editors.undecided'), align: 'end', width: 'w-28', compact: true, render: (row) => <span className={cx(number, row.undecided > 0 ? 'font-semibold text-warning' : 'text-ink')}>{formatCount(row.undecided)}</span> },
    { key: 'sync_pending', header: say('editors.syncPending'), align: 'end', width: 'w-28', compact: true, render: (row) => <span className={cx(number, row.sync_pending > 0 ? 'font-semibold text-warning' : 'text-ink')}>{formatCount(row.sync_pending)}</span> },
    {
      key: 'problems',
      header: say('editors.problems'),
      width: 'w-64',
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
      width: 'w-60',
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
      width: 'w-52',
      render: (row) => (
        <span className="flex items-center justify-end gap-2">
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
