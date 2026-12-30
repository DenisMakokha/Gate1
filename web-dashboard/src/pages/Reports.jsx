import React, { useCallback, useEffect, useState } from 'react';
import { FileText, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService, reportsService } from '../services/api';
import { Button, EmptyState, Field, InlineNotice, Select, TextInput, calendarDay } from '../ui';
import { say } from './reports/shared';
import { todayAsDay } from './shifts/shared';
import { DayInNumbers, Downloads, MeetingInNumbers } from './reports/parts';

/**
 * Reports (03, the reports), for the administrators, the coordinator and group leaders: the day and
 * the meeting in numbers, and the lists taken away as files, the ones the server says this person
 * may take. Until 30 December 2026 both numbers answered a server error on PostgreSQL, three
 * downloads could not be made, and the page offered everyone every download, refused at the click.
 */
export default function Reports() {
  const navigate = useNavigate();
  const { activeEvent } = useAuth();

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);
  const [day, setDay] = useState(() => todayAsDay());
  const [downloads, setDownloads] = useState(null);
  const [fresh, setFresh] = useState(0);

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
    // What may be taken is the server's word, by the rules of its routes
    void reportsService.index().then(
      (answer) => setDownloads(answer?.downloads ?? []),
      () => setDownloads([]),
    );
  }, [readMeetings]);

  // The meeting shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;
  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }));

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={FileText} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="reports-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Field id="reports-day" label={say('day.label')} className="w-44">
              {(input) => <TextInput {...input} type="date" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} />}
            </Field>
            <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); setFresh(fresh + 1); }}>{say('refresh')}</Button>
          </div>

          <DayInNumbers key={`day-${fresh}`} meetingId={chosen.id} day={day} />
          <MeetingInNumbers key={`meeting-${fresh}`} meetingId={chosen.id} />
          {downloads !== null && <Downloads meetingId={chosen.id} ids={downloads} code={chosen.code ?? chosen.id} />}
        </>
      )}
    </div>
  );
}
