import myday from '../../messages/myday';
import { words } from '../../messages';
import { calendarDay, relativeTime } from '../../ui';
import { hoursOf, todayAsDay } from '../shifts/shared';

const say = words(myday);

/** The alerts in the order the page says them: footage at risk first, then a camera kept waiting, then the rest */
export const ALERT_ORDER = ['deleted_locally', 'card_overdue', 'sync_stuck', 'sync_failed', 'copy_failed', 'offline_with_undecided', 'no_encryption', 'low_disk', 'hard_disk'];

/** Red for footage at risk or a camera long kept waiting, amber for the rest; a hard disk is a fact, not a trouble */
export const toneOf = (alert, day) => (alert === 'deleted_locally' || (alert === 'card_overdue' && day?.card?.minutes > 40) ? 'danger' : alert === 'hard_disk' ? 'neutral' : 'warning');

/** The alerts that count clips, and so say one (sentenceOne) or many (sentenceMany); the others have the one sentence */
const COUNTED = ['deleted_locally', 'sync_stuck', 'sync_failed', 'copy_failed', 'offline_with_undecided'];

/** What an alert's sentence is filled with: the day's own numbers */
export const factsOf = (alert, day) => {
  const counts = day?.counts ?? {};

  switch (alert) {
    case 'deleted_locally': return { count: counts.deleted_locally ?? 0 };
    case 'card_overdue': return { card: day?.card?.label ?? '', minutes: day?.card?.minutes ?? 0 };
    case 'sync_stuck':
    case 'sync_failed': return { count: counts.sync_failed ?? 0 };
    case 'copy_failed': return { count: counts.copy_failed ?? 0 };
    case 'offline_with_undecided': return { count: counts.undecided ?? 0 };
    case 'low_disk': return { free: Math.round((day?.disk?.free_mb ?? 0) / 1024) };
    default: return {};
  }
};

/** The alerts the server named, in the page's order, each with its words */
export const alertsOf = (day) => ALERT_ORDER.filter((key) => day?.alerts?.includes(key)).map((key) => {
  const facts = factsOf(key, day);

  return {
    key, tone: toneOf(key, day), name: say(`alerts.${key}.name`),
    sentence: say(`alerts.${key}.${COUNTED.includes(key) && facts.count !== 1 ? 'sentenceMany' : 'sentenceOne'}`, facts),
  };
});

/** What the page says of a computer: its standing, and its disk in a line ("Solid-state disk · 488 GB free · locked") */
export const computerOf = (day) => {
  if (!day?.presence || (day.presence === 'off' && !day.last_seen_at)) return { standing: say('computer.never'), disk: null };
  if (day.presence === 'off') return { standing: say('computer.off'), disk: null };

  const disk = day.disk;
  const parts = disk ? [say(`computer.${disk.type ?? 'other'}`)] : [];

  if (disk?.free_mb != null) parts.push(say('computer.free', { free: `${Math.round(disk.free_mb / 1024)} GB` }));
  if (disk?.encryption != null) parts.push(say(disk.encryption ? 'computer.lockOn' : 'computer.lockOff'));

  return {
    standing: day.presence === 'online' ? say('computer.online') : say('computer.stale', { when: day.last_seen_at ? relativeTime(day.last_seen_at) : '—' }),
    disk: parts.join(' · ') || null,
  };
};

/** The day the server writes a shift on, read from its first ten letters so that no viewer's clock moves it */
export const dayLabel = (day) => calendarDay(`${day}T12:00:00`);

/**
 * What the page says of the person's shifts: the one under way today (they may leave it), the one
 * still to come today (they may arrive), the next one after today, and those of today already over.
 */
export const shiftsOf = (answer, today = todayAsDay()) => {
  const shifts = answer?.shifts ?? [];
  const ofToday = shifts.filter((one) => one.shift_date === today);
  const active = ofToday.find((one) => one.status === 'active') ?? null;
  const scheduled = ofToday.find((one) => one.status === 'scheduled') ?? null;
  const next = shifts.find((one) => one.shift_date > today && ['scheduled', 'active'].includes(one.status)) ?? null;
  const over = ofToday.filter((one) => ['completed', 'missed', 'cancelled'].includes(one.status));
  const others = shifts.filter((one) => one !== active && one !== scheduled && one !== next && !over.includes(one));

  return { active, scheduled, next, over, others, any: shifts.length > 0 };
};

/** What still stands between the person and their sign-off, a line each; nothing when nothing does */
export const waitingOf = (closeout) => [
  closeout.undecided > 0 ? (closeout.undecided === 1 ? say('closeout.oneToName') : say('closeout.manyToName', { count: closeout.undecided })) : null,
  closeout.sync_pending > 0 ? (closeout.sync_pending === 1 ? say('closeout.oneSync') : say('closeout.manySync', { count: closeout.sync_pending })) : null,
].filter(Boolean);

/** ", with Nairobi East": the group a shift is with, for the end of the sentence; nothing without one */
export const withGroup = (shift) => (shift?.group_name ? say('shift.with', { group: shift.group_name }) : '');

export { say, hoursOf };
