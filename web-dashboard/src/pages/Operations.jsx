import React, { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, Eye, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService } from '../services/api';
import operations from '../messages/operations';
import { Button, EmptyState, Field, InlineNotice, Select, Tabs, useToast } from '../ui';
import { Attention, Cards, Productivity, Share } from './operations/parts';
import { dayOf, say } from './operations/shared';

const TABS = [
  { key: 'attention', label: say('tabs.attention') },
  { key: 'cards', label: say('tabs.cards') },
  { key: 'backup', label: say('tabs.backup') },
  { key: 'productivity', label: say('tabs.productivity') },
];

/**
 * The Operations center (03, the operations center; 08, section 11), for the administrators, the
 * coordinator and group leaders, in four parts: what needs a person now, the cards of the meeting,
 * the share of its clips on disks, and the productivity of the day; the board of every group is
 * in Oversight. Until 30 December 2026 the server refused the coordinator three of the four parts,
 * answered a server error on the fourth, and had never answered the second.
 */
export default function Operations() {
  const navigate = useNavigate();
  const { activeEvent } = useAuth();

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);
  const [tab, setTab] = useState('attention');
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

  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${dayOf(one.start_date)}` }));

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={CalendarPlus} title={say('noMeeting.title')} action={<Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button>}>{say('noMeeting.text')}</EmptyState>
      )}

      {chosen && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="operations-meeting" label={say('meeting.label')} className="min-w-64 flex-1">
              {(input) => <Select {...input} value={String(chosen.id)} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); setFresh(fresh + 1); }}>{say('refresh')}</Button>
            <Button variant="secondary" icon={Eye} className="ml-auto" onClick={() => navigate('/oversight')}>{say('toOversight')}</Button>
          </div>

          <Tabs id="operations" tabs={TABS} value={tab} aria-label={say('tabs.label')} onChange={setTab} />

          {tab === 'attention' && <Attention key={fresh} meetingId={chosen.id} />}
          {tab === 'cards' && <Cards key={fresh} meetingId={chosen.id} />}
          {tab === 'backup' && <Share key={fresh} meetingId={chosen.id} />}
          {tab === 'productivity' && <Productivity key={fresh} meetingId={chosen.id} />}
        </>
      )}
    </div>
  );
}
