import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity as ActivityIcon, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { activityFeedService, eventService } from '../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, TextInput, absoluteTime, calendarDay, timeOfDay } from '../ui';
import { say } from './activity/shared';
import { dayMoved, todayAsDay } from './shifts/shared';

const KINDS = ['cards', 'issues', 'shifts', 'meeting'];
const KIND_TONE = { cards: 'primary', issues: 'warning', shifts: 'success', meeting: 'neutral' };
const PAGE = 50;

const dayLabel = (day) => calendarDay(`${day}T12:00:00`);

/**
 * Activity: what happened in the meeting, one day at a time (03, what happened), for the
 * administrators, the coordinator and group leaders. The server answers from its own records:
 * the movements of the cards, the shifts, the issues and the meeting's steps, in words, the newest
 * first, fifty at a time. Until 30 December 2026 the page read a table nothing ever wrote to, and
 * its counts answered a server error on PostgreSQL.
 */
export default function ActivityFeed() {
  const navigate = useNavigate();
  const { activeEvent } = useAuth();

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);
  const [day, setDay] = useState(() => todayAsDay());
  const [kind, setKind] = useState('all');
  const [entries, setEntries] = useState([]);
  const [counts, setCounts] = useState(null);
  const [more, setMore] = useState(false);
  const [readAt, setReadAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const lastCursor = useRef(null);

  const readMeetings = useCallback(async () => {
    try {
      const found = await eventService.getAll({ per_page: 50 });

      setMeetings(found?.data ?? []);
      setMeetingsFailed(false);
    } catch {
      setMeetingsFailed(true);
    }
  }, []);

  useEffect(() => {
    void readMeetings();
  }, [readMeetings]);

  // The meeting shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;
  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }));

  const read = useCallback(async ({ append = false, quiet = false } = {}) => {
    const before = append ? lastCursor.current : null;

    try {
      const answer = await activityFeedService.get({ event_id: chosen.id, day, kind: kind === 'all' ? undefined : kind, before, limit: PAGE });

      if (alive.current) {
        setEntries((old) => (before ? [...old, ...(answer.activities ?? [])] : (answer.activities ?? [])));
        setCounts(answer.counts ?? null);
        setMore(Boolean(answer.more));
        setReadAt(answer.generated_at);
        setFailed(false);
      }
    } catch {
      if (alive.current && !quiet) setFailed(true);
    } finally {
      if (alive.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [chosen?.id, day, kind]);

  useEffect(() => {
    if (!chosen) return undefined;

    alive.current = true;
    setEntries([]);
    setCounts(null);
    setLoading(true);

    void read();

    return () => { alive.current = false; };
  }, [chosen?.id, read]);

  useEffect(() => {
    lastCursor.current = entries.length ? entries[entries.length - 1].cursor : null;
  }, [entries]);

  // Today is read again every half minute while it is on screen: the newest fifty, as when first shown
  const isToday = day === todayAsDay();

  useEffect(() => {
    if (!chosen || !isToday) return undefined;

    const timer = setInterval(() => { if (document.visibilityState === 'visible') void read({ quiet: true }); }, 30000);

    return () => clearInterval(timer);
  }, [chosen?.id, isToday, read]);

  const kindOptions = [{ value: 'all', label: say('countKind', { kind: say('kind.all'), n: counts?.all ?? 0 }) }, ...KINDS.map((one) => ({ value: one, label: say('countKind', { kind: say(`kind.${one}`), n: counts?.[one] ?? 0 }) }))];

  const columns = [
    { key: 'when', header: say('columns.when'), width: 'w-44', render: (row) => <span className="whitespace-nowrap tabular text-ink-secondary" title={absoluteTime(row.at)}>{timeOfDay(row.at)}</span> },
    { key: 'what', header: say('columns.what'), render: (row) => (
      <span className="block whitespace-normal text-ink">
        <span className="font-medium">{row.who?.name ?? say('server')}</span> {row.sentence}
      </span>
    ) },
    { key: 'kind', header: say('columns.kind'), render: (row) => <StatusPill tone={KIND_TONE[row.kind] ?? 'neutral'} icon={null}>{say(`kinds.${row.kind}`)}</StatusPill> },
  ];

  const empty = (
    <EmptyState icon={ActivityIcon} title={kind === 'all' ? say('empty.title') : say('empty.noneKind')}>{say('empty.text')}</EmptyState>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={ActivityIcon} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="activity-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Field id="activity-day" label={say('day.label')} className="w-44">
              {(input) => <TextInput {...input} type="date" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} />}
            </Field>
            <Button variant="quiet" icon={ChevronLeft} aria-label={say('day.previous')} onClick={() => setDay(dayMoved(day, -1))}>{say('day.previous')}</Button>
            {!isToday && <Button variant="secondary" onClick={() => setDay(todayAsDay())}>{say('day.today')}</Button>}
            <Button variant="quiet" aria-label={say('day.next')} onClick={() => setDay(dayMoved(day, 1))}>{say('day.next')}<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
            <Field id="activity-kind" label={say('kind.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={kind} options={kindOptions} onChange={(e) => setKind(e.target.value)} />}
            </Field>
            <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); void read(); }}>{say('refresh')}</Button>
          </div>

          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-title text-ink">{say('heading')}</h2>
              <p className="text-caption text-ink-secondary">{readAt && say('readAt', { when: absoluteTime(readAt) })}</p>
            </div>
            {isToday && <p className="text-caption text-ink-secondary">{say('live')}</p>}

            {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
            {loading && <Loading><Skeleton kind="card" /></Loading>}

            {!loading && !failed && (
              <>
                {counts && <p className="text-body text-ink-secondary">{say(counts.all === 1 ? 'countOne' : 'count', { n: counts.all, day: dayLabel(day) })}</p>}
                <DataTable columns={columns} rows={entries} rowKey={(row) => row.id} caption={say('heading')} pageSize={200} empty={empty} />
                {more && <div><Button variant="secondary" busy={loadingMore} busyLabel={say('moreBusy')} onClick={() => { setLoadingMore(true); void read({ append: true }); }}>{say('more')}</Button></div>}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
