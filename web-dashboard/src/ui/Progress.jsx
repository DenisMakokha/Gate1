import React from 'react';
import { cx } from './cx';
import { formatCount } from './format';
import { t } from '../messages';

/** What fills the bar by what it has to say; neutral, nothing to say, is ink's secondary grey on the line-grey track */
const FILL = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', neutral: 'bg-ink-secondary' };

/**
 * The progress of one thing with a known size: a card, a disk, an upload.
 * Shows the number, never only the bar. show: "of" (7 of 10) | "percent" | "none".
 * `of` is the number in the caller's own words, for what is not a count: "39.0 GB of 58.3 GB".
 *
 * A reader is always told the words (`aria-valuetext`), shown to the eye or not: with show "none" a
 * size in bytes must not be read as a number, so a caller who hides the words passes them still
 * (until 31 December 2026 the kit set none, and a reader heard the bytes).
 *
 * tone: primary (the thing in hand) | success (finished) | warning (nearly full, nearly due) |
 * danger (too close) | neutral (nothing to say about it). Until 31 December 2026 the last three
 * were asked for by the Storage forecast and the Backup page, and every bar drew primary.
 *
 * @param {{ value?: number; max?: number; label?: import('react').ReactNode; of?: string; show?: 'of' | 'percent' | 'none'; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'neutral'; className?: string }} props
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
        aria-valuetext={words}
        className="h-2 w-full overflow-hidden rounded-pill bg-line"
      >
        <div
          className={cx('h-full rounded-pill transition-[width] duration-panel motion-reduce:transition-none', FILL[tone] ?? 'bg-primary')}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
