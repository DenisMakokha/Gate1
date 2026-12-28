import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileX2 } from 'lucide-react';
import { words } from '../../messages';
import protectionWords from '../../messages/protection';
import { clipKeysOf, protectionService, REFRESH_MS, REMOVAL_STATES, removalTone, removalTotalsOf } from '../../services/protection';
import { Button, Count, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Skeleton, StatusPill, TextArea, Timestamp, calendarDay, formatBytes, formatCount, useToast } from '../../ui';

const say = words(protectionWords);

/**
 * Removal requests (docs/upgrade/07-delivery-plan.md, 6.5; 06, S-18): a clip leaves the server
 * only when an administrator asks with a reason and a second administrator approves. Every
 * request is here, the open ones first, with what became of its clips and where copies still
 * are; an administrator asks from here and decides from here. Read again every ten seconds.
 */
/** `clip`: a clip's id or tag the address names, so that a page can lead here with it: the request dialog opens with it checked */
export default function Removals({ mayDecide, clip = null }) {
  const toast = useToast();

  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [asking, setAsking] = useState(clip !== null);
  const [detail, setDetail] = useState(null);
  const [approve, setApprove] = useState(null);
  const [refuse, setRefuse] = useState(null);
  const [takeBack, setTakeBack] = useState(null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState('');
  const reading = useRef(false);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) return;

    reading.current = true;

    try {
      setBoard(await protectionService.removals());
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

  // The answer carries the request as it stands now: the board takes it at once, and the detail if it is open
  const take = (card) => {
    if (!card) return;

    setBoard((standing) => (standing ? { ...standing, requests: (standing.requests ?? []).some((one) => one.id === card.id) ? standing.requests.map((one) => (one.id === card.id ? card : one)) : [card, ...(standing.requests ?? [])] } : standing));
    setDetail((open) => (open?.id === card.id ? card : open));
  };

  const act = async (dialog, work, done) => {
    setSending(true);
    setRefused('');

    try {
      const answer = await work();

      take(answer?.request);
      toast.show(done);
      dialog(null);
    } catch (error) {
      setRefused(error?.status != null ? error.message : say('removals.loadFailed'));
    } finally {
      setSending(false);
    }
  };

  const retry = async (row) => {
    try {
      take((await protectionService.retry(row.id))?.request);
      toast.show(say('removals.retried'));
    } catch (error) {
      toast.show(error?.status != null ? error.message : say('removals.loadFailed'));
    }
  };

  const decided = approve ?? refuse ?? takeBack;
  const totals = removalTotalsOf(board);

  return (
    <div className="flex flex-col gap-6">
      <InlineNotice tone="primary" className="items-start">
        <span className="flex flex-col gap-0.5">
          <span className="text-label font-semibold text-ink">{say('removals.rule.title')}</span>
          <span className="text-caption text-ink-secondary">{say('removals.rule.text')}</span>
        </span>
      </InlineNotice>

      {loading && <Loading><div className="flex flex-col gap-4"><Skeleton kind="card" /><Skeleton kind="card" /></div></Loading>}

      {failed && !board && (
        <InlineNotice tone="danger">
          {say('removals.loadFailed')}
          {' '}
          <Button variant="quiet" onClick={() => { void read(); }}>{say('retry')}</Button>
        </InlineNotice>
      )}

      {stale && board && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

      {board && (
        <>
          <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <h2 className="text-label text-ink-secondary">{say('removals.table.caption')}</h2>
              {mayDecide && <Button onClick={() => setAsking(true)}>{say('removals.request')}</Button>}
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Count label={say('removals.headline.waiting')} value={totals.open} className={totals.open > 0 ? '[&>span:first-of-type]:text-primary' : undefined} />
              <Count label={say('removals.headline.forYou')} value={totals.waiting} className={totals.waiting > 0 ? '[&>span:first-of-type]:text-primary' : undefined} />
              <Count label={say('removals.headline.carriedOut')} value={totals.carried_out} />
              <Count label={say('removals.headline.unfinished')} value={totals.failed} className={totals.failed > 0 ? '[&>span:first-of-type]:text-danger' : undefined} />
            </div>
            {totals.waiting > 0 && <p className="text-caption text-ink-secondary">{say('removals.headline.forYouHelp')}</p>}
          </section>

          <RequestsTable
            requests={orderRemovals(board.requests ?? [])}
            mayDecide={mayDecide}
            onOpen={setDetail}
            onApprove={setApprove}
            onRefuse={setRefuse}
            onTakeBack={setTakeBack}
            onRetry={retry}
          />
        </>
      )}

      <RequestDialog open={asking} initialClips={clip ?? ''} onClose={() => setAsking(false)} onAsked={(card) => { take(card); setAsking(false); }} />

      <DetailDialog request={detail} onClose={() => setDetail(null)} />

      <DecideDialog
        open={Boolean(decided)}
        title={decided ? say(`removals.${approve ? 'approveDialog' : refuse ? 'refuseDialog' : 'takeBackDialog'}.title`, { code: decided.code }) : ''}
        lead={decided ? (approve ? say(approve.clips === 1 ? 'removals.approveDialog.leadOne' : 'removals.approveDialog.lead', { n: approve.clips }) : refuse ? say('removals.refuseDialog.lead') : say('removals.takeBackDialog.lead')) : ''}
        note={approve ? 'optional' : refuse ? 'required' : 'none'}
        sendLabel={approve ? say('removals.approveDialog.send') : refuse ? say('removals.refuseDialog.send') : say('removals.takeBackDialog.send')}
        sending={sending}
        refused={refused}
        onSend={(note) => (
          approve ? act(setApprove, () => protectionService.approve(approve.id, note), say('removals.approveDialog.done', { code: approve.code }))
            : refuse ? act(setRefuse, () => protectionService.refuse(refuse.id, note), say('removals.refuseDialog.done', { code: refuse.code }))
              : act(setTakeBack, () => protectionService.takeBack(takeBack.id), say('removals.takeBackDialog.done', { code: takeBack.code }))
        )}
        onCancel={() => {
          if (sending) return;

          setRefused('');
          setApprove(null);
          setRefuse(null);
          setTakeBack(null);
        }}
      />
    </div>
  );
}

/** The requests as a reader wants them: by standing, the open ones first; among the open ones what this administrator may approve first; then the newest */
export function orderRemovals(requests) {
  return [...requests].sort((a, b) => REMOVAL_STATES.indexOf(a.state) - REMOVAL_STATES.indexOf(b.state) || Number(Boolean(b.may_approve)) - Number(Boolean(a.may_approve)) || b.id - a.id);
}

/** What is still elsewhere for a request, in words */
export function leftWords(row) {
  const parts = [];

  if (row.left?.computers > 0) parts.push(row.left.computers === 1 ? say('removals.left.computer') : say('removals.left.computers', { n: formatCount(row.left.computers) }));
  if (row.left?.disks > 0) parts.push(row.left.disks === 1 ? say('removals.left.disk') : say('removals.left.disks', { n: formatCount(row.left.disks) }));

  return parts.length > 0 ? parts.join(' · ') : (['done', 'refused', 'cancelled'].includes(row.state) ? say('removals.left.none') : '—');
}

/** Every request, the open ones first: who asked, what became of the clips, what is left elsewhere, and what an administrator may do */
export function RequestsTable({ requests, mayDecide, onOpen, onApprove, onRefuse, onTakeBack, onRetry }) {
  const columns = [
    // The code opens the request; under it, who asked
    { key: 'code', header: say('removals.table.code'), width: 'w-36', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <Button size="sm" variant="quiet" className="-ml-2 justify-start px-2 font-semibold" onClick={() => onOpen(row)}>{row.code}</Button>
        <span className="truncate pl-0.5 text-caption text-ink-secondary">{say('removals.table.by', { name: row.requested_by?.name ?? '—' })}</span>
      </span>
    ) },
    { key: 'meeting', header: say('removals.table.meeting'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold text-ink">{row.event ? row.event.name : say('removals.table.several')}</span>
        <span className="max-w-[18rem] truncate text-caption text-ink-secondary" title={row.reason}>{row.reason}</span>
      </span>
    ) },
    { key: 'clips', header: say('removals.table.clips'), align: 'end', compact: true, render: (row) => <span className="tabular whitespace-nowrap"><span className="font-semibold text-ink">{formatCount(row.clips)}</span><span className="text-ink-secondary"> · {formatBytes(row.bytes)}</span></span> },
    { key: 'state', header: say('removals.table.standing'), width: 'w-44', render: (row) => <StatusPill tone={removalTone[row.state] ?? 'neutral'}>{say(`removals.states.${row.state}`)}</StatusPill> },
    { key: 'left', header: say('removals.table.left'), width: 'w-40', render: (row) => <span className="whitespace-nowrap text-ink-secondary">{leftWords(row)}</span> },
    { key: 'actions', header: say('removals.table.actions'), render: (row) => (
      <span className="flex flex-nowrap items-center gap-1 whitespace-nowrap">
        {mayDecide && row.may_refuse && <Button size="sm" variant="quiet" onClick={() => onRefuse(row)}>{say('removals.table.refuse')}</Button>}
        {mayDecide && row.may_cancel && <Button size="sm" variant="quiet" onClick={() => onTakeBack(row)}>{say('removals.table.takeBack')}</Button>}
        {mayDecide && row.may_approve && <Button size="sm" onClick={() => onApprove(row)}>{say('removals.table.approve')}</Button>}
        {mayDecide && row.may_retry && <Button size="sm" variant="secondary" onClick={() => onRetry(row)}>{say('removals.table.retry')}</Button>}
      </span>
    ) },
  ];

  const empty = (
    <EmptyState icon={FileX2} title={say('removals.none.title')}>
      <p className="max-w-md text-caption text-ink-secondary">{say('removals.none.text')}</p>
    </EmptyState>
  );

  return <DataTable columns={columns} rows={requests} rowKey={(row) => String(row.id)} caption={say('removals.table.caption')} empty={empty} />;
}

/** An administrator asks that clips leave the server: the clips are read back before anything is asked */
function RequestDialog({ open, initialClips = '', onClose, onAsked }) {
  const [clips, setClips] = useState(initialClips);
  const [reason, setReason] = useState('');
  const [found, setFound] = useState(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  // Opened with a clip named by the address: it is read back at once, so that the person sees what they came for
  const checked = useRef(false);

  useEffect(() => {
    if (!open || checked.current || clipKeysOf(initialClips).length === 0) return;

    checked.current = true;
    void lookUp(initialClips);
  }, [open, initialClips]);

  const close = () => {
    if (sending) return;

    setClips('');
    setReason('');
    setFound(null);
    setError(null);
    onClose();
  };

  const lookUp = async (text) => {
    setChecking(true);
    setError(null);

    try {
      setFound((await protectionService.lookUp(clipKeysOf(text)))?.clips ?? []);
    } catch (caught) {
      setError(caught?.status != null ? caught.message : say('removals.loadFailed'));
    } finally {
      setChecking(false);
    }
  };

  const check = () => lookUp(clips);

  const wanted = (found ?? []).filter((one) => one.may_request).map((one) => one.media_id);
  const notTaken = (found ?? []).filter((one) => !one.may_request);
  const canSend = wanted.length > 0 && reason.trim().length >= 3;

  const send = async () => {
    setSending(true);
    setError(null);

    try {
      const answer = await protectionService.request(reason.trim(), wanted);

      if (answer?.refused?.length) setError(say('removals.requestDialog.notTaken', { list: answer.refused.map((one) => one.key).join(', ') }));
      onAsked(answer?.request ?? null);
    } catch (caught) {
      setError(caught?.status != null ? caught.message : say('removals.loadFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} title={say('removals.requestDialog.title')} onClose={close} width="max-w-2xl" actions={[
      { label: say('cancel'), variant: 'quiet', onClick: close },
      found === null
        ? { label: say('removals.requestDialog.check'), variant: 'primary', busy: checking, disabled: clipKeysOf(clips).length === 0, onClick: check }
        : { label: say('removals.requestDialog.send'), variant: 'primary', busyLabel: say('removals.requestDialog.sending'), busy: sending, disabled: !canSend, onClick: send },
    ]}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-ink-secondary">{say('removals.requestDialog.lead')}</p>
        <Field id="removal-clips" label={say('removals.requestDialog.clips')} help={say('removals.requestDialog.clipsHelp')}>
          {(input) => <TextArea {...input} rows={4} value={clips} onChange={(e) => { setClips(e.target.value); setFound(null); }} />}
        </Field>
        <Field id="removals.reason" label={say('removals.requestDialog.reason')} help={say('removals.requestDialog.reasonHelp')}>
          {(input) => <TextArea {...input} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>

        {error && <InlineNotice tone="danger">{error}</InlineNotice>}

        {found !== null && (found.length === 0 ? <InlineNotice tone="warning">{say('removals.requestDialog.none')}</InlineNotice> : (
          <div className="flex flex-col gap-2">
            <p className="text-label font-semibold text-ink">{wanted.length === 1 ? say('removals.requestDialog.mayOne') : say('removals.requestDialog.may', { n: formatCount(wanted.length) })}</p>
            <ul className="flex flex-col divide-y divide-line rounded-card border border-line">
              {found.map((one) => (
                <li key={one.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-semibold text-ink">{one.filename ?? one.key}</span>
                    <span className="truncate text-caption text-ink-secondary">{one.media_id ?? one.key}{one.event ? ` · ${one.event.name}` : ''}{one.editor ? ` · ${one.editor.name}` : ''}{one.bytes != null ? ` · ${formatBytes(one.bytes)}` : ''}</span>
                  </span>
                  {one.may_request
                    ? <StatusPill tone="success">{say('removals.requestDialog.can')}</StatusPill>
                    : <StatusPill tone={one.why === 'not_found' ? 'neutral' : 'warning'}>{say(`removals.requestDialog.why.${one.why}`)}</StatusPill>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

/** One request as it stands: who decided and when, their word, what became of each clip, and the disks that still hold copies */
function DetailDialog({ request, onClose }) {
  const items = request?.items ?? [];
  const disks = request?.disks ?? [];
  const who = request ? (request.state === 'refused' ? 'refusedBy' : request.state === 'cancelled' ? 'takenBy' : 'approvedBy') : 'approvedBy';

  const columns = [
    { key: 'clip', header: say('removals.detail.clip'), width: 'w-56', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold text-ink">{row.filename ?? row.media_id}</span>
        <span className="truncate text-caption text-ink-secondary">{row.media_id}{row.bytes != null ? ` · ${formatBytes(row.bytes)}` : ''}</span>
      </span>
    ) },
    { key: 'editor', header: say('removals.detail.editor'), render: (row) => <span className="whitespace-nowrap">{row.editor ?? '—'}</span> },
    { key: 'state', header: say('removals.detail.state'), render: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusPill tone={row.state === 'removed' || row.state === 'already_gone' ? 'success' : row.state === 'failed' ? 'danger' : 'neutral'}>{say(`removals.detail.itemStates.${row.state}`)}</StatusPill>
        {row.state === 'failed' && row.error && <span className="max-w-xs truncate text-caption text-danger" title={row.error}>{row.error}</span>}
      </span>
    ) },
    { key: 'on_computer', header: say('removals.detail.onComputer'), align: 'end', compact: true, render: (row) => <span className="tabular">{formatCount(row.on_computer ?? 0)}</span> },
  ];

  return (
    <Dialog open={Boolean(request)} title={request?.code ?? ''} onClose={onClose} width="max-w-3xl" actions={[{ label: say('close'), variant: 'quiet', onClick: onClose }]}>
      {request && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={removalTone[request.state] ?? 'neutral'}>{say(`removals.states.${request.state}`)}</StatusPill>
            <span className="text-caption text-ink-secondary">{request.event ? request.event.name : say('removals.table.several')}</span>
          </div>

          <p className="text-body text-ink"><span className="text-ink-secondary">{say('removals.detail.reason')}: </span>{request.reason}</p>

          <dl className="flex flex-col gap-1 text-caption text-ink-secondary">
            <dt>{say('removals.detail.askedBy', { name: request.requested_by?.name ?? '—', day: calendarDay(request.requested_at) })}</dt>
            {request.reviewed_by && <dt>{say(`removals.detail.${who}`, { name: request.reviewed_by.name, day: calendarDay(request.reviewed_at) })}</dt>}
            {request.review_note && <dt>{say('removals.detail.reviewNote')}: <span className="text-ink">{request.review_note}</span></dt>}
            {request.error && <dt className="text-danger">{say('removals.detail.error')}: {request.error}</dt>}
          </dl>

          <div className="flex flex-col gap-2">
            <h3 className="text-label font-semibold text-ink">{say('removals.detail.clips')}</h3>
            <DataTable columns={columns} rows={items} rowKey={(row) => String(row.media_id)} caption={say('removals.detail.caption', { code: request.code })} pageSize={10} />
          </div>

          {disks.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="text-label font-semibold text-ink">{say('removals.disks.title')}</h3>
              <p className="text-caption text-ink-secondary">{say('removals.disks.lead')}</p>
              <ul className="flex flex-col divide-y divide-line rounded-card border border-line">
                {disks.map((disk) => (
                  <li key={disk.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span className="flex flex-col gap-0.5">
                      <span className="font-semibold text-ink">{disk.label}</span>
                      <span className="text-caption text-ink-secondary">{say('removals.disks.erasedOf', { erased: formatCount(disk.erased ?? 0), n: formatCount(disk.copies ?? 0) })}</span>
                    </span>
                    <StatusPill tone={disk.state === 'in_service' ? 'primary' : disk.state === 'lost' ? 'warning' : 'neutral'}>{say(`removals.disks.${disk.state}`)}</StatusPill>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** An administrator's decision about one request, asked for in a dialog: the title says the step, the button names it */
function DecideDialog({ open, title, lead, note, sendLabel, sending, refused, onSend, onCancel }) {
  const [why, setWhy] = useState('');

  return (
    <Dialog open={open} title={title} onClose={onCancel} actions={[
      { label: say('cancel'), variant: 'quiet', onClick: onCancel },
      { label: sendLabel, variant: 'primary', busy: sending, disabled: note === 'required' && why.trim().length < 2, onClick: () => onSend(note === 'none' ? undefined : why.trim()) },
    ]}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{lead}</p>
        {note !== 'none' && (
          <Field id="decide-note" label={say(note === 'required' ? 'removals.refuseDialog.note' : 'removals.approveDialog.note')} help={note === 'optional' ? say('removals.approveDialog.noteHelp') : undefined}>
            {(input) => <TextArea {...input} rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />}
          </Field>
        )}
        {refused && <InlineNotice tone="danger">{refused}</InlineNotice>}
      </div>
    </Dialog>
  );
}
