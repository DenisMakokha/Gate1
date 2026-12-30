import operations from '../../messages/operations';
import { words } from '../../messages';
import { calendarDay } from '../../ui';

const say = words(operations);

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

export { say };
