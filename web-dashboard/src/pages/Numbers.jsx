import React from 'react';
import { Count } from '../ui';

/** A number that is not zero is said in a colour, as the other pages say theirs */
const TONE = { warning: '[&>span:first-of-type]:text-warning', danger: '[&>span:first-of-type]:text-danger' };

/** Each number as [label, value, decimals an average keeps, the colour of one that is not zero] */
export const numbers = (items) => items.map(([label, value, decimals, tone]) => ({ label, value, decimals, tone }));

/** A row of numbers with their labels, named for assistive technology by `label` */
export function Numbers({ label, items }) {
  return (
    <section aria-label={label} className="rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        {items.map((item) => (
          <Count key={item.label} label={item.label} value={item.value ?? 0} decimals={item.decimals ?? 0} className={item.tone && item.value > 0 ? TONE[item.tone] : undefined} />
        ))}
      </div>
    </section>
  );
}
