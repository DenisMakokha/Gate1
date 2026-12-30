import React, { useCallback, useEffect, useId, useState } from 'react';
import { CalendarOff, RefreshCw } from 'lucide-react';
import { dashboardService, shiftService } from '../../services/api';
import { Button, EmptyState, InlineNotice, Loading, Progress, Skeleton, StatusPill, absoluteTime, relativeTime, useToast } from '../../ui';
import { Numbers, numbers } from '../Numbers';
import { useAnswer } from '../useAnswer';
import { alertsOf, computerOf, dayLabel, hoursOf, say, shiftsOf, waitingOf, withGroup } from './shared';

const REFRESH_MS = 30000;
const SEVERITY_TONE = { critical: 'danger', high: 'warning', medium: 'primary', low: 'neutral' };
const CARD = 'rounded-card border border-line bg-surface p-4 flex flex-col gap-3';

/** What a word is for a kind the words may not know; the server's own name stands in then */
const wordOf = (path, fallback) => { const word = say(path); return word.includes('.') ? fallback : word; };

/** The card in the person's computer, and when it may be cleared */
function CardInHand({ card }) {
  const id = useId();

  return (
    <section className={CARD} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-title text-ink">{say('card.title')}</h2>
      {card ? (
        <>
          <p className="text-body text-ink">{say('card.inHand', { label: card.label, minutes: card.minutes })}</p>
          {card.overdue && (
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone="warning">{say('card.overdue')}</StatusPill>
              <span className="text-caption text-ink-secondary">{say('card.overdueSentence')}</span>
            </div>
          )}
          <p className="text-caption text-ink-secondary">{say('card.clearWhen')}</p>
        </>
      ) : <p className="text-body text-ink-secondary">{say('card.none')}</p>}
    </section>
  );
}

/** The person's shifts, with the one step each asks for: arriving, or leaving */
function MyShift({ shifts, failed, acting, refused, onAct, onRetry }) {
  const id = useId();
  const { active, scheduled, next, over, others, any } = shifts;

  return (
    <section className={CARD} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-title text-ink">{say('shift.title')}</h2>
      {failed ? (
        <InlineNotice tone="danger" action={<Button size="sm" variant="quiet" onClick={onRetry}>{say('retry')}</Button>}>{say('shiftsFailed')}</InlineNotice>
      ) : (
        <>
          {active && (
            <>
              <p className="text-body text-ink">{say('shift.onNow', { end: active.end_time, with: withGroup(active) })}</p>
              <div><Button variant="primary" size="sm" busy={acting === 'leave'} busyLabel={say('shift.marking')} onClick={() => onAct(active, false)}>{say('shift.leave')}</Button></div>
            </>
          )}
          {!active && scheduled && (
            <>
              <p className="text-body text-ink">{scheduled.is_starting_soon ? say('shift.startingSoon', { start: scheduled.start_time, with: withGroup(scheduled) }) : say('shift.laterToday', { hours: hoursOf(scheduled), with: withGroup(scheduled) })}</p>
              <div><Button variant="primary" size="sm" busy={acting === 'arrive'} busyLabel={say('shift.marking')} onClick={() => onAct(scheduled, true)}>{say('shift.arrive')}</Button></div>
            </>
          )}
          {over.map((one) => (
            <p key={one.id} className={cxOf(one.status)}>{say(one.status === 'completed' ? 'shift.doneToday' : `shift.${one.status}`, { hours: hoursOf(one), with: withGroup(one) })}</p>
          ))}
          {next && <p className="text-body text-ink-secondary">{say('shift.next', { day: dayLabel(next.shift_date), hours: hoursOf(next), with: withGroup(next) })}</p>}
          {others.map((one) => (
            <p key={one.id} className="text-caption text-ink-secondary">{say('shift.other', { day: dayLabel(one.shift_date), hours: hoursOf(one), with: withGroup(one) })}</p>
          ))}
          {!any && <p className="text-body text-ink-secondary">{say('shift.none')}</p>}
          {refused && <InlineNotice tone="warning">{say('shift.refused')}</InlineNotice>}
        </>
      )}
    </section>
  );
}

/** A shift of today already over is said quietly; one missed is said plainly */
const cxOf = (status) => (status === 'missed' ? 'text-body text-warning' : 'text-body text-ink-secondary');

/**
 * My day: the editor's Home (08, section 3: the dashboard for editors is one page, their own
 * numbers and their issues). The numbers are the board's, counted by the server exactly as the
 * leader sees them, so what a leader says and what the editor sees agree. What asks for them is
 * said in words, with what to do about it; then their card, their shift (arriving and leaving from
 * here), their computer, the issues open on their clips and the close-out. Nothing on the page
 * compares one person with another. Until 30 December 2026 an editor's Home was the role dashboard
 * of the old Home page, which counted the day's clips as "indexed" and showed the meeting's work
 * flow; no page let an editor arrive at or leave their shift.
 */
export default function MyDay() {
  const toast = useToast();
  const loadDay = useCallback(() => dashboardService.getMyDay(), []);
  const loadShifts = useCallback(() => shiftService.myShifts(), []);
  const { answer: day, loading, failed, read } = useAnswer(loadDay);
  const { answer: shiftsAnswer, failed: shiftsFailed, read: readShifts } = useAnswer(loadShifts);
  const [acting, setActing] = useState(null);
  const [refused, setRefused] = useState(false);

  // Read again every half minute, and whenever the page is come back to: the numbers never sit still on a stale screen
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      void read({ quiet: true });
      void readShifts({ quiet: true });
    };

    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read, readShifts]);

  const counts = day?.counts ?? {};
  const alerts = alertsOf(day);
  const computer = computerOf(day);
  const shifts = shiftsOf(shiftsAnswer);
  const issues = day?.issues ?? [];
  const closeout = day?.closeout ?? null;
  const named = (counts.renamed ?? 0) + (counts.discarded ?? 0);
  const decided = named + (counts.undecided ?? 0);

  const act = async (shift, arrive) => {
    setActing(arrive ? 'arrive' : 'leave');
    setRefused(false);

    try {
      if (arrive) await shiftService.checkIn(shift.id);
      else await shiftService.checkOut(shift.id);

      toast.show(say(arrive ? 'shift.arrived' : 'shift.left'));
      await readShifts({ quiet: true });
    } catch {
      setRefused(true);
    } finally {
      setActing(null);
    }
  };

  const readAgain = () => { void read(); void readShifts(); };

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <Loading><Skeleton kind="card" /></Loading>
      </div>
    );
  }

  if (failed) {
    return (
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{say('retry')}</Button>}>{say('loadFailed')}</InlineNotice>
      </div>
    );
  }

  if (!day?.meeting) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <EmptyState icon={CalendarOff} title={say('noMeeting.title')}>{say('noMeeting.text')}</EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead', { name: day.meeting.name })}</p>
      </header>

      <div className="flex flex-col gap-3">
        <Numbers label={say('numbers')} items={numbers([
          [say('loaded'), counts.loaded],
          [say('renamed'), counts.renamed],
          [say('undecided'), counts.undecided, 0, 'warning'],
          [say('onNas'), counts.on_nas],
        ])}
        />
        <div className="flex flex-col gap-1">
          <p className="text-caption text-ink-secondary">{say('numbersLead')}</p>
          {decided === 0
            ? <p className="text-caption text-ink-secondary">{say('decidedNone')}</p>
            : (
              <>
                <Progress value={named} max={decided} label={counts.undecided > 0 ? say('decided', { named, decided }) : say('decidedDone')} show="none" tone={counts.undecided > 0 ? 'primary' : 'success'} />
              </>
            )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="flex flex-col gap-3 lg:col-span-2" aria-label={say('act.title')}>
          <div className="flex flex-col gap-1">
            <h2 className="text-title text-ink">{say('act.title')}</h2>
            <p className="text-body text-ink-secondary">{alerts.length === 0 ? '' : alerts.length === 1 ? say('act.one') : say('act.many', { count: alerts.length })}</p>
          </div>
          {alerts.length === 0
            ? <div className={`${CARD} gap-0`}><p className="text-body text-ink">{say('act.none')}</p></div>
            : (
              <ul className="flex flex-col gap-2">
                {alerts.map((alert) => (
                  <li key={alert.key} className={alert.tone === 'danger' ? 'flex flex-col gap-1 rounded-card border border-danger bg-danger-soft px-4 py-3' : 'flex flex-col gap-1 rounded-card border border-line bg-surface px-4 py-3'}>
                    <div className="flex flex-wrap items-center gap-2">
                      {alert.tone !== 'neutral' && <StatusPill tone={alert.tone}>{say(alert.tone === 'danger' ? 'act.now' : 'act.look')}</StatusPill>}
                      <span className="font-medium text-ink">{alert.name}</span>
                    </div>
                    <p className="text-body text-ink">{alert.sentence}</p>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <div className="flex flex-col gap-6">
          <CardInHand card={day.card} />
          <MyShift shifts={shifts} failed={shiftsFailed} acting={acting} refused={refused} onAct={act} onRetry={() => void readShifts()} />
          <section className={CARD} aria-label={say('computer.title')}>
            <h2 className="text-title text-ink">{say('computer.title')}</h2>
            <p className="text-body text-ink">{computer.standing}</p>
            {computer.disk && <p className="text-caption text-ink-secondary">{computer.disk}</p>}
          </section>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className={CARD} aria-label={say('issues.title')}>
          <div className="flex flex-col gap-1">
            <h2 className="text-title text-ink">{say('issues.title')}</h2>
            <p className="text-caption text-ink-secondary">{say('issues.lead')}</p>
          </div>
          {issues.length === 0
            ? <p className="text-body text-ink-secondary">{say('issues.none')}</p>
            : (
              <ul className="flex flex-col gap-2">
                {issues.map((issue) => (
                  <li key={issue.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-line bg-canvas px-3 py-2">
                    <span className="min-w-0 flex-1 break-words text-body text-ink">{issue.file || issue.issue_id}</span>
                    <span className="text-caption text-ink-secondary">{wordOf(`issues.types.${issue.type}`, issue.type)}</span>
                    <span className="text-caption text-ink-secondary">{say('issues.raisedAt', { when: relativeTime(issue.created_at) })}</span>
                    <StatusPill tone={SEVERITY_TONE[issue.severity] ?? 'neutral'}>{wordOf(`issues.severity.${issue.severity}`, issue.severity)}</StatusPill>
                    <span className="text-caption text-ink-secondary">{wordOf(`issues.status.${issue.status}`, issue.status)}</span>
                  </li>
                ))}
              </ul>
            )}
        </section>

        <section className={CARD} aria-label={say('closeout.title')}>
          <h2 className="text-title text-ink">{say('closeout.title')}</h2>
          {closeout && (
            <>
              <p className="text-body text-ink">{say(`closeout.${closeout.state}`)}</p>
              {['open', 'in_progress', 'ready'].includes(closeout.state) && (
                <>
                  <p className="text-body text-ink-secondary">{say(`closeout.signoff.${closeout.signoff ?? 'none'}`)}</p>
                  {waitingOf(closeout).map((line) => <p key={line} className="text-body text-ink-secondary">{line}</p>)}
                  {waitingOf(closeout).length === 0 && <p className="text-body text-ink-secondary">{say(counts.loaded > 0 ? 'closeout.waitingClean' : 'closeout.waitingNothing')}</p>}
                  <p className="text-caption text-ink-secondary">{say('closeout.standing')}</p>
                </>
              )}
            </>
          )}
        </section>
      </div>

      {/* The button stays on the left: the kit's toasts sit at the bottom right and must not cover a control */}
      <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p className="text-caption text-ink-secondary">{day.updated_at && say('trueAt', { when: absoluteTime(day.updated_at) })}</p>
          <Button variant="quiet" size="sm" icon={RefreshCw} onClick={readAgain}>{say('readAgain')}</Button>
        </div>
        <p className="text-caption text-ink-secondary">{say('live')}</p>
      </footer>
    </div>
  );
}
