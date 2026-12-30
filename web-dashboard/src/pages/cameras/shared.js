import cameras from '../../messages/cameras';
import { words } from '../../messages';
import { calendarDay } from '../../ui';

const say = words(cameras);

/** What a page catches is the server's answer itself, its status riding along out of sight */
const statusOf = (error) => error?.status;
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);
export const fieldError = (error, field) => (statusOf(error) === 422 ? error.errors?.[field]?.[0] ?? null : null);

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

export const STANDINGS = ['active', 'inactive', 'maintenance'];
export const STANDING_TONE = { active: 'success', inactive: 'neutral', maintenance: 'warning' };

/** The number of a camera, read from its code as the server reads it: the first run of digits */
export const numberOf = (code) => (/\d+/.test(code ?? '') ? Number(/\d+/.exec(code)[0]) : null);

const CARD_TONE = { cleared: 'success', clear_ready: 'primary', copying: 'primary', quarantined: 'danger', lost: 'danger' };
export const cardTone = (status) => CARD_TONE[status] ?? 'neutral';
/** A card's standing in words; one the words do not know is said as the server names it, never as a missing word */
export const cardWord = (status) => { const word = say(`card.${status}`); return word.includes('.') ? status : word; };

export { say };
