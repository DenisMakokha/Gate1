import events from '../../messages/events';
import { words } from '../../messages';
import { calendarDay } from '../../ui';
import { fieldError, refusalOf } from '../refusal';
export { refusalOf, fieldError };

const say = words(events);

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

/** How a meeting's close-out stands, in words: "under way", "closed on 2 Feb 2027" */
export const closeoutOf = (meeting) => say(`closeout.${meeting?.closeout_state ?? 'not_started'}`, { day: meeting?.closed_at ? calendarDay(meeting.closed_at) : '' });

export const STANDING_TONE = { draft: 'primary', active: 'success', completed: 'neutral', archived: 'neutral' };

export const isArchived = (meeting) => meeting?.status === 'archived' || meeting?.archived_at != null;
export const isClosed = (meeting) => meeting?.closeout_state === 'closed';

/** What a page catches is the server's answer itself, its status riding along out of sight */

export { say };
