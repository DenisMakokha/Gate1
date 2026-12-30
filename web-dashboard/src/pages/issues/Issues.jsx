import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { eventService, issueService } from '../../services/api';
import { Button, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, Tabs, TextArea, absoluteTime, calendarDay, relativeTime, useToast } from '../../ui';
import { ClipPlayer } from '../players/ClipPlayer';
import { useAnswer } from '../useAnswer';
import { Fact } from '../Fact';
import { refusalOf, say, severityTone, standingTone, wordOf } from './shared';

const REFRESH_MS = 30000;
const STANDINGS = ['open', 'escalated', 'resolved', 'closed', 'all'];
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const TYPES = ['no_audio', 'low_audio', 'blurry', 'shaky', 'cut_interview', 'filename_error', 'duplicate', 'other'];
// What the server lets be done (IssueController::step): a standing issue may be resolved, one not yet escalated may be escalated
const STANDING = ['open', 'acknowledged', 'in_progress', 'escalated'];
const NOT_ESCALATED = ['open', 'acknowledged', 'in_progress'];

/**
 * Issues (08, section 11): the review queue. One meeting at a time, its issues by standing, the
 * escalated first and then what is still open, each opened to its facts, its clip to watch and
 * what to do: acknowledge, resolve with what was done, escalate with a reason. A group leader reads
 * their own editors'. The page it replaces read every meeting's issues at once and was refused its
 * steps for the coordinator; it never showed QA a resolved issue, and a report told nobody.
 */
export default function Issues() {
  const toast = useToast();
  const [params] = useSearchParams();
  const loadMeetings = useCallback(() => eventService.getAll({ per_page: 50 }), []);
  const { answer: meetingsAnswer, failed: meetingsFailed, read: readMeetings } = useAnswer(loadMeetings);
  const [meetingId, setMeetingId] = useState(null);
  const [standing, setStanding] = useState('open');
  const [severity, setSeverity] = useState('');
  const [type, setType] = useState('');

  // The meeting shown: the one chosen, else the one in progress, else the newest
  const meetings = meetingsAnswer?.data ?? [];
  const chosen = meetings.find((one) => String(one.id) === String(meetingId)) ?? meetings.find((one) => one.status === 'active') ?? meetings[0] ?? null;
  const meetingOptions = meetings.map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }));

  // Nothing is asked until the meetings are known; the meeting is held by its id, so that reading the meetings again does not empty the queue
  const chosenId = chosen?.id ?? null;
  const load = useCallback(() => (chosenId
    ? issueService.getAll({ event_id: chosenId, status: standing, severity: severity || undefined, type: type || undefined, per_page: 100 })
    : new Promise(() => {})), [chosenId, standing, severity, type]);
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

  // The issue opened, kept here so that a step's answer and a quiet re-read both leave it as it is until it is closed
  const [current, setCurrent] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const askedCode = params.get('issue');

  const open = (issue) => {
    setCurrent(issue);
    setRefusal(null);
  };

  // An issue named in the address (?issue=) is opened as it stands, as Search and playback opens a clip
  useEffect(() => {
    if (!askedCode) return undefined;

    issueService.getOne(askedCode).then(({ issue }) => { if (issue) open(issue); }).catch(() => undefined);

    return () => {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedCode]);

  const stepTaken = (issue) => {
    setCurrent(issue);
    setRefusal(null);
    toast.show(say('detail.done', { code: issue.issue_id, standing: wordOf(`standing.${issue.status}`, issue.status).toLowerCase() }));
    void read({ quiet: true });
  };

  // A refused step often means the issue moved on under the reader: it is read as it stands now, the refusal staying said
  const refetch = async (issueId) => {
    try {
      const { issue } = await issueService.getOne(issueId);

      if (issue) setCurrent(issue);
    } catch {
      // The refusal is already said; nothing more to say of a second one
    }
  };

  const readAgain = () => { void read(); void readMeetings(); };

  const issues = answer?.issues ?? [];
  const counts = answer?.counts ?? {};

  const columns = [
    {
      key: 'issue', header: say('columns.issue'),
      render: (row) => (
        <>
          <span className="block font-medium text-ink">{row.issue_id}</span>
          <span className="block max-w-xs truncate text-caption text-ink-secondary" title={row.clip?.file}>{row.clip?.file ?? say('noClip')}</span>
        </>
      ),
    },
    {
      key: 'type', header: say('columns.type'),
      render: (row) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-ink">{wordOf(`types.${row.type}`, row.type)}</span>
          <StatusPill tone={severityTone(row.severity)}>{wordOf(`severity.${row.severity}`, row.severity)}</StatusPill>
        </span>
      ),
    },
    {
      key: 'standing', header: say('columns.standing'),
      render: (row) => <StatusPill tone={standingTone(row.status)}>{wordOf(`standing.${row.status}`, row.status)}</StatusPill>,
    },
    {
      key: 'editor', header: say('columns.editor'),
      render: (row) => (
        <>
          <span className="block whitespace-nowrap text-ink">{row.clip?.editor?.name ?? '—'}</span>
          {row.group && <span className="block text-caption text-ink-secondary">{row.group.group_code}</span>}
        </>
      ),
    },
    {
      key: 'reported', header: say('columns.reported'),
      render: (row) => (
        <>
          <span className="block whitespace-nowrap text-ink">{row.reported_by?.name ?? '—'}</span>
          <span className="block text-caption text-ink-secondary" title={absoluteTime(row.reported_at)}>{relativeTime(row.reported_at)}</span>
        </>
      ),
    },
    {
      key: 'action', header: say('columns.action'), align: 'end',
      render: (row) => <Button size="sm" variant="quiet" onClick={() => open(row)}>{say('columns.action')}</Button>,
    },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(chosen ? 'lead' : 'leadNone', { name: chosen?.name ?? '' })}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger" action={<Button variant="quiet" onClick={() => void readMeetings()}>{say('retry')}</Button>}>{say('meetingsFailed')}</InlineNotice>}

      {meetingsAnswer && meetings.length === 0 && <EmptyState title={say('noMeeting.title')}>{say('noMeeting.text')}</EmptyState>}

      {meetings.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="issues-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Field id="issues-severity" label={say('filters.severity')} className="w-44">
              {(input) => <Select {...input} value={severity} options={[{ value: '', label: say('filters.any') }, ...SEVERITIES.map((one) => ({ value: one, label: wordOf(`severity.${one}`, one) }))]} onChange={(e) => setSeverity(e.target.value)} />}
            </Field>
            <Field id="issues-type" label={say('filters.type')} className="w-56">
              {(input) => <Select {...input} value={type} options={[{ value: '', label: say('filters.any') }, ...TYPES.map((one) => ({ value: one, label: wordOf(`types.${one}`, one) }))]} onChange={(e) => setType(e.target.value)} />}
            </Field>
          </div>

          <Tabs
            id="issues-standing"
            aria-label={say('tabs.label')}
            value={standing}
            onChange={setStanding}
            tabs={STANDINGS.map((one) => ({ key: one, label: say(`tabs.${one}`), count: counts[one] }))}
          />

          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{say('retry')}</Button>}>{say('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <>
              {answer.total > issues.length && <p className="text-caption text-ink-secondary">{say('more', { shown: issues.length, total: answer.total })}</p>}
              <DataTable columns={columns} rows={issues} rowKey={(row) => row.issue_id} caption={say('caption')} empty={<EmptyState title={say('empty')} />} />

              {/* The button stays on the left: the kit's toasts sit at the bottom right and must not cover a control */}
              <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="text-caption text-ink-secondary">{say('trueAt', { when: absoluteTime(answer.generated_at) })}</p>
                  <Button variant="quiet" size="sm" onClick={readAgain}>{say('readAgain')}</Button>
                </div>
                <p className="text-caption text-ink-secondary">{say('live')}</p>
              </footer>
            </>
          )}
        </>
      )}

      {/* Keyed by the issue: another issue opens the dialog afresh, with nothing to reset after the first render */}
      <IssueDialog key={current?.issue_id} issue={current} refusal={refusal} onStep={stepTaken} onRefused={setRefusal} onRefusedStanding={refetch} onClose={() => setCurrent(null)} />
    </div>
  );
}

/** One issue, opened: its facts, its clip to watch, and what to do */
function IssueDialog({ issue, refusal, onStep, onRefused, onRefusedStanding, onClose }) {
  // Keyed by its issue on the page, so each issue starts with its own state: a reset in an effect would land after the
  // first render and could wipe a step taken in between
  const [form, setForm] = useState(null);
  const [text, setText] = useState('');
  const [watching, setWatching] = useState(false);
  const [busy, setBusy] = useState(false);

  const take = async (doWhat) => {
    setBusy(true);
    onRefused(null);

    try {
      const result = doWhat === 'acknowledge'
        ? await issueService.acknowledge(issue.issue_id)
        : doWhat === 'resolve'
          ? await issueService.resolve(issue.issue_id, text.trim() || undefined)
          : await issueService.escalate(issue.issue_id, text.trim() || undefined);

      setForm(null);
      setText('');
      onStep(result.issue);
    } catch (caught) {
      // The server's own words when it refused; otherwise that it could not be reached
      onRefused(refusalOf(caught, say('detail.refused')));

      if (caught?.status != null && caught.status < 500) void onRefusedStanding(issue.issue_id);
    } finally {
      setBusy(false);
    }
  };

  const standing = issue ? wordOf(`standing.${issue.status}`, issue.status) : '';

  const actions = form
    ? [
      { label: say('detail.back'), variant: 'quiet', disabled: busy, onClick: () => { setForm(null); setText(''); onRefused(null); } },
      { label: say(form === 'resolve' ? 'detail.doResolve' : 'detail.doEscalate'), variant: 'primary', busy, onClick: () => take(form) },
    ]
    : [
      ...(issue && STANDING.includes(issue.status) ? [{ label: say('detail.resolve'), variant: 'secondary', onClick: () => setForm('resolve') }] : []),
      ...(issue && NOT_ESCALATED.includes(issue.status) ? [{ label: say('detail.escalate'), variant: 'secondary', onClick: () => setForm('escalate') }] : []),
      ...(issue?.status === 'open' ? [{ label: say('detail.acknowledge'), variant: 'primary', busy, onClick: () => take('acknowledge') }] : []),
    ];

  return (
    <Dialog open={Boolean(issue)} onClose={onClose} width="max-w-2xl" title={issue ? `${issue.issue_id} · ${wordOf(`types.${issue.type}`, issue.type)}` : ''} actions={actions}>
      {issue && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={standingTone(issue.status)}>{standing}</StatusPill>
            <StatusPill tone={severityTone(issue.severity)}>{wordOf(`severity.${issue.severity}`, issue.severity)}</StatusPill>
            {!STANDING.includes(issue.status) && <span className="text-caption text-ink-secondary">{say('detail.nothingToDo', { standing: standing.toLowerCase() })}</span>}
          </div>

          {form === null && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                <Fact label={say('detail.clip')}>
                  {issue.clip ? (
                    <>
                      <span className="block break-all">{issue.clip.file}</span>
                      <span className="block text-caption text-ink-secondary">{issue.clip.media_id}</span>
                    </>
                  ) : say('noClip')}
                </Fact>
                <Fact label={say('detail.camera')}>{issue.clip?.camera_number ?? '—'}</Fact>
                <Fact label={say('detail.editor')}>{issue.clip?.editor?.name ?? '—'}</Fact>
                <Fact label={say('detail.group')}>{issue.group ? `${issue.group.group_code} · ${issue.group.name}` : '—'}</Fact>
                <Fact label={say('detail.reportedBy')}>{issue.reported_by?.name ?? '—'}</Fact>
                <Fact label={say('detail.reportedAt')}><span title={absoluteTime(issue.reported_at)}>{relativeTime(issue.reported_at)}</span></Fact>
                <Fact label={say('detail.said')}>{issue.description || say('detail.nothingSaid')}</Fact>
                {issue.status === 'acknowledged' && issue.in_hand_with && (
                  <Fact label={say('detail.inHandWith')}>{issue.in_hand_with.name}{issue.acknowledged_at && `, ${say('detail.since', { when: relativeTime(issue.acknowledged_at) })}`}</Fact>
                )}
                {issue.escalation && (
                  <>
                    <Fact label={say('detail.escalatedBy')}>
                      <span title={absoluteTime(issue.escalation.at)}>{issue.escalation.by?.name ?? '—'}{issue.escalation.at && `, ${relativeTime(issue.escalation.at)}`}</span>
                    </Fact>
                    <Fact label={say('detail.why')}>{issue.escalation.reason || say('detail.noWhy')}</Fact>
                  </>
                )}
                {['resolved', 'closed'].includes(issue.status) && issue.resolved_by && (
                  <Fact label={say('detail.resolvedBy')}>{issue.resolved_by.name}{issue.resolved_at && `, ${relativeTime(issue.resolved_at)}`}</Fact>
                )}
                {issue.resolution_notes && <Fact label={say('detail.resolution')}>{issue.resolution_notes}</Fact>}
              </dl>

              {issue.clip && (watching
                ? <ClipPlayer mediaId={issue.clip.media_id} reason="issue_review" />
                : <div><Button variant="secondary" size="sm" onClick={() => setWatching(true)}>{say('detail.watch')}</Button></div>)}
            </>
          )}

          {form !== null && (
            <>
              <p className="text-body text-ink-secondary">{say(form === 'resolve' ? 'detail.resolveText' : 'detail.escalateText')}</p>
              <Field id={`issues-${form}-text`} label={say(form === 'resolve' ? 'detail.notesLabel' : 'detail.reasonLabel')}>
                {(input) => <TextArea {...input} rows={3} value={text} placeholder={say(form === 'resolve' ? 'detail.notesPlaceholder' : 'detail.reasonPlaceholder')} onChange={(e) => setText(e.target.value)} />}
              </Field>
            </>
          )}

          {refusal && <InlineNotice tone="warning" role="alert">{refusal}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
