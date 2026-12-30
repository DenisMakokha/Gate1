import operations from '../../messages/operations';
import backup from '../../messages/backup';
import { words } from '../../messages';
import { calendarDay } from '../../ui';

const say = words(operations);
// The share on disks and the disks are said in the Backup page's own words: one name for one thing
const sayBackup = words(backup);

/** A day the server names, read from its first ten letters so that no viewer's clock moves it across midnight */
export const dayOf = (value) => (typeof value === 'string' ? calendarDay(value.slice(0, 10)) : calendarDay(value));

export { say, sayBackup };
