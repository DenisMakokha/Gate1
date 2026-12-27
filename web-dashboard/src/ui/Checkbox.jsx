import React, { forwardRef } from 'react';
import { Check } from 'lucide-react';
import { cx } from './cx';

/**
 * A checkbox with its label beside it (docs/upgrade/08-design-system-and-ux.md, section 5).
 * For choosing: a confirmation, a setting. Where a default is always chosen, the caller sets it.
 */
export const Checkbox = forwardRef(
  /**
   * @param {import('react').InputHTMLAttributes<HTMLInputElement> & {
   *   label: import('react').ReactNode;
   *   className?: string;
   * }} props
   */
  function Checkbox({ label, className, disabled, ...rest }, ref) {
    // The tick lies over the box, wherever the box is: placed from the label, not pulled back through the gap
    return (
      <label className={cx('relative inline-flex cursor-pointer items-start gap-2.5 text-body text-ink has-disabled:cursor-not-allowed has-disabled:opacity-60', className)}>
        <input
          ref={ref}
          type="checkbox"
          disabled={disabled}
          className="peer mt-0.5 h-4 w-4 shrink-0 appearance-none rounded-control border border-line-strong bg-surface transition-colors duration-press motion-reduce:transition-none checked:border-primary checked:bg-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:bg-canvas"
          {...rest}
        />
        <Check className="pointer-events-none absolute left-0 top-0.5 h-4 w-4 text-surface opacity-0 peer-checked:opacity-100" aria-hidden="true" />
        {label}
      </label>
    );
  },
);
