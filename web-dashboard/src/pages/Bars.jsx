import React from 'react';
import { calendarDay } from '../ui';

/**
 * One list of bars by day, the largest day full: the day, a bar and the number beside it, as the
 * Analytics page and Quality control show the last days. A day without a number has no bar. The
 * number beside the bar is said by `format` (a count, or bytes as the Storage forecast shows them).
 */
export function Bars({ days, field, label, empty, format = (value) => value }) {
  const most = Math.max(1, ...days.map((one) => Number(one[field]) || 0));

  return (
    <section aria-label={label} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h3 className="text-label font-semibold text-ink">{label}</h3>
      {days.length === 0 ? <p className="text-body text-ink-secondary">{empty}</p> : (
        <ul className="flex flex-col gap-1">
          {days.map((one) => (
            <li key={one.date} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3">
              <span className="text-caption tabular text-ink-secondary">{calendarDay(one.date)}</span>
              <span className="h-2 overflow-hidden rounded-pill bg-canvas" role="presentation"><span className="block h-full rounded-pill bg-primary" style={{ width: `${Math.round(((Number(one[field]) || 0) / most) * 100)}%` }} /></span>
              <span className="text-right tabular text-caption text-ink">{format(one[field])}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
