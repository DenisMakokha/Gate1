import React from 'react';
import { Check } from 'lucide-react';
import { cx } from './cx';

/**
 * The steps of a flow that is made once, such as the agent's first run:
 * what is checked, where we are, what is left.
 *
 * `compact` is for a narrow window, such as the agent's: only the current step is named
 * before the eye; every name is still read aloud.
 *
 * @param {{ steps: string[]; current: number; label?: string; compact?: boolean; className?: string }} props
 */
export function Stepper({ steps, current, label, compact = false, className }) {
  return (
    <ol className={cx('flex flex-wrap items-center gap-y-2', className)} aria-label={label}>
      {steps.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'todo';

        return (
          <li
            key={step}
            className="flex items-center"
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span
              className={cx(
                'grid h-6 w-6 shrink-0 place-items-center rounded-full text-caption font-semibold',
                state === 'done' && 'bg-success text-surface',
                state === 'current' && 'bg-primary text-surface',
                state === 'todo' && 'border border-line-strong bg-surface text-ink-secondary',
              )}
              aria-hidden="true"
            >
              {state === 'done' ? <Check className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <span className={cx('ml-2 text-label', state === 'todo' ? 'text-ink-muted' : 'text-ink', compact && state !== 'current' && 'visually-hidden')}>{step}</span>
            {index < steps.length - 1 && (
              <span className={cx('mx-3 h-px w-6', state === 'done' ? 'bg-success' : 'bg-line')} aria-hidden="true" />
            )}
          </li>
        );
      })}
    </ol>
  );
}
