import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService, groupService, shiftService, userService } from '../services/api';
import shifts from '../messages/shifts';
import { Button, Count, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, TextInput, useToast } from '../ui';
import { MarkLeftDialog, RemoveDialog, ShiftDialog } from './shifts/Dialogs';
import { STANDING_TONE, dayMoved, dayOf, hoursOf, minutesOf, refusalOf, say, todayAsDay } from './shifts/shared';

/**
 * Shifts (08, section 8.1; 03, the shifts routes): who is on when, a day of the meeting at a
 * time, the day in progress by default with who is on now and who comes next. A shift is made,
 * changed or removed in a dialog while it is still to come; an administrator and the coordinator
 * mark a person arrived or left; a group leader sees and gives the shifts of their own groups.
 * The page it replaces was a grid of hours in which a shift could be made but never changed or
 * removed, and two could be made to overlap.
 */
export default function Shifts() {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, activeEvent } = useAuth();
  const roles = user?.roles ?? [];
  const leaderOnly = roles.includes('group-leader') && !roles.includes('admin') && !roles.includes('team-lead');
  const mayMark = roles.includes('admin') || roles.includes('team-lead');

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);

  const [day, setDay] = useState(() => todayAsDay());
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // The groups of the meeting, for the dialog; the editors, read once, for choosing who is on
  const [groups, setGroups] = useState(null);
  const [groupsFailed, setGroupsFailed] = useState(false);
  const [people, setPeople] = useState(null);
  const [peopleFailed, setPeopleFailed] = useState(false);
  const peopleAsked = useRef(false);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [leaving, setLeaving] = useState(null);
  const [arriving, setArriving] = useState(null);

  // One read at a time; a change while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);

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

  // The meeting whose shifts are shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;
  const chosenId = chosen?.id ?? null;

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const found = await shiftService.getAll({ event_id: chosenId, date: day });

      setAnswer(found);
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
  }, [chosenId, day]);

  latest.current = read;

  // A meeting chosen: its groups, and everything of the one before put away
  useEffect(() => {
    setAnswer(null);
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
    setAnswer(null);
    void read();
  }, [chosenId, read]);

  // The people who may be given a shift, read once, when a shift is first made or changed
  useEffect(() => {
    if (!(adding || editing) || peopleAsked.current) return;

    peopleAsked.current = true;
    userService.getEditorsStatus({})
      .then((found) => setPeople(found?.editors ?? []))
      .catch(() => setPeopleFailed(true));
  }, [adding, editing]);

  // After a change the day is read again, so what is shown is what the server holds; the read of the moment is used, never one kept from before
  const changed = (wordsOf) => {
    void latest.current?.({ quiet: true });
    toast.show(wordsOf);
  };

  const shiftsOfTheDay = answer?.shifts ?? [];
  const isToday = day === todayAsDay();
  const onNow = shiftsOfTheDay.filter((one) => one.is_currently_active && ['scheduled', 'active'].includes(one.status));
  const nowMinutes = minutesOf(`${new Date().getHours()}:${String(new Date().getMinutes()).padStart(2, '0')}`);
  const nextUp = shiftsOfTheDay.find((one) => one.status === 'scheduled' && !one.is_currently_active && minutesOf(one.start_time) > nowMinutes);
  const summary = answer?.summary ?? {};

  const markArrived = async (shift) => {
    setArriving(shift.id);

    try {
      await shiftService.checkIn(shift.id);
      changed(say('arrived.done', { name: shift.user_name }));
    } catch (caught) {
      toast.show(refusalOf(caught, say('arrived.refused', { name: shift.user_name })));
    } finally {
      setArriving(null);
    }
  };

  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${dayOf(one.start_date)}` }));

  const columns = [
    // Everything of a shift's person in one place: who, their group, and what is noted
    { key: 'who', header: say('columns.who'), render: (row) => (
      <span className="flex w-56 flex-col gap-0.5 min-[1400px]:w-96">
        <span className="truncate font-medium text-ink">{row.user_name}</span>
        <span className="truncate text-caption text-ink-secondary">{row.group_code ? `${row.group_code} · ${row.group_name ?? ''}` : say('untold')}</span>
        {row.notes && <span className="truncate text-caption text-ink-secondary" title={row.notes}>{row.notes}</span>}
      </span>
    ) },
    // The hours, and how the shift stands under them
    { key: 'hours', header: say('columns.hours'), render: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <span className="whitespace-nowrap font-mono tabular text-ink">{hoursOf(row)}</span>
        <StatusPill tone={STANDING_TONE[row.status] ?? 'neutral'} icon={null}>{say(`standing.${row.status}`)}</StatusPill>
      </span>
    ) },
    { key: 'presence', header: say('columns.presence'), render: (row) => (isToday ? <StatusPill tone={row.is_online ? 'success' : 'neutral'} icon={null}>{say(row.is_online ? 'presence.online' : 'presence.offline')}</StatusPill> : <span className="text-ink-secondary">{say('untold')}</span>) },
    { key: 'actions', header: '', width: 'w-72 whitespace-nowrap', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        {mayMark && row.status === 'scheduled' && isToday && <Button size="sm" variant="quiet" busy={arriving === row.id} onClick={() => { void markArrived(row); }}>{say('actions.arrived')}</Button>}
        {mayMark && row.status === 'active' && <Button size="sm" variant="quiet" onClick={() => setLeaving(row)}>{say('actions.left')}</Button>}
        {row.status === 'scheduled' && <Button size="sm" variant="quiet" onClick={() => setEditing(row)}>{say('actions.change')}</Button>}
        {row.status === 'scheduled' && <Button size="sm" variant="quiet" onClick={() => setRemoving(row)}>{say('actions.remove')}</Button>}
      </span>
    ) },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(leaderOnly ? 'lead.leader' : 'lead.staff')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={CalendarPlus} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          {isToday && answer && (
            <section aria-labelledby="shifts-now" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
              <h2 id="shifts-now" className="flex items-center gap-2 text-label font-semibold uppercase tracking-wide text-success"><Clock className="h-4 w-4" aria-hidden="true" />{say('now.label')}</h2>
              {onNow.length === 0 ? (
                <p className="text-body text-ink-secondary">{say('now.nobody')}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {onNow.map((one) => (
                    <li key={one.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
                      <span className="text-ink">{say('now.one', { name: one.user_name, start: one.start_time, end: one.end_time })}</span>
                      {one.group_code && <span className="text-caption text-ink-secondary">{one.group_code} · {one.group_name}</span>}
                      <StatusPill tone={one.status === 'active' ? 'success' : 'primary'} icon={null}>{say(`standing.${one.status}`)}</StatusPill>
                      <StatusPill tone={one.is_online ? 'success' : 'neutral'} icon={null}>{say(one.is_online ? 'presence.online' : 'presence.offline')}</StatusPill>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-caption text-ink-secondary">{nextUp ? say('now.next', { name: nextUp.user_name, start: nextUp.start_time }) : say('now.noneNext')}</p>
            </section>
          )}

          {answer && shiftsOfTheDay.length > 0 && (
            <section aria-label={say('counts.label')} className="rounded-card border border-line bg-surface p-5 lg:p-6">
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
                <Count label={say('counts.total')} value={summary.total ?? 0} />
                <Count label={say('counts.active')} value={summary.active ?? 0} />
                <Count label={say('counts.scheduled')} value={summary.scheduled ?? 0} />
                <Count label={say('counts.completed')} value={summary.completed ?? 0} />
                <Count label={say('counts.missed')} value={summary.missed ?? 0} />
              </div>
            </section>
          )}

          <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field id="shifts-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
                {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
              </Field>
              <Button variant="quiet" onClick={() => { void readMeetings(); void read({ quiet: true }); }}>{say('refresh')}</Button>
              {answer && <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(shiftsOfTheDay.length === 1 ? 'countOne' : 'countMany', { n: shiftsOfTheDay.length })}</span>}
              <Button variant="primary" icon={Clock} className="ml-auto" onClick={() => setAdding(true)}>{say('newShift')}</Button>
            </div>
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-4">
              <Field id="shifts-day" label={say('day.label')} className="w-44">
                {(input) => <TextInput {...input} type="date" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} />}
              </Field>
              <Button variant="quiet" icon={ChevronLeft} aria-label={say('day.previous')} onClick={() => setDay(dayMoved(day, -1))}>{say('day.previous')}</Button>
              {!isToday && <Button variant="secondary" onClick={() => setDay(todayAsDay())}>{say('day.today')}</Button>}
              <Button variant="quiet" aria-label={say('day.next')} onClick={() => setDay(dayMoved(day, 1))}>{say('day.next')}<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
              <span className="pb-2 text-caption text-ink-secondary">{dayOf(day)}</span>
            </div>
          </div>

          {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

          {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <DataTable
              columns={columns}
              rows={shiftsOfTheDay}
              rowKey={(row) => String(row.id)}
              caption={say('title')}
              pageSize={100}
              empty={groups !== null && groups.length === 0
                ? <EmptyState icon={CalendarPlus} title={say('none.title')}>{say('none.text')}</EmptyState>
                : <EmptyState icon={Clock} title={say('empty.title')} action={<Button variant="secondary" onClick={() => setAdding(true)}>{say('newShift')}</Button>}>{say('empty.text')}</EmptyState>}
            />
          )}
        </>
      )}

      <ShiftDialog open={adding} day={day} meeting={chosen} people={people} peopleFailed={peopleFailed} groups={groups} groupsFailed={groupsFailed} leaderOnly={leaderOnly} onClose={() => setAdding(false)} onSaved={(name, body) => { setAdding(false); changed(say('form.saved', { name, start: body.start_time, end: body.end_time })); }} />
      <ShiftDialog open={Boolean(editing)} shift={editing} day={day} meeting={chosen} people={people} peopleFailed={peopleFailed} groups={groups} groupsFailed={groupsFailed} leaderOnly={leaderOnly} onClose={() => setEditing(null)} onSaved={(name) => { setEditing(null); changed(say('form.savedEdit', { name })); }} />
      <RemoveDialog shift={removing} onClose={() => setRemoving(null)} onDone={(name) => { setRemoving(null); changed(say('remove.done', { name })); }} />
      <MarkLeftDialog shift={leaving} onClose={() => setLeaving(null)} onDone={(name) => { setLeaving(null); changed(say('leftDone', { name })); }} />
    </div>
  );
}
