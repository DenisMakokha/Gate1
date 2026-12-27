import React, { useEffect, useState } from 'react';
import { cx } from './cx';
import { absoluteTime, relativeTime } from './format';

/**
 * A moment: relative while fresh ("4 s ago"), the full date in a tooltip.
 * `live` keeps it relative as time passes; `now` fixes it, for tests.
 * @param {{ value: import('react').ReactNode; now?: number; live?: boolean; className?: string }} props
 */
export function Timestamp({ value, now, live = false, className }) {
  const [tick, setTick] = useState(() => now ?? Date.now());

  useEffect(() => {
    if (!live || now !== undefined) return undefined;
    const timer = setInterval(() => setTick(Date.now()), 10_000);

    return () => clearInterval(timer);
  }, [live, now]);

  const date = value instanceof Date ? value : new Date(value);
  const valid = !Number.isNaN(date.getTime());

  return (
    <time
      dateTime={valid ? date.toISOString() : undefined}
      title={valid ? absoluteTime(date) : undefined}
      className={cx('text-caption text-ink-secondary tabular', className)}
    >
      {valid ? relativeTime(date, now ?? tick) : '—'}
    </time>
  );
}
