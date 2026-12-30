import { useCallback, useEffect, useState } from 'react';
import { eventService, mediaService } from '../../services/api';
import { calendarDay } from '../../ui';
import { useAnswer } from '../useAnswer';
import { say } from './shared';

/**
 * The meeting a list of clips is of, held in the address (`event=`): the one named, else the one in
 * progress, else the newest; whoever runs the meeting may ask for every meeting's at once.
 */
export function useMeetings({ runsTheMeeting, params, setParams }) {
  const loadMeetings = useCallback(() => eventService.getAll({ per_page: 50 }), []);
  const { answer, failed, read } = useAnswer(loadMeetings);
  const meetings = answer?.data ?? [];
  const every = runsTheMeeting && params.get('event') === 'every';
  const chosen = meetings.find((one) => String(one.id) === params.get('event')) ?? (every ? null : meetings.find((one) => one.status === 'active') ?? meetings[0] ?? null);
  const meetingOptions = [
    ...(runsTheMeeting ? [{ value: 'every', label: say('meeting.every') }] : []),
    ...meetings.map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` })),
  ];

  const chooseMeeting = (value) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (value === String(chosen?.id)) next.delete('event');
    else next.set('event', value);
    next.delete('page');

    return next;
  });

  return { meetings, meetingsKnown: answer != null, meetingsFailed: failed, readMeetings: read, every, chosen, meetingOptions, chooseMeeting };
}

/** The clip opened, named in the address (`?clip=`) so that a row, Quality control or a notice can open one; its facts are read by its code */
export function useOpenedClip(params, setParams) {
  const code = params.get('clip');
  const loadClip = useCallback(() => (code ? mediaService.getOne(code) : new Promise(() => {})), [code]);
  const { answer, failed } = useAnswer(loadClip);
  const [clip, setClip] = useState(null);

  useEffect(() => {
    setClip(answer?.clip ?? null);
  }, [answer]);

  const openClip = (row) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.set('clip', row.media_id);

    return next;
  });

  const closeClip = () => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('clip');

    return next;
  });

  return { clip, setClip, clipFailed: failed, openClip, closeClip };
}

/** Turn to a page of the list, held in the address (`page=`) */
export function turnPage(setParams, to) {
  setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (to > 1) next.set('page', String(to));
    else next.delete('page');

    return next;
  });
}

/** What the server is asked for a list, from the address's names for it; empty values are not sent */
export function askOf(params, names, { eventId, perPage }) {
  const out = { per_page: perPage };

  if (eventId != null) out.event_id = eventId;

  for (const [key, name] of Object.entries(names)) {
    if (params.get(key)) out[name] = params.get(key);
  }

  return out;
}

/** A part of the address as one string, so that a read changes only when that part does */
export const keyOf = (params, keys) => keys.map((key) => `${key}=${params.get(key) ?? ''}`).join('&');
