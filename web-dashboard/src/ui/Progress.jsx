import React from 'react';
import { cx } from './cx';
import { formatCount } from './format';
import { t } from '../messages';

/**
 * The progress of one thing with a known size: a card, a disk, an upload.
 * Shows the number, never only the bar. show: "of" (7 of 10) | "percent" | "none".
 * `of` is the number in the caller's own words, for what is not a count: "39.0 GB of 58.3 GB".
 * @param {{ value?: number; max?: number; label?: import('react').ReactNode; of?: string; show?: 'of' | 'percent' | 'none'; tone?: 'primary' | 'success'; className?: string }} props
 */
export function Progress({ value, max = 100, label, of, show = 'of', tone = 'primary', className }) {
  const total = max > 0 ? max : 1;
  const percent = Math.max(0, Math.min(100, (value / total) * 100));
  const words = show === 'percent'
    ? t('kit.percent', { value: Math.round(percent) })
    : of ?? t('kit.of', { value: formatCount(value), max: formatCount(max) });

  return (
    <div className={cx('flex flex-col gap-1', className)}>
      {(label || show !== 'none') && (
        <div className="flex items-baseline justify-between gap-3 text-caption">
          <span className="text-ink-secondary">{label}</span>
          {show !== 'none' && <span className="tabular text-ink">{words}</span>}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={show !== 'none' ? words : undefined}
        className="h-2 w-full overflow-hidden rounded-pill bg-line"
      >
        <div
          className={cx('h-full rounded-pill transition-[width] duration-panel motion-reduce:transition-none', tone === 'success' ? 'bg-success' : 'bg-primary')}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
