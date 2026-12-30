import groups from '../../messages/groups';
import { words } from '../../messages';
import { calendarDay } from '../../ui';
import { fieldError, refusalOf } from '../refusal';
export { refusalOf, fieldError };

const say = words(groups);

/** What a page catches is the server's answer itself, its status riding along out of sight */

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

export { say };
