import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Pencil, RefreshCw, SearchX, Video } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { cameraService, eventService, groupService } from '../services/api';
import cameras from '../messages/cameras';
import { Button, Count, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, TextInput, useToast } from '../ui';
import { CameraDialog, RemoveDialog } from './cameras/Dialogs';
import { STANDINGS, STANDING_TONE, cardWord, dayOf, say } from './cameras/shared';

/**
 * Cameras (08, section 8.1; 03, the cameras routes): the cameras of the meeting chosen above (the
 * one in progress by default), the group each works with and the cards seen in each during the
 * meeting, for the administrators and the coordinator; only an administrator adds, changes or
 * removes one. The page it replaces offered to bind a card to a camera, which set a column
 * nothing reads: a card is tied to its camera by the number it was given when first seen, and
 * what is shown here is what the computers have reported.
 */
export default function Cameras() {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, activeEvent } = useAuth();
  const admin = Boolean(user?.roles?.includes('admin'));

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);

  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [standing, setStanding] = useState('');

  // The groups of the meeting, for the filter and the dialog
  const [groups, setGroups] = useState(null);
  const [groupsFailed, setGroupsFailed] = useState(false);

  const [answer, setAnswer] = useState(null);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);

  // One read at a time; a filter changed while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);
  // The numbers are the meeting's, not the filter's: read once per meeting
  const numbersOf = useRef({});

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

  // The meeting whose cameras are shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;
  const chosenId = chosen?.id ?? null;

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const [list, numbers] = await Promise.all([
        cameraService.getAll({ event_id: chosenId, search: search.trim() || undefined, status: standing || undefined, group_id: group || undefined, per_page: 100 }),
        numbersOf.current[chosenId] ?? cameraService.getStats({ event_id: chosenId }),
      ]);

      numbersOf.current[chosenId] = numbers;
      setAnswer(list);
      setStats(numbers);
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
  }, [chosenId, search, group, standing]);

  latest.current = read;

  // A meeting chosen: its groups, and everything of the one before put away
  useEffect(() => {
    setAnswer(null);
    setStats(null);
    setGroup('');
    setFailed(false);
    setGroups(null);

    if (chosenId === null) return;

    let live = true;

    setGroupsFailed(false);
    groupService.getAll({ event_id: chosenId, per_page: 100 })
      .then((found) => { if (live) setGroups(found?.data ?? []); })
      .catch(() => { if (live) setGroupsFailed(true); });

    return () => { live = false; };
  }, [chosenId]);

  useEffect(() => {
    if (chosenId === null) {
      setLoading(false);

      return;
    }

    setLoading(true);
    void read();
  }, [chosenId, read]);

  // After a change the list is read again, so what is shown is what the server holds
  const changed = (wordsOf) => {
    void read({ quiet: true });
    toast.show(wordsOf);
  };

  const filtered = Boolean(search.trim() || group || standing);
  const rows = answer?.data ?? [];
  const total = answer?.total ?? 0;

  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${dayOf(one.start_date)}` }));

  const columns = useMemo(() => [
    // Everything known of a camera in one place: its code, its number, its model and its serial number, and what is noted of it
    { key: 'camera', header: say('columns.camera'), width: 'w-64', render: (row) => {
      const known = [row.model, row.serial_number].filter(Boolean);

      return (
        // A width of its own, so that a long note is cut here and never pushes the buttons off the card
        <span className="flex w-64 flex-col gap-0.5 min-[1400px]:w-96">
          <span className="font-mono font-medium text-ink">{row.camera_id}</span>
          <span className="truncate text-caption text-ink-secondary">{say('number', { n: row.camera_number })}{known.length > 0 ? ` · ${known.join(' · ')}` : ''}</span>
          {row.notes && <span className="truncate text-caption text-ink-secondary" title={row.notes}>{row.notes}</span>}
        </span>
      );
    } },
    { key: 'group', header: say('columns.group'), width: 'w-36', render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-ink">{row.group?.name ?? '—'}</span>
        {row.group?.group_code && <span className="text-caption text-ink-secondary">{row.group.group_code}</span>}
      </span>
    ) },
    { key: 'standing', header: say('columns.standing'), width: 'w-28', render: (row) => <StatusPill tone={STANDING_TONE[row.status] ?? 'neutral'} icon={null}>{say(`standing.${row.status}`)}</StatusPill> },
    { key: 'cards', header: say('columns.cards'), width: 'w-48', render: (row) => <CardsSeen cards={row.cards_of_the_meeting ?? []} /> },
    ...(admin ? [{ key: 'actions', header: '', width: 'w-48 whitespace-nowrap', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setEditing(row)}>{say('actions.change')}</Button>
        <Button size="sm" variant="quiet" onClick={() => setRemoving(row)}>{say('actions.remove')}</Button>
      </span>
    ) }] : []),
  ], [admin]);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(admin ? 'lead.admin' : 'lead.reader')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={CalendarPlus} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          {stats && (
            <section aria-label={say('counts.label')} className="rounded-card border border-line bg-surface p-5 lg:p-6">
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
                <Count label={say('counts.total')} value={stats.total ?? 0} />
                <Count label={say('counts.active')} value={stats.active ?? 0} />
                <Count label={say('counts.inactive')} value={stats.inactive ?? 0} />
                <Count label={say('counts.maintenance')} value={stats.maintenance ?? 0} />
                <Count label={say('counts.withCards')} value={stats.with_cards ?? 0} />
                <Count label={say('counts.withoutCards')} value={stats.without_cards ?? 0} />
              </div>
            </section>
          )}

          <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field id="cameras-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
                {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
              </Field>
              <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); void read({ quiet: true }); }}>{say('refresh')}</Button>
              {answer && <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(total === 1 ? 'countOne' : 'countMany', { n: total })}</span>}
              {admin && <Button variant="primary" icon={Video} className="ml-auto" onClick={() => setAdding(true)}>{say('newCamera')}</Button>}
            </div>
            <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
              <Field id="cameras-search" label={say('filters.search.label')} className="min-w-56 flex-1">
                {(input) => <TextInput {...input} type="search" value={search} placeholder={say('filters.search.placeholder')} onChange={(e) => setSearch(e.target.value)} />}
              </Field>
              <Field id="cameras-group" label={say('filters.group.label')} className="w-56">
                {(input) => <Select {...input} value={group} options={[{ value: '', label: say('filters.group.any') }, ...(groups ?? []).map((one) => ({ value: String(one.id), label: one.group_code ? `${one.group_code} · ${one.name}` : one.name }))]} disabled={groupsFailed || groups === null} onChange={(e) => setGroup(e.target.value)} />}
              </Field>
              <Field id="cameras-standing" label={say('filters.standing.label')} className="w-48">
                {(input) => <Select {...input} value={standing} options={[{ value: '', label: say('filters.standing.any') }, ...STANDINGS.map((one) => ({ value: one, label: say(`standing.${one}`) }))]} onChange={(e) => setStanding(e.target.value)} />}
              </Field>
              {filtered && <Button variant="quiet" onClick={() => { setSearch(''); setGroup(''); setStanding(''); }}>{say('filters.clear')}</Button>}
            </div>
          </div>

          {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

          {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <DataTable
              columns={columns}
              rows={rows}
              rowKey={(row) => String(row.id)}
              caption={say('title')}
              pageSize={100}
              empty={filtered
                ? <EmptyState icon={SearchX} title={say('none.title')}>{say('none.text')}</EmptyState>
                : <EmptyState icon={Video} title={say('empty.title')} action={admin ? <Button variant="secondary" onClick={() => setAdding(true)}>{say('newCamera')}</Button> : undefined}>{say(admin ? 'empty.text' : 'empty.textReader')}</EmptyState>}
            />
          )}
        </>
      )}

      <CameraDialog open={adding} meeting={chosen} groups={groups} groupsFailed={groupsFailed} onClose={() => setAdding(false)} onSaved={(code) => { setAdding(false); changed(say('form.saved', { code })); }} />
      <CameraDialog open={Boolean(editing)} camera={editing} meeting={chosen} groups={groups} groupsFailed={groupsFailed} onClose={() => setEditing(null)} onSaved={(code) => { setEditing(null); changed(say('form.savedEdit', { code })); }} />
      <RemoveDialog camera={removing} onClose={() => setRemoving(null)} onDone={(code) => { setRemoving(null); changed(say('remove.done', { code })); }} />
    </div>
  );
}

/** The cards seen in a camera during the meeting, each with how it stands */
function CardsSeen({ cards }) {
  if (cards.length === 0) return <span className="text-ink-secondary">{say('noCards')}</span>;

  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <span className="tabular text-ink">{say(cards.length === 1 ? 'cardsOne' : 'cardsMany', { n: cards.length })}</span>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {cards.map((card) => (
          <li key={card.id} className="flex min-w-0 items-baseline gap-2">
            <span className="whitespace-nowrap font-mono text-caption text-ink">{card.sd_label}</span>
            <span className="truncate text-caption text-ink-secondary">{cardWord(card.card_status)}</span>
          </li>
        ))}
      </ul>
    </span>
  );
}
