import { t } from '../messages';

// Between thousands: a no-break space. Measured in the 32 px display font, the
// thin space the design names (U+2009) and the narrow no-break space (U+202F)
// both added 1.4 px to 71 px, which is no separator at all; this one adds 9 px
// in every font, and keeps the number on one line.
export const THOUSANDS = '\u00a0';

/** A number people compare, grouped by thousands: 12 480. With decimals, an average keeps that many: 6.5, 11.4, and 10 when it is whole */
export function formatCount(value, decimals = 0) {
  if (value == null || Number.isNaN(Number(value))) return '—';

  const scale = 10 ** decimals;
  const rounded = Math.round(Number(value) * scale) / scale;
  const sign = rounded < 0 ? '−' : '';
  const [whole, part = ''] = String(Math.abs(rounded)).split('.');

  return sign + whole.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS) + (part ? `.${part}` : '');
}

/** A size in bytes, as the agent's window writes it too, so one file reads the same on both surfaces: 39.0 GB, 12 MB */
export function formatBytes(value) {
  const bytes = Number(value);

  if (value == null || !Number.isFinite(bytes)) return '—';
  if (bytes <= 0) return '0 B';

  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;

  if (bytes >= 10 * gb) return `${(bytes / gb).toFixed(1)} GB`;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= 10 * mb) return `${Math.round(bytes / mb)} MB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(1)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;

  return `${Math.round(bytes)} B`;
}

/** A share between 0 and 1 as a whole percent for a sentence: 0.614 → 61 */
export function percent(share) {
  return share == null ? null : Math.round(Number(share) * 100);
}

/** A server timestamp as a moment. The server writes microseconds ("…:12.638224Z"); Safari reads only three, so they are trimmed for it. */
export function parseDate(value) {
  if (value instanceof Date) return value;
  if (typeof value !== 'string') return new Date(value);

  return new Date(value.replace(/(\.\d{3})\d+(?=Z|[+-]\d{2}:?\d{2}$)/, '$1'));
}

/** "4 s ago" while fresh, "12 min ago" for a while, then the date itself */
export function relativeTime(value, now = Date.now()) {
  const at = parseDate(value).getTime();
  const seconds = Math.max(0, Math.round((now - at) / 1000));

  if (seconds < 2) return t('time.justNow');
  if (seconds < 60) return t('time.secondsAgo', { count: seconds });
  if (seconds < 3600) return t('time.minutesAgo', { count: Math.floor(seconds / 60) });
  if (seconds < 86_400) return t('time.hoursAgo', { count: Math.floor(seconds / 3600) });
  return absoluteTime(at);
}

/** "in 30 s" for a moment still to come */
export function timeUntil(value, now = Date.now()) {
  const at = parseDate(value).getTime();
  const seconds = Math.max(0, Math.round((at - now) / 1000));

  if (seconds < 60) return t('time.inSeconds', { count: seconds });
  if (seconds < 3600) return t('time.inMinutes', { count: Math.floor(seconds / 60) });
  return t('time.inHours', { count: Math.floor(seconds / 3600) });
}

// Written the same way on every machine (the system is English only, D-13), in the
// viewer's own time: the day first and the month in words, so 03/04 can never be read two ways.
const TIME_FORMAT = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' };

/** The absolute moment, for a tooltip: "27 Dec 2026, 14:02" */
export function absoluteTime(value) {
  const at = parseDate(value);

  return at.toLocaleString('en-GB', TIME_FORMAT);
}

/** The time of day of a server timestamp, as the kit writes times ("13:31"); for a list of one day */
export function timeOfDay(value) {
  if (value == null || value === '') return '—';

  const at = parseDate(value);

  return Number.isNaN(at.getTime()) ? '—' : at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/**
 * A day the server names as "YYYY-MM-DD" in the meeting's own time, written as the kit writes days ("28 Dec 2026").
 * Read from its parts and never moved across midnight by the viewer's clock.
 */
export function calendarDay(value) {
  if (value == null || value === '') return '—';

  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));

  if (parts) return new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

  const at = parseDate(value);

  return Number.isNaN(at.getTime()) ? '—' : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Whether the person asked for less motion */
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
