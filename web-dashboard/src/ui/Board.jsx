import React from 'react';
import { cx } from './cx';
import { formatCount } from './format';
import { Progress } from './Progress';
import { StatusPill } from './StatusPill';

const order = { danger: 0, warning: 1, primary: 2, success: 3, neutral: 4 };

export const urgencyLabel = {
  danger: 'Needs help now',
  warning: 'Waiting on someone',
  primary: 'Working',
  success: 'On track',
  neutral: '—',
};

/** Who needs help comes first, then alphabetical: a board that helps, never one that ranks */
export function sortForBoard(items) {
  return [...items].sort((a, b) => (order[a.urgency] - order[b.urgency]) || a.name.localeCompare(b.name));
}

/** Cards in a grid: one per group or per editor */
export function Board({ title, children, className }) {
  return (
    <section className={cx('flex flex-col gap-4', className)}>
      {title && <h2 className="text-title text-ink">{title}</h2>}
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {React.Children.toArray(children)}
      </ul>
    </section>
  );
}

/**
 * One card of the board: a name, the counts that matter, one progress bar, the most urgent status.
 * counts: [{ label, value }]; progress: { value, max, label }; urgency: danger | warning | primary | success | neutral.
 */
export function BoardCard({ name, counts = [], progress, urgency = 'neutral', footnote, className }) {
  return (
    <li className={cx('flex flex-col gap-3 rounded-card border bg-surface p-4', urgency === 'danger' ? 'border-danger' : 'border-line', className)}>
      <div className="flex flex-col items-start gap-2">
        <StatusPill tone={urgency === 'neutral' ? 'neutral' : urgency}>{urgencyLabel[urgency]}</StatusPill>
        <h3 className="break-words text-label text-ink">{name}</h3>
      </div>
      {counts.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1">
          {counts.map((count) => (
            <div key={count.label}>
              <dt className="text-caption text-ink-secondary">{count.label}</dt>
              <dd className="tabular text-body text-ink">{formatCount(count.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {progress && <Progress {...progress} />}
      {footnote && <p className="text-caption text-ink-secondary">{footnote}</p>}
    </li>
  );
}
