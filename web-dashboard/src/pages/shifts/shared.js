import shifts from '../../messages/shifts';
import { words } from '../../messages';
import { calendarDay } from '../../ui';

const say = words(shifts);

/** What a page catches is the server's answer itself, its status riding along out of sight */
const statusOf = (error) => error?.status;
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);
export const fieldError = (error, field) => (statusOf(error) === 422 ? error.errors?.[field]?.[0] ?? null : null);

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

export const STANDING_TONE = { scheduled: 'primary', active: 'success', completed: 'neutral', missed: 'danger', cancelled: 'neutral' };

/** "08:00–16:00" */
export const hoursOf = (shift) => `${shift.start_time}–${shift.end_time}`;

/** The minutes of "HH:MM" since midnight, or null */
export const minutesOf = (time) => { const found = /^(\d{1,2}):(\d{2})$/.exec(time ?? ''); return found ? Number(found[1]) * 60 + Number(found[2]) : null; };

/** Whether two stretches of hours on the same day overlap; touching does not */
export const overlaps = (aStart, aEnd, bStart, bEnd) => minutesOf(aStart) < minutesOf(bEnd) && minutesOf(aEnd) > minutesOf(bStart);

/** The name a group goes by in a list */
export const groupName = (group) => (group ? `${group.group_code ? `${group.group_code} · ` : ''}${group.name}` : '');

/** Today in the viewer's own calendar, as the server writes a day */
export const todayAsDay = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/** A day moved by so many days, as the server writes a day */
export const dayMoved = (day, by) => { const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() + by); return todayAsDay(date); };

export { say };
