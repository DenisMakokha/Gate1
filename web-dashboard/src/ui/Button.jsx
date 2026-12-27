import React, { forwardRef } from 'react';
import { cx } from './cx';

const variants = {
  // The one filled button of a screen: the next thing to do
  primary: 'bg-primary text-surface border-transparent hover:bg-primary-hover',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-canvas',
  quiet: 'bg-transparent text-primary border-transparent hover:bg-primary-soft',
  // Red, and never next to the primary action
  danger: 'bg-danger text-surface border-transparent hover:opacity-90',
};

// As tall as the surface's token says: 36 px in the dashboard, 40 px in the agent's window
const sizes = {
  md: 'h-[var(--control-height)] px-4',
  sm: 'h-8 px-3',
};

/**
 * A button (docs/upgrade/08-design-system-and-ux.md, section 5).
 *
 * variant: primary | secondary | quiet | danger. A busy button keeps its width,
 * cannot be pressed, and says what is happening in `busyLabel`.
 */
export const Button = forwardRef(
  /**
   * @param {import('react').ButtonHTMLAttributes<HTMLButtonElement> & {
   *   variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
   *   size?: 'md' | 'sm';
   *   busy?: boolean;
   *   busyLabel?: string;
   *   icon?: import('react').ComponentType<{ className?: string }>;
   *   className?: string;
   *   children?: import('react').ReactNode;
   * }} props
   */
  function Button(
    { variant = 'secondary', size = 'md', busy = false, busyLabel, icon: Icon, type = 'button', className, children, disabled, ...rest },
    ref,
  ) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-label={busy && busyLabel ? busyLabel : undefined}
      className={cx(
        'relative inline-grid place-items-center rounded-control border text-label whitespace-nowrap select-none',
        'transition-colors duration-press motion-reduce:transition-none',
        'disabled:opacity-60 disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      <span className={cx('inline-flex items-center gap-2', busy && 'invisible')} aria-hidden={busy || undefined}>
        {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
        {children}
      </span>
      {busy && (
        <span className="absolute inset-0 inline-flex items-center justify-center gap-2 px-4" aria-hidden="true">
          {busyLabel || children}
        </span>
      )}
    </button>
  );
  },
);
