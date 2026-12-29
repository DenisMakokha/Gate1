import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, CheckCircle2, Info, Pencil, Play, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService } from '../services/api';
import events from '../messages/events';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, useToast } from '../ui';
import { CompleteDialog, DetailDialog, MeetingDialog, StartDialog } from './events/Dialogs';
import { STANDING_TONE, closeoutOf, dayOf, isArchived, isClosed, say } from './events/shared';

const STANDINGS = ['draft', 'active', 'completed', 'archived'];

const sameDay = (first, second) => String(second ?? '').slice(0, 10) === String(first ?? '').slice(0, 10);

/** "3 Feb 2027 – 6 Feb 2027", or the one day */
const whenOf = (meeting) => `${dayOf(meeting.start_date)}${meeting.end_date && !sameDay(meeting.start_date, meeting.end_date) ? ` – ${dayOf(meeting.end_date)}` : ''}`;

/**
 * Events (08, section 8.1; 03, the events routes): the meetings for the administrators and the
 * coordinator, the one in progress first. A meeting is made here ahead of the day, started on
 * the day, marked completed once its close-out is done, and archived from Data protection.
 * The page it replaces promised that media would be deleted from editors' computers so many
 * days after a meeting, a rule the server no longer has: the cleanup policy is set on Data
 * protection, and nothing here says otherwise.
 */
export default function Events() {
  const toast = useToast();
  const navigate = useNavigate();
  const { refreshActiveEvent } = useAuth();

  const [standing, setStanding] = useState('');
  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState(null);
  // The meeting in progress: undefined until the first read, then the meeting or null
  const [inProgress, setInProgress] = useState(undefined);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // One read at a time; a filter changed while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [starting, setStarting] = useState(null);
  const [completing, setCompleting] = useState(null);
  const [about, setAbout] = useState(null);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const [list, now] = await Promise.all([eventService.getAll({ status: standing || undefined, page }), eventService.getActive()]);

      setAnswer(list);
      setInProgress(now?.event ?? null);
      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);

      if (pending.current) {
        pending.current = false;
        void latest.current?.();
      }
    }
  }, [standing, page]);

  latest.current = read;

  useEffect(() => {
    setLoading(true);
    void read();
  }, [read]);

  // After a change the list is read again, so what is shown is what the server holds; when a meeting's standing changed, the shell reads the meeting in progress again too
  const changed = (wordsOf, { standingChanged = false } = {}) => {
    void read({ quiet: true });

    if (standingChanged) void refreshActiveEvent();

    toast.show(wordsOf);
  };

  const rows = answer?.data ?? [];
  const pages = answer?.last_page ?? 1;
  const total = answer?.total ?? 0;

  const columns = useMemo(() => [
    { key: 'meeting', header: say('columns.meeting'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium text-ink">{row.name}</span>
        <span className="truncate text-caption text-ink-secondary">{row.code}</span>
      </span>
    ) },
    { key: 'when', header: say('columns.when'), render: (row) => <span className="whitespace-nowrap text-ink">{whenOf(row)}</span> },
    { key: 'where', header: say('columns.where'), render: (row) => <span className="whitespace-nowrap text-ink-secondary">{row.location || say('untold')}</span> },
    { key: 'standing', header: say('standing.label'), render: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusPill tone={STANDING_TONE[row.status] ?? 'neutral'}>{say(`standing.${row.status}`)}</StatusPill>
        <span className="whitespace-nowrap text-caption text-ink-secondary">{say('closeout.short', { state: closeoutOf(row) })}</span>
      </span>
    ) },
    { key: 'clips', header: say('columns.clips'), align: 'end', render: (row) => <span className="tabular text-ink">{row.media_count ?? 0}</span> },
    { key: 'groups', header: say('columns.groups'), align: 'end', render: (row) => <span className="tabular text-ink">{row.groups_count ?? 0}</span> },
    { key: 'actions', header: '', width: 'w-64 whitespace-nowrap', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        {!isArchived(row) && row.status !== 'active' && <Button size="sm" variant="quiet" icon={Play} onClick={() => setStarting(row)}>{say('actions.start')}</Button>}
        {row.status === 'active' && <Button size="sm" variant="quiet" icon={CheckCircle2} onClick={() => setCompleting(row)}>{say('actions.complete')}</Button>}
        {!isArchived(row) && <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setEditing(row)}>{say('actions.change')}</Button>}
        <Button size="sm" variant="quiet" icon={Info} onClick={() => setAbout(row)}>{say('actions.details')}</Button>
      </span>
    ) },
  ], []);

  const current = inProgress && !isArchived(inProgress) ? inProgress : null;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {current && (
        <section aria-labelledby="events-now" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
          <h2 id="events-now" className="text-label font-semibold uppercase tracking-wide text-success">{say('now.heading')}</h2>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <h3 className="text-title text-ink">{current.name} <span className="font-normal text-ink-secondary">· {current.code}</span></h3>
              <p className="text-body text-ink-secondary">{whenOf(current)}{current.location ? ` · ${current.location}` : ''}</p>
              <p className="text-caption text-ink-secondary">{say('now.closeout', { state: closeoutOf(current) })}{current.creator?.name ? ` · ${say('details.madeBy', { name: current.creator.name })}` : ''}</p>
            </div>
            <span className="flex flex-wrap items-center gap-2">
              {!isClosed(current) && <Button variant="secondary" onClick={() => navigate('/closeout')}>{say('now.toCloseout')}</Button>}
              <Button variant="quiet" icon={Pencil} onClick={() => setEditing(current)}>{say('actions.change')}</Button>
              <Button variant="primary" icon={CheckCircle2} onClick={() => setCompleting(current)}>{say('actions.complete')}</Button>
            </span>
          </div>
        </section>
      )}

      {inProgress === null && (
        <section aria-labelledby="events-now" className="flex flex-col gap-1 rounded-card border border-dashed border-line bg-surface p-5">
          <h2 id="events-now" className="text-title text-ink">{say('now.none')}</h2>
          <p className="text-caption text-ink-secondary">{say('now.noneText')}</p>
        </section>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
        <Field id="events-standing" label={say('standing.label')} className="w-48">
          {(input) => <Select {...input} value={standing} options={[{ value: '', label: say('standing.any') }, ...STANDINGS.map((one) => ({ value: one, label: say(`standing.${one}`) }))]} onChange={(e) => { setStanding(e.target.value); setPage(1); }} />}
        </Field>
        <Button variant="quiet" icon={RefreshCw} onClick={() => { void read({ quiet: true }); }}>{say('refresh')}</Button>
        <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(total === 1 ? 'countOne' : 'countMany', { n: total })}</span>
        <Button variant="primary" icon={CalendarPlus} className="ml-auto" onClick={() => setAdding(true)}>{say('newMeeting')}</Button>
      </div>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

      {loading && !answer && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(row) => String(row.id)}
            caption={say('title')}
            pageSize={20}
            empty={standing ? <EmptyState title={say('none.title')}>{say('none.text')}</EmptyState> : <EmptyState icon={CalendarPlus} title={say('empty.title')}>{say('empty.text')}</EmptyState>}
          />
          {pages > 1 && (
            <nav aria-label={say('title')} className="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-2">
              <Button size="sm" variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>{say('previous')}</Button>
              <span className="text-caption tabular text-ink-secondary">{say('page', { page, pages })}</span>
              <Button size="sm" variant="quiet" disabled={page >= pages} onClick={() => setPage(page + 1)}>{say('next')}</Button>
            </nav>
          )}
        </>
      )}

      <MeetingDialog open={adding} onClose={() => setAdding(false)} onSaved={(name) => { setAdding(false); changed(say('form.saved', { name })); }} />
      <MeetingDialog open={Boolean(editing)} meeting={editing} onClose={() => setEditing(null)} onSaved={(name) => { setEditing(null); changed(say('form.savedEdit', { name })); }} />
      <StartDialog meeting={starting} onClose={() => setStarting(null)} onDone={(name, other) => { setStarting(null); changed(say(other ? 'start.doneSwitch' : 'start.done', { name, other: other?.name }), { standingChanged: true }); }} />
      <CompleteDialog meeting={completing} onClose={() => setCompleting(null)} onDone={(name) => { setCompleting(null); changed(say('complete.done', { name }), { standingChanged: true }); }} />
      <DetailDialog meeting={about} onClose={() => setAbout(null)} />
    </div>
  );
}
