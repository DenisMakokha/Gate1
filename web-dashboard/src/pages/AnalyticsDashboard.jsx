import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService } from '../services/api';
import { Button, EmptyState, Field, InlineNotice, Select, Tabs, calendarDay } from '../ui';
import { say } from './analytics/shared';
import { ByDay, Editors, Groups, Incidents, Planning } from './analytics/parts';

const TABS = [
  { key: 'day', label: say('tabs.day') },
  { key: 'groups', label: say('tabs.groups') },
  { key: 'editors', label: say('tabs.editors') },
  { key: 'incidents', label: say('tabs.incidents') },
  { key: 'planning', label: say('tabs.planning') },
];

/**
 * Analytics (03, the analytics), for the administrators, the coordinator and group leaders: the
 * meeting over the last days in five parts, by day, by group, by editor, what went wrong, and how
 * the day is going. Nothing ranks people (08, section 7). Until 30 December 2026 the server
 * refused the coordinator, to whom the manuals send this page, three of its routes; the page's
 * time and cards parts are on the Operations center since 30 December 2026.
 */
export default function Analytics() {
  const navigate = useNavigate();
  const { activeEvent } = useAuth();

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);
  const [tab, setTab] = useState('day');
  // Changed to read the part shown again: the part is made anew, as it is when first shown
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
  }, [readMeetings]);

  // The meeting shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;
  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }));

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={BarChart3} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="analytics-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); setFresh(fresh + 1); }}>{say('refresh')}</Button>
          </div>

          <Tabs id="analytics" tabs={TABS} value={tab} aria-label={say('tabs.label')} onChange={setTab} />

          {tab === 'day' && <ByDay key={fresh} meetingId={chosen.id} />}
          {tab === 'groups' && <Groups key={fresh} meetingId={chosen.id} />}
          {tab === 'editors' && <Editors key={fresh} meetingId={chosen.id} />}
          {tab === 'incidents' && <Incidents key={fresh} meetingId={chosen.id} />}
          {tab === 'planning' && <Planning key={fresh} meetingId={chosen.id} />}
        </>
      )}
    </div>
  );
}
