import { t } from '../messages';

// Between thousands: a no-break space. Measured in the 32 px display font, the
// thin space the design names (U+2009) and the narrow no-break space (U+202F)
// both added 1.4 px to 71 px, which is no separator at all; this one adds 9 px
// in every font, and keeps the number on one line.
export const THOUSANDS = '\u00a0';

/** A number people compare, grouped by thousands: 12 480 */
export function formatCount(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';

  const rounded = Math.round(Number(value));
  const sign = rounded < 0 ? '−' : '';
  const digits = String(Math.abs(rounded));

  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS);
}

/** "4 s ago" while fresh, "12 min ago" for a while, then the date itself */
export function relativeTime(value, now = Date.now()) {
  const at = value instanceof Date ? value.getTime() : new Date(value).getTime();
  const seconds = Math.max(0, Math.round((now - at) / 1000));

  if (seconds < 2) return t('time.justNow');
  if (seconds < 60) return t('time.secondsAgo', { count: seconds });
  if (seconds < 3600) return t('time.minutesAgo', { count: Math.floor(seconds / 60) });
  if (seconds < 86_400) return t('time.hoursAgo', { count: Math.floor(seconds / 3600) });
  return absoluteTime(at);
}

/** "in 30 s" for a moment still to come */
export function timeUntil(value, now = Date.now()) {
  const at = value instanceof Date ? value.getTime() : new Date(value).getTime();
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
  const at = value instanceof Date ? value : new Date(value);

  return at.toLocaleString('en-GB', TIME_FORMAT);
}

/** Whether the person asked for less motion */
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
