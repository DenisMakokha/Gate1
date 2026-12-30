import React, { useEffect, useRef, useState } from 'react';
import { cx } from './cx';
import { formatCount, prefersReducedMotion } from './format';
import { Timestamp } from './Timestamp';

/** The number shown moves from its previous value to the new one, once; at once when motion is unwelcome */
export function useAnimatedNumber(value, durationMs = 250, decimals = 0) {
  const [shown, setShown] = useState(value);
  const previous = useRef(value);

  useEffect(() => {
    const from = previous.current;
    const scale = 10 ** decimals;

    if (from === value || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      previous.current = value;
      setShown(value);

      return undefined;
    }

    const start = performance.now();
    let frame;

    const step = (time) => {
      const progress = Math.min(1, (time - start) / durationMs);
      const eased = 1 - (1 - progress) ** 3;

      setShown(Math.round((from + (value - from) * eased) * scale) / scale);

      if (progress < 1) {
        frame = requestAnimationFrame(step);
      } else {
        previous.current = value;
      }
    };

    frame = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frame);
      previous.current = value;
    };
  }, [value, durationMs]);

  return shown;
}

/**
 * A number with a label and the time it was true: nothing pretends to be current.
 * at: when the count was taken. A count without `at` is shown without a time.
 * decimals: how many an average keeps (6.5); a count has none.
 * @param {{ label?: import('react').ReactNode; value?: number; at?: number | string | Date | null; now?: number | string | Date; live?: boolean; inline?: boolean; decimals?: number; className?: string }} props
 */
export function Count({ label, value, at, now, live = false, inline = false, decimals = 0, className }) {
  const shown = useAnimatedNumber(value, 250, decimals);
  const number = <span className={cx('tabular text-ink', inline ? 'text-body font-semibold' : 'text-display')}>{formatCount(shown, decimals)}</span>;

  if (inline) {
    return (
      <span className={cx('inline-flex items-baseline gap-1 text-body', className)}>
        <span className="text-ink-secondary">{label}</span>
        {number}
        {at != null && <><span aria-hidden="true" className="text-ink-muted">·</span><Timestamp value={at} now={now} live={live} /></>}
      </span>
    );
  }

  return (
    <div className={cx('flex flex-col gap-1', className)}>
      <span className="text-label text-ink-secondary">{label}</span>
      {number}
      {at != null && <Timestamp value={at} now={now} live={live} />}
    </div>
  );
}
