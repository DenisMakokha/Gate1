import React, { useCallback, useEffect, useState } from 'react';
import { CalendarOff, ClipboardCheck, ExternalLink, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { eventService, qualityControlService } from '../../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Progress, Select, Skeleton, absoluteTime, calendarDay, relativeTime } from '../../ui';
import { Bars } from '../Bars';
import { Numbers, numbers } from '../Numbers';
import { useAnswer } from '../useAnswer';
import { fieldsInWords, issuesByType, listInWords, say } from './shared';

const REFRESH_MS = 30000;
const CARD = 'flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6';

const Heading = ({ lead, children }) => (
  <div className="flex flex-col gap-1">
    <h2 className="text-title text-ink">{children}</h2>
    {lead && <p className="max-w-3xl text-body text-ink-secondary">{lead}</p>}
  </div>
);

const cell = (row, key, className = 'text-ink') => <span className={`tabular ${className}`}>{row[key] ?? 0}</span>;

/** The columns of a list of people: who, the named clips, those to look at, and the share complete as a bar */
const peopleColumns = (header, renderWho) => [
  { key: 'who', header, render: renderWho },
  { key: 'named', header: say('people.named'), align: 'end', compact: true, render: (row) => cell(row, 'named') },
  { key: 'problems', header: say('people.problems'), align: 'end', compact: true, render: (row) => cell(row, 'problems', row.problems > 0 ? 'text-warning' : 'text-ink') },
  {
    key: 'complete', header: say('people.complete'), width: 'w-40',
    render: (row) => (row.complete_percentage == null
      ? <span className="text-ink-muted">—</span>
      : <Progress value={Number(row.complete_percentage)} show="percent" tone={Number(row.complete_percentage) === 100 ? 'success' : 'primary'} className="gap-0.5" />),
  },
];

/** A clip to look at, opened in Search and playback by its code */
const OpenClip = ({ mediaId }) => {
  const navigate = useNavigate();

  return <Button size="sm" variant="quiet" onClick={() => navigate(`/search?clip=${encodeURIComponent(mediaId)}`)}>{say('review.columns.open')}</Button>;
};

const reviewColumns = [
  {
    key: 'clip', header: say('review.columns.clip'),
    render: (row) => (
      <span className="block min-w-0">
        <span className="block break-all text-ink">{row.file}</span>
        <span className="block text-caption text-ink-secondary">{row.clip_tag}</span>
      </span>
    ),
  },
  {
    key: 'editor', header: say('review.columns.editor'),
    render: (row) => (
      <span className="block whitespace-nowrap">
        <span className="text-ink">{row.editor?.name}</span>
        {row.group && <span className="block text-caption text-ink-secondary">{row.group}</span>}
      </span>
    ),
  },
  { key: 'missing', header: say('review.columns.missing'), render: (row) => <span className="text-ink">{listInWords(fieldsInWords(row.missing))}</span> },
  { key: 'at', header: say('review.columns.at'), render: (row) => <span className="whitespace-nowrap tabular text-ink-secondary" title={absoluteTime(row.at)}>{relativeTime(row.at)}</span> },
  { key: 'open', header: say('review.columns.open'), align: 'end', render: (row) => <OpenClip mediaId={row.media_id} /> },
];

/**
 * Quality control (08, section 11): QA's Home and the review queue. How completely the meeting's
 * named clips fill the form the administrators set, the clips to look at with what each lacks,
 * what is missing, the editors by name and the groups by code, the last seven days and the open
 * issues. Nothing ranks anybody. Until 30 December 2026 the page counted un-named clips as
 * *valid*, checked names against a date-and-camera convention nobody names by, and ranked editors
 * by an error rate under a *needs training* flag.
 */
export default function QualityControl() {
  const navigate = useNavigate();
  const { activeEvent } = useAuth();
  const loadMeetings = useCallback(() => eventService.getAll({ per_page: 50 }), []);
  const { answer: meetingsAnswer, failed: meetingsFailed, read: readMeetings } = useAnswer(loadMeetings);
  const [meetingId, setMeetingId] = useState(null);

  // The meeting shown: the one chosen, else the one in progress, else the newest
  const meetings = meetingsAnswer?.data ?? [];
  const chosen = meetings.find((one) => String(one.id) === String(meetingId)) ?? meetings.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings.find((one) => one.status === 'active') ?? meetings[0] ?? null;
  const meetingOptions = meetings.map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }));

  // Nothing is asked until the meetings are known, so the first read is of the meeting shown
  const load = useCallback(() => (chosen ? qualityControlService.getOverview(chosen.id) : new Promise(() => {})), [chosen?.id]);
  const { answer, loading, failed, read } = useAnswer(load);

  // Read again every half minute, and whenever the page is come back to
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      void read({ quiet: true });
    };

    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read]);

  const readAgain = () => { void read(); void readMeetings(); };

  const overview = answer?.overview ?? null;
  const required = answer?.form?.required ?? [];
  const toReview = answer?.to_review ?? [];
  const missing = answer?.missing ?? [];
  const issues = answer?.issues ?? { open: 0, by_type: {} };

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(chosen ? 'lead' : 'leadNone', { name: chosen?.name ?? '' })}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger" action={<Button variant="quiet" onClick={() => void readMeetings()}>{say('retry')}</Button>}>{say('meetingsFailed')}</InlineNotice>}

      {meetingsAnswer && meetings.length === 0 && <EmptyState icon={CalendarOff} title={say('noMeeting.title')}>{say('noMeeting.text')}</EmptyState>}

      {meetings.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="quality-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
          </div>

          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{say('retry')}</Button>}>{say('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {overview && (
            <>
              <div className="flex flex-col gap-3">
                <Numbers label={say('counts')} items={numbers([
                  [say('named'), overview.named],
                  [say('complete'), overview.complete],
                  [say('toLookAt'), overview.problems, 0, 'warning'],
                  [say('broughtIn'), overview.brought_in],
                ])}
                />
                <div className="flex flex-col gap-1 px-1">
                  {overview.named > 0
                    ? <Progress value={overview.complete} max={overview.named} show="percent" tone={overview.problems === 0 ? 'success' : 'primary'} label={say('share', { complete: overview.complete, named: overview.named })} />
                    : <p className="text-caption text-ink-secondary">{say('shareNone')}</p>}
                  <p className="text-caption text-ink-secondary">{say('rest', { toName: overview.to_name, setAside: overview.set_aside, keptUnnamed: overview.kept_unnamed })}</p>
                  {overview.consent_no > 0 && <p className="text-caption text-ink-secondary">{say(overview.consent_no === 1 ? 'consentNoOne' : 'consentNo', { count: overview.consent_no })}</p>}
                </div>
              </div>

              <section className="flex flex-col gap-3" aria-label={say('review.heading')}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Heading lead={say(overview.problems > 0 ? 'review.lead' : required.length === 0 ? 'review.leadCleanForm' : 'review.leadNone')}>{say('review.heading')}</Heading>
                  <Button variant="secondary" size="sm" icon={ExternalLink} onClick={() => navigate('/search')}>{say('review.search')}</Button>
                </div>
                {overview.problems > toReview.length && <p className="text-caption text-ink-secondary">{say('review.more', { shown: toReview.length, total: overview.problems })}</p>}
                <DataTable columns={reviewColumns} rows={toReview} rowKey={(row) => row.media_id} caption={say('review.heading')} pageSize={100} empty={<EmptyState icon={ClipboardCheck} title={say('review.empty')} />} />
              </section>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className={CARD} aria-label={say('missing.heading')}>
                  <Heading lead={required.length === 0 ? say('missing.leadNothing') : say('missing.lead', { fields: listInWords(fieldsInWords(required)) })}>{say('missing.heading')}</Heading>
                  {required.length > 0 && missing.length === 0 && <p className="text-body text-ink">{say('missing.none')}</p>}
                  {missing.length > 0 && (
                      <ul className="flex flex-col gap-2">
                        {missing.map((one) => (
                          <li key={one.field} className="flex items-baseline justify-between gap-4 rounded-card border border-line bg-canvas px-3 py-2">
                            <span className="text-body text-ink">{say(`fieldLabels.${one.field}`)}</span>
                            <span className="tabular text-body text-ink">{say(one.count === 1 ? 'missing.one' : 'missing.many', { count: one.count })}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                </section>

                <section className={CARD} aria-label={say('issues.heading')}>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <Heading lead={say('issues.lead')}>{say('issues.heading')}</Heading>
                    <Button variant="secondary" size="sm" icon={ExternalLink} onClick={() => navigate('/issues')}>{say('issues.open')}</Button>
                  </div>
                  {issues.open === 0
                    ? <p className="text-body text-ink">{say('issues.none')}</p>
                    : (
                      <>
                        <p className="text-display tabular text-ink">{say(issues.open === 1 ? 'issues.totalOne' : 'issues.total', { count: issues.open })}</p>
                        <ul className="flex flex-col gap-1">
                          {issuesByType(issues.by_type).map((one) => (
                            <li key={one.type} className="flex items-baseline justify-between gap-4 text-body">
                              <span className="text-ink">{one.name}</span>
                              <span className="tabular text-ink">{one.count}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                </section>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className={CARD} aria-label={say('people.editors.heading')}>
                  <Heading lead={say('people.editors.lead')}>{say('people.editors.heading')}</Heading>
                  <DataTable columns={peopleColumns(say('people.editor'), (row) => <span className="block whitespace-nowrap text-ink">{row.name}</span>)} rows={answer.by_editor} rowKey={(row) => row.editor_id} caption={say('people.editors.heading')} pageSize={100} empty={<p className="text-body text-ink-secondary">{say('people.none')}</p>} />
                </section>
                <section className={CARD} aria-label={say('people.groups.heading')}>
                  <Heading lead={say('people.groups.lead')}>{say('people.groups.heading')}</Heading>
                  <DataTable columns={peopleColumns(say('people.group'), (row) => <span className="block whitespace-nowrap"><span className="text-ink">{row.group_code}</span><span className="block text-caption text-ink-secondary">{row.name}</span></span>)} rows={answer.by_group} rowKey={(row) => row.group_id} caption={say('people.groups.heading')} pageSize={100} empty={<p className="text-body text-ink-secondary">{say('people.none')}</p>} />
                </section>
              </div>

              <section className="flex flex-col gap-3" aria-label={say('days.heading')}>
                <Heading lead={say('days.lead')}>{say('days.heading')}</Heading>
                <div className="grid gap-6 lg:grid-cols-2">
                  <Bars days={answer.by_day} field="named" label={say('days.named')} empty={say('days.empty')} />
                  <Bars days={answer.by_day} field="problems" label={say('days.problems')} empty={say('days.empty')} />
                </div>
              </section>

              {/* The button stays on the left: the kit's toasts sit at the bottom right and must not cover a control */}
              <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="text-caption text-ink-secondary">{say('trueAt', { when: absoluteTime(answer.generated_at) })}</p>
                  <Button variant="quiet" size="sm" icon={RefreshCw} onClick={readAgain}>{say('readAgain')}</Button>
                </div>
                <p className="text-caption text-ink-secondary">{say('live')}</p>
              </footer>
            </>
          )}
        </>
      )}
    </div>
  );
}
