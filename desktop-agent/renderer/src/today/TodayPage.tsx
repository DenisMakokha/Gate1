import React, { useEffect, useState } from 'react';
import { Check, Clapperboard, MemoryStick } from 'lucide-react';
import { Button, Count, Dialog, EmptyState, InlineNotice, Progress, Skeleton, StatusPill, TextInput, cx } from '@gate1/ui';
import { t } from '../messages';
import { fileName, formatBytes, formatDuration, formatRate, timeLeft } from './format';
import { cameraNumberIn, type Blocked, type ClearCheck, type ClearFile, type ClearResult, type Drive, type IngestView, type Plan, type Seen } from './types';
import { blockedText, useToday } from './useToday';
import type { Note, OwnCounts } from './types';

/**
 * Today (docs/upgrade/08-design-system-and-ux.md, section 8.2): the card popup, the copy's
 * progress, the clear prompt, and the person's own numbers. The one thing due now is the
 * primary button; when nothing is due, the screen says so.
 */
type Today = ReturnType<typeof useToday>;

type Props = {
  today: Today;
  meeting: string | null;
  /** The clips on this computer still waiting for a name, as last known */
  undecided?: number;
  /** Who counted them: the server, or this computer because the server is away */
  undecidedKnownBy?: string | null;
  /** The person's own numbers as the server counts them (05, section 3.6); nothing until the server has said */
  own?: OwnCounts | null;
  /** What the server has told this person, kept here until dismissed (05, section 5) */
  notes?: Note[];
  onNoteDismiss?: (id: number) => void;
  onStartTagging?: () => void;
  /** What the backup disk at this desk asks of this person, when anything does (04, section 16); the way to Sync, where it is done */
  backupNotice?: { tone: 'warning' | 'primary'; text: string } | null;
  onGoSync?: () => void;
  /** What the cleanup of this computer has to say, when anything does (04, section 17) */
  cleanupNotice?: { tone: 'warning' | 'primary'; text: string } | null;
};

export function TodayPage({ today, meeting, undecided = 0, undecidedKnownBy = null, own = null, notes = [], onNoteDismiss, onStartTagging, backupNotice = null, onGoSync, cleanupNotice = null }: Props) {
  const live = today.ingest && today.ingest.state !== 'done' ? today.ingest : null;
  const session = today.ingest?.state === 'done' ? today.ingest : null;
  const sessionCard = today.cards.find((here) => here.drive.mountPoint === session?.mountPoint)?.card ?? null;
  // A copy that ended cleanly keeps its card's panel: the way back to the camera is said there,
  // unless the card has been cleared since, when the card says that for itself. One that was
  // stopped leaves the card its own panel, since the copy can start over
  const finished = session?.outcome?.kind === 'finished' && sessionCard?.card_status !== 'cleared' ? session : null;
  const over = session && session.outcome?.kind !== 'finished' ? session : null;
  const shown = live?.mountPoint ?? finished?.mountPoint ?? null;
  const others = today.cards.filter((here) => here.drive.mountPoint !== shown);
  const unreadable = today.unreadable && !others.some((here) => here.drive.mountPoint === today.unreadable!.drive.mountPoint) ? today.unreadable : null;
  const verified = today.ingest?.outcome?.kind === 'finished' ? today.ingest.outcome.verified : today.ingest?.filesVerified ?? 0;
  const failed = today.ingest?.outcome?.kind === 'finished' ? today.ingest.outcome.failed.length : today.ingest?.filesFailed ?? 0;
  // The card in the computer comes first: its copy, its name, its way back to the camera. Naming clips is the next thing to do when none of that waits
  const taggingDue = onStartTagging !== undefined && undecided > 0;
  const anything = live || finished || over || others.length > 0 || unreadable || today.cleared;

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-0.5">
        <h1 className="text-title text-ink">{t('today.title')}</h1>
        {meeting && <span className="text-caption text-ink-secondary">{t('today.meeting', { name: meeting })}</span>}
      </header>

      <section aria-label={t('today.numbers.verified')} className="grid grid-cols-2 gap-2">
        <Count label={t('today.numbers.onThisComputer')} value={today.held} className="rounded-control border border-line bg-surface p-3" />
        <Count label={t('today.numbers.verified')} value={verified} className="rounded-control border border-line bg-surface p-3" />
        <Count label={t('today.numbers.notCopied')} value={failed} className="rounded-control border border-line bg-surface p-3" />
        <Count label={t('today.numbers.waiting')} value={today.waiting} className={cx('rounded-control border border-line bg-surface p-3', today.waiting > 0 && 'border-warning')} />
      </section>
      {today.waiting > 0 && <p className="-mt-2 text-caption text-ink-secondary">{t('today.numbers.waitingHelp', { n: today.waiting })}</p>}

      {/* The backup disk at this desk, when it asks something: its code on Sync, or that it is not the usual one (04, section 16) */}
      {backupNotice && (
        <InlineNotice role="status" tone={backupNotice.tone} action={onGoSync && backupNotice.tone === 'primary' ? <Button size="sm" variant="quiet" onClick={onGoSync}>{t('backup.today.goSync')}</Button> : undefined}>
          {backupNotice.text}
        </InlineNotice>
      )}

      {/* The cleanup of this computer after its meeting closed: what is in the trash, what was removed, what went wrong (04, section 17) */}
      {cleanupNotice && <InlineNotice role="status" tone={cleanupNotice.tone}>{cleanupNotice.text}</InlineNotice>}

      {/* The close-out of the meeting as it asks something of this person (05, section 6) */}
      {own?.closeout && <CloseoutBanner closeout={own.closeout} onStartTagging={own.closeout.undecided > 0 && onStartTagging ? onStartTagging : undefined} />}

      {/* What the server has told this person, newest last: said until dismissed */}
      {notes.length > 0 && (
        <div className="flex flex-col gap-2" aria-live="polite">
          {notes.map((note) => (
            <InlineNotice
              key={note.id}
              role="status"
              tone={note.severity === 'critical' ? 'danger' : note.severity === 'warning' ? 'warning' : 'primary'}
              action={(
                <>
                  {undecided > 0 && onStartTagging && <Button size="sm" variant="quiet" onClick={onStartTagging}>{t('today.note.goName')}</Button>}
                  {onNoteDismiss && <Button size="sm" variant="quiet" onClick={() => onNoteDismiss(note.id)}>{t('today.note.dismiss')}</Button>}
                </>
              )}
            >
              <span className="font-semibold">{note.type === 'nudge' ? t('today.note.nudge') : note.severity === 'critical' ? t('today.note.critical') : note.title}</span>
              {note.body ? ` — ${note.body}` : ''}
            </InlineNotice>
          ))}
        </div>
      )}

      {/* The person's own numbers for the meeting, as the server counts them (05, section 3.6) */}
      {own && (
        <section aria-label={own.event.name ? t('today.own.titleCode', { name: own.event.name }) : t('today.own.title')} className="flex flex-col gap-2">
          <h2 className="text-label text-ink">{own.event.name ? t('today.own.titleCode', { name: own.event.name }) : t('today.own.title')}</h2>
          <div className="grid grid-cols-2 gap-2">
            <Count label={t('today.own.loaded')} value={own.counts.loaded} className="rounded-control border border-line bg-surface p-3" />
            <Count label={t('today.own.renamed')} value={own.counts.renamed} className="rounded-control border border-line bg-surface p-3" />
            <Count label={t('today.own.undecided')} value={own.counts.undecided} className={cx('rounded-control border border-line bg-surface p-3', own.counts.undecided > 0 && 'border-warning')} />
            <Count label={t('today.own.onNas')} value={own.counts.on_nas} className="rounded-control border border-line bg-surface p-3" />
          </div>
          <p className="text-caption text-ink-secondary">{t('today.own.help')}</p>
        </section>
      )}

      {today.notice && (
        <InlineNotice role="status" tone={today.notice.tone} action={<Button size="sm" variant="quiet" onClick={today.dismissNotice}>{t('today.card.dismiss')}</Button>}>
          {today.notice.text}
        </InlineNotice>
      )}

      {today.cleared && <ClearedPanel result={today.cleared} onDismiss={today.dismissCleared} />}

      {live && <SessionPanel view={live} label={today.cards.find((here) => here.drive.mountPoint === live.mountPoint)?.card?.label ?? live.cardLabel} today={today} />}

      {over && (
        <Panel title={over.outcome?.kind === 'cancelled' ? t('today.card.stopped') : t('today.card.endedElsewhere')}>
          {over.outcome?.kind === 'cancelled' && <p className="text-caption text-ink-secondary">{t('today.card.stoppedText', { verified: over.outcome.verified })}</p>}
        </Panel>
      )}

      {!live && finished && (
        <OutcomePanel
          view={finished}
          card={today.cards.find((here) => here.drive.mountPoint === finished.mountPoint) ?? null}
          answer={today.clear[finished.mountPoint]}
          clearing={today.clearing?.mountPoint === finished.mountPoint ? today.clearing : null}
          busy={today.busy}
          onCheck={() => { void today.checkClear(finished.mountPoint); }}
          onClear={() => { void today.clearCard(finished.mountPoint); }}
        />
      )}

      {others.map((here) => (
        <CardPanel
          key={here.drive.mountPoint}
          seen={here}
          plan={today.plans[here.drive.mountPoint]}
          answer={today.clear[here.drive.mountPoint]}
          clearing={today.clearing?.mountPoint === here.drive.mountPoint ? today.clearing : null}
          busy={today.busy}
          today={today}
        />
      ))}

      {unreadable && (
        <Panel title={t('today.card.unreadable')}>
          <p className="text-caption text-ink-secondary">{t('today.card.unreadableText', { label: unreadable.drive.label })}</p>
        </Panel>
      )}

      {today.notCard && <NotCardPanel drive={today.notCard} today={today} />}

      {taggingDue && <TaggingPanel n={undecided} knownBy={undecidedKnownBy} cardFirst={cardWorkDue(today)} onStart={onStartTagging} />}

      {!anything && !taggingDue && (
        <EmptyState icon={MemoryStick} title={t('today.caughtUp.title')} className="rounded-control border border-line bg-surface">
          {t('today.caughtUp.text')}
        </EmptyState>
      )}
    </div>
  );
}

/** Whether a card asks for something now: its name, its copy started or gone on, or its way back to the camera */
export function cardWorkDue(today: Today): boolean {
  if (today.ingest && today.ingest.state !== 'done') return true;

  return today.cards.some((here) => {
    if (here.answer.status === 'unknown' || here.answer.status === 'relink_suggested') return true;
    if (here.answer.status !== 'known') return false;

    const plan = today.plans[here.drive.mountPoint];

    // A copied card asks to be cleared when the server allows it; one with clips asks for the copy
    return here.answer.card.card_status === 'copied'
      ? today.clear[here.drive.mountPoint]?.ok === true
      : plan !== null && plan !== undefined && plan !== 'reading' && plan.files > 0;
  });
}

/**
 * The close-out of the meeting as this person's part of it (05, section 6): what is still asked of
 * them, with the way to do it, or that nothing is. Said until the meeting is closed.
 */
function CloseoutBanner({ closeout, onStartTagging }: { closeout: NonNullable<OwnCounts['closeout']>; onStartTagging?: () => void }) {
  if (closeout.state === 'not_started' || closeout.state === 'closed') {
    return closeout.state === 'closed'
      ? <InlineNotice role="status" tone="primary"><span className="font-semibold">{t('today.closeout.closed.title')}</span> — {t('today.closeout.closed.text')}</InlineNotice>
      : null;
  }

  if (closeout.signoff === 'open') {
    return (
      <InlineNotice role="status" tone="warning" action={onStartTagging ? <Button size="sm" variant="quiet" onClick={onStartTagging}>{t('today.closeout.open.goName')}</Button> : undefined}>
        <span className="font-semibold">{t('today.closeout.open.title')}</span>
        {' — '}
        {t('today.closeout.open.text', { n: closeout.undecided, sync: closeout.sync_pending })}
      </InlineNotice>
    );
  }

  const signoff = closeout.signoff === 'signed_off' || closeout.signoff === 'exempt' ? closeout.signoff : 'ready';

  return (
    <InlineNotice role="status" tone="success">
      <span className="font-semibold">{t(`today.closeout.${signoff}.title`)}</span> — {t(`today.closeout.${signoff}.text`)}
    </InlineNotice>
  );
}

/**
 * A disk is in that this computer cannot tell for a camera's card: said, with the way to copy it all the
 * same and the way to say it is not one. Until 31 December 2026 such a disk was dropped without a word.
 */
function NotCardPanel({ drive, today }: { drive: Drive; today: Today }) {
  return (
    <Panel title={t('today.card.notCardTitle')}>
      <p className="text-body text-ink">{t('today.card.notCard', { label: drive.label || drive.mountPoint })}</p>
      <p className="text-caption text-ink-secondary">{t('today.card.notCardHelp')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => { void today.copyAnyway(drive.mountPoint); }}>{t('today.card.copyAnyway')}</Button>
        <Button variant="quiet" onClick={today.dismissNotCard}>{t('today.card.notNow')}</Button>
      </div>
    </Panel>
  );
}

/** Clips copied and verified, waiting for their names: the way into the tagging screen (04, section 7). */
export function TaggingPanel({ n, knownBy, cardFirst, onStart }: { n: number; knownBy: string | null; cardFirst: boolean; onStart: () => void }) {
  return (
    <Panel
      title={t('today.tagging.title', { n })}
      aside={<span className="rounded-pill bg-primary-soft px-2 py-0.5 text-caption font-semibold tabular text-primary" aria-hidden="true">{n}</span>}
    >
      <p className="text-caption text-ink-secondary">{t('today.tagging.text')}</p>
      {knownBy === 'this-computer' && <p className="text-caption text-ink-secondary">{t('today.tagging.fromThisComputer')}</p>}
      <div><Button variant={cardFirst ? 'secondary' : 'primary'} icon={Clapperboard} onClick={onStart}>{t('today.tagging.action')}</Button></div>
    </Panel>
  );
}

/** A card in the computer that no copy is under way on: what it holds, and the one thing to do. */
function CardPanel({ seen, plan, answer, clearing, busy, today }: { seen: Seen; plan: Plan | null | 'reading' | undefined; answer: ClearCheck | undefined; clearing: { done: number; total: number } | null; busy: Today['busy']; today: Today }) {
  const mountPoint = seen.drive.mountPoint;

  if (seen.answer.status === 'unanswered') {
    return (
      <Panel title={seen.sighting.label}>
        <InlineNotice tone="warning"><span title={seen.answer.message}>{t('today.naming.unreachable')}</span></InlineNotice>
        <div><Button variant="secondary" onClick={() => { void today.askAgain(mountPoint); }}>{t('today.card.tryAgain')}</Button></div>
      </Panel>
    );
  }

  if (seen.answer.status === 'unknown') return <NameCard seen={seen} busy={busy} onName={(label) => today.name(mountPoint, label)} />;

  if (seen.answer.status === 'relink_suggested') return <RelinkCard seen={seen} busy={busy} today={today} />;

  const card = seen.answer.card;
  const ready = ['copied', 'clear_ready'].includes(card.card_status);

  // A card ready for the camera is asked whether it may be cleared here, once, when nothing has said
  useEffect(() => {
    if (ready && answer === undefined) void today.checkClear(mountPoint);
  }, [ready, answer === undefined, mountPoint, today.checkClear]);

  if (card.card_status === 'cleared') {
    return (
      <Panel title={t('today.card.in', { label: card.label })} aside={<StatusPill tone="success">{t('today.card.status.cleared')}</StatusPill>}>
        <p className="text-caption text-ink-secondary">{t('today.card.clearedCard', { label: card.label })}</p>
      </Panel>
    );
  }

  return (
    <Panel title={t('today.card.in', { label: card.label })} aside={<StatusPill tone={ready ? 'success' : 'neutral'}>{t(`today.card.status.${card.card_status}`)}</StatusPill>}>
      {ready ? (
        clearing
          ? <Clearing label={card.label} done={clearing.done} total={clearing.total} />
          : answer === undefined
            ? <Skeleton kind="text" width="60%" />
            : answer.ok
              ? <ClearPrompt files={answer.files.length} label={card.label} busy={busy} onClear={() => { void today.clearCard(mountPoint); }} />
              : (
                <>
                  <p className="text-caption text-ink-secondary">{answer.reason === 'unknown-card' ? t('today.card.putBack', { label: card.label }) : answer.blocked?.length ? blockedText(answer.blocked) : answer.message}</p>
                  {answer.blocked?.length ? <BlockedFiles blocked={answer.blocked} /> : null}
                  <div><Button variant="secondary" onClick={() => { void today.checkClear(mountPoint); }}>{t('today.card.tryAgain')}</Button></div>
                </>
              )
      ) : plan === 'reading' || plan === undefined ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <span className="text-caption text-ink-secondary">{t('today.card.reading')}</span>
          <Skeleton kind="text" width="70%" />
        </div>
      ) : plan === null ? (
        <>
          <InlineNotice tone="warning">{t('today.card.refused.unreachable2')}</InlineNotice>
          <div><Button variant="secondary" onClick={() => { void today.askAgain(mountPoint); }}>{t('today.card.tryAgain')}</Button></div>
        </>
      ) : plan.files === 0 ? (
        <p className="text-caption text-ink-secondary">{t('today.card.nothing')}{plan.unreadable > 0 ? ` ${t('today.card.unreadableFiles', { n: plan.unreadable })}.` : ''}</p>
      ) : (
        <>
          <p className="text-body text-ink">{t('today.card.plan', { clips: plan.files, size: formatBytes(plan.bytes) })}</p>
          <p className="text-caption text-ink-secondary">{plan.estimateSeconds !== null ? t('today.card.estimate', { time: formatDuration(plan.estimateSeconds) ?? '' }) : t('today.card.noEstimate')}</p>
          {plan.unreadable > 0 && <p className="text-caption text-warning">{t('today.card.unreadableFiles', { n: plan.unreadable })}</p>}
          <div><Button variant="primary" disabled={busy !== null} onClick={() => { void today.start(mountPoint); }}>{busy === 'starting' ? t('today.card.starting') : t('today.card.copyAll')}</Button></div>
        </>
      )}
    </Panel>
  );
}

/** A card nobody has named: the name on its label, with the camera read from it. */
export function NameCard({ seen, busy, onName }: { seen: Seen; busy: Today['busy']; onName: (label: string) => Promise<void> }) {
  const [label, setLabel] = useState(seen.sighting.label);
  const camera = cameraNumberIn(label);

  return (
    <Panel title={t('today.naming.title')}>
      <p className="text-caption text-ink-secondary">{t('today.naming.text')}</p>
      <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (label.trim()) void onName(label.trim()); }}>
        <TextInput id={`name-${seen.drive.mountPoint}`} aria-label={t('today.naming.label')} value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t('today.naming.labelHelp')} />
        <span className="text-caption text-ink-secondary">{camera !== null ? t('today.naming.camera', { n: camera }) : t('today.naming.cameraNone')}</span>
        <div><Button type="submit" variant="primary" disabled={busy !== null || !label.trim()}>{busy === 'naming' ? t('today.naming.busy') : t('today.naming.submit')}</Button></div>
      </form>
    </Panel>
  );
}

/** A label the server knows, on a volume it does not: a card formatted in a camera, most likely. */
export function RelinkCard({ seen, busy, today }: { seen: Seen; busy: Today['busy']; today: Today }) {
  const [renaming, setRenaming] = useState(false);
  const label = seen.answer.status === 'relink_suggested' ? seen.answer.relink_candidate.label : '';

  if (renaming || !label) return <NameCard seen={seen} busy={busy} onName={(name) => today.name(seen.drive.mountPoint, name)} />;

  return (
    <Panel title={t('today.relink.title', { label })}>
      <p className="text-caption text-ink-secondary">{t('today.relink.text', { label })}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy !== null} onClick={() => { void today.relink(seen.drive.mountPoint); }}>{busy === 'relinking' ? t('today.relink.busy') : t('today.relink.yes', { label })}</Button>
        <Button variant="secondary" disabled={busy !== null} onClick={() => setRenaming(true)}>{t('today.relink.no')}</Button>
      </div>
    </Panel>
  );
}

/** A copy under way, or waiting: how far, how fast, how long, and the person's words. */
export function SessionPanel({ view, label, today }: { view: IngestView; label: string; today: Today }) {
  const rate = formatRate(view.rateBytesPerSecond);
  const left = timeLeft(view.bytesDone, view.bytesTotal, view.rateBytesPerSecond);

  if (view.state === 'finishing') {
    return (
      <Panel title={t('today.card.finishing')} aside={<StatusPill tone="success">{t('today.numbers.verified')}</StatusPill>}>
        <p className="text-caption text-ink-secondary">{t('today.card.finishingText')}</p>
        <Progress value={view.bytesDone} max={view.bytesTotal} show="none" tone="success" />
      </Panel>
    );
  }

  if (view.state === 'cancelling') {
    return (
      <Panel title={t('today.card.stopped')}>
        <p className="text-caption text-ink-secondary">{t('today.card.finishingText')}</p>
        <Progress value={view.bytesDone} max={view.bytesTotal} show="none" />
      </Panel>
    );
  }

  if (view.state === 'paused') {
    // Taken out, or stopped by a restart or the thread: it goes on by itself when the card is in
    const away = view.pausedReason !== 'person' && view.pausedReason !== 'no-room';
    const text = away
      ? t('today.card.takenOutText', { label, verified: view.filesVerified, files: view.files })
      : view.pausedReason === 'no-room' ? t('today.card.noRoom') : '';

    return (
      <Panel title={away ? t('today.card.takenOut', { label }) : t('today.card.paused')} aside={away ? <StatusPill tone="warning">{t('today.card.paused')}</StatusPill> : undefined}>
        <p className="text-caption text-ink-secondary">{text}</p>
        <Progress value={view.bytesDone} max={view.bytesTotal} label={t('today.card.verifiedOf', { verified: view.filesVerified, files: view.files })} of={t('today.card.sizeOf', { done: formatBytes(view.bytesDone), total: formatBytes(view.bytesTotal) })} />
        <div className="flex flex-wrap gap-2">
          {!away && <Button variant="primary" onClick={() => { void today.resume(view.mountPoint); }}>{t('today.card.goOn')}</Button>}
          <Button variant="quiet" onClick={() => { void today.cancel(); }}>{t('today.card.stop')}</Button>
        </div>
      </Panel>
    );
  }

  return (
    <Panel title={t('today.card.copying', { label })}>
      <Progress value={view.bytesDone} max={view.bytesTotal} label={t('today.card.verifiedOf', { verified: view.filesVerified, files: view.files })} of={t('today.card.sizeOf', { done: formatBytes(view.bytesDone), total: formatBytes(view.bytesTotal) })} />
      {view.current && <p className="truncate text-caption text-ink-secondary">{t('today.card.current', { file: fileName(view.current.path) })}</p>}
      <p className="text-caption tabular text-ink-secondary">
        {rate ? `${t('today.card.rate', { rate })}${left !== null ? ` · ${t('today.card.left', { time: formatDuration(left) ?? '' })}` : ''}` : t('today.card.noEstimate')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => { void today.pause(); }}>{t('today.card.pause')}</Button>
        <Button variant="quiet" onClick={() => { void today.cancel(); }}>{t('today.card.stop')}</Button>
      </div>
    </Panel>
  );
}

/** A copy that is over: its clean ending, then the card's way back to the camera, or what is still wrong. */
export function OutcomePanel({ view, card, answer, clearing, busy, onCheck, onClear }: { view: IngestView; card: Seen | null; answer: ClearCheck | undefined; clearing: { done: number; total: number } | null; busy: Today['busy']; onCheck: () => void; onClear: () => void }) {
  const outcome = view.outcome;
  const label = card?.card?.label ?? view.cardLabel;

  if (!outcome) return null;

  if (outcome.kind !== 'finished') return null;

  const whole = outcome.state === 'completed';
  // A card that may be cleared leads with that: the next thing due comes before what was done
  const mayClear = whole && !clearing && answer?.ok === true;
  // What is left to clear, when a clear kept a file: said as that, not as the way back to the camera
  const left = answer?.ok && answer.files.length < view.files ? answer.files.length : 0;
  const check = onCheck;

  useEffect(() => {
    if (whole && !clearing && answer === undefined && card) check();
  }, [whole, clearing, answer === undefined, Boolean(card), check]);

  return (
    <Panel
      title={<span className="flex items-center gap-2">{whole && <Check className="h-5 w-5 text-success" aria-hidden="true" />}{mayClear ? (left > 0 ? t('today.card.canClearSome', { label, n: left }) : t('today.card.canClear', { label })) : t(whole ? 'today.card.doneAll' : 'today.card.doneSome', { verified: outcome.verified, files: view.files })}</span>}
      aside={<StatusPill tone={whole ? 'success' : 'warning'}>{whole ? t('today.numbers.verified') : t('today.numbers.notCopied')}</StatusPill>}
    >
      {!mayClear && <p className="text-caption text-ink-secondary">{whole ? t('today.card.doneAllText') : t('today.card.doneSomeText', { failed: outcome.failed.length })}</p>}
      {!clearing && <Progress value={outcome.verified} max={view.files} show="none" tone={whole ? 'success' : 'primary'} />}

      {!whole && (
        <ul className="flex flex-col gap-1 text-caption text-ink-secondary">
          {outcome.failed.slice(0, 3).map((clip) => <li key={clip.media_id} className="truncate">{t('today.failedFile', { file: fileName(clip.path) })}</li>)}
        </ul>
      )}

      {whole && clearing && <Clearing label={label} done={clearing.done} total={clearing.total} />}

      {whole && !clearing && answer?.ok && <ClearPrompt files={answer.files.length} label={label} busy={busy} onClear={onClear} />}

      {whole && !clearing && answer && !answer.ok && (
        <>
          <p className="text-caption text-ink-secondary">{answer.reason === 'unknown-card' ? t('today.card.putBack', { label }) : answer.blocked?.length ? blockedText(answer.blocked) : answer.message}</p>
          {answer.blocked?.length ? <BlockedFiles blocked={answer.blocked} /> : null}
          <div><Button variant="secondary" onClick={onCheck}>{t('today.card.tryAgain')}</Button></div>
        </>
      )}
    </Panel>
  );
}

/** What stands in the way of clearing, file by file, the first three at most */
function BlockedFiles({ blocked }: { blocked: Blocked[] }) {
  return (
    <ul className="flex flex-col gap-1 text-caption text-ink-secondary">
      {blocked.slice(0, 3).map((clip) => {
        const key = `today.card.blocked.${clip.reason}`;

        return <li key={`${clip.media_id}-${clip.path ?? ''}`} className="truncate">{clip.path ? `${fileName(clip.path)} · ` : ''}{t(key) === key ? clip.reason : t(key)}</li>;
      })}
    </ul>
  );
}

function Clearing({ label, done, total }: { label: string; done: number; total: number }) {
  return (
    <>
      <p className="text-caption text-ink-secondary">{t('today.card.clearing', { label })}</p>
      <Progress value={done} max={total} show="percent" tone="success" />
    </>
  );
}

/** "You can now take SD-014 out." — the clean ending of a card (08, section 7, rule 3). */
export function ClearedPanel({ result, onDismiss }: { result: ClearResult; onDismiss?: () => void }) {
  const away = onDismiss ? <Button size="sm" variant="quiet" onClick={onDismiss}>{t('today.card.dismiss')}</Button> : undefined;

  if (result.kept.length === 0) {
    return (
      <InlineNotice role="status" tone="success" action={away}>
        <span className="flex flex-col gap-0.5">
          <strong className="text-body text-ink">{t('today.card.cleared', { label: result.card.label })}</strong>
          <span className="text-caption text-ink-secondary">{t('today.card.clearedText', { n: result.deleted.length })}</span>
        </span>
      </InlineNotice>
    );
  }

  return (
    <InlineNotice role="status" tone="warning" action={away}>
      <span className="flex flex-col gap-0.5">
        <strong className="text-body text-ink">{t('today.card.clearedSome', { label: result.card.label, n: result.kept.length })}</strong>
        <span className="text-caption text-ink-secondary">{t('today.card.clearedSomeText', { list: result.kept.map((kept) => fileName(kept.path)).join(', ') })}</span>
      </span>
    </InlineNotice>
  );
}

/** The question that clears a card, with the person's word as the button. */
export function ClearPrompt({ files, label, busy, onClear }: { files: number; label: string; busy: Today['busy']; onClear: () => void }) {
  const [asking, setAsking] = useState(false);

  return (
    <>
      <p className="text-caption text-ink-secondary">{t('today.card.canClearText')}</p>
      <div><Button variant="primary" disabled={busy !== null} onClick={() => setAsking(true)}>{t('today.card.clear')}</Button></div>
      <ClearDialog open={asking} files={files} label={label} onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onClear(); }} />
    </>
  );
}

function ClearDialog({ open, files, label, onCancel, onConfirm }: { open: boolean; files: number; label: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog
      open={open}
      title={t('today.card.clearTitle', { label })}
      onClose={onCancel}
      width="max-w-sm"
      actions={[
        { label: t('today.card.keep'), onClick: onCancel },
        { label: t('today.card.clear'), variant: 'primary', onClick: onConfirm },
      ]}
    >
      <p>{t('today.card.clearBody', { clips: files, label })}</p>
    </Dialog>
  );
}

export type { ClearFile };

/** A card on the screen: a surface with a title and, at times, a word at its side. */
function Panel({ title, aside, children }: { title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-body font-semibold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
