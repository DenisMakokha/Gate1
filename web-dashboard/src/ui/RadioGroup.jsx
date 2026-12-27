import React, { useId } from 'react';
import { cx } from './cx';

/**
 * A choice of one answer among two or three, where one is always picked (docs/upgrade/08-design-system-and-ux.md,
 * section 5): yes or no. The question is the group's name; each answer is its own label, and the
 * arrow keys move between them, as a radio group does.
 *
 * options: [{ value, label, disabled? }]
 *
 * @param {{
 *   label?: import('react').ReactNode;
 *   help?: import('react').ReactNode;
 *   options: { value: string; label: import('react').ReactNode; disabled?: boolean }[];
 *   value: string | null | undefined;
 *   onChange?: (value: string) => void;
 *   name?: string;
 *   disabled?: boolean;
 *   className?: string;
 * }} props
 */
export function RadioGroup({ label, help, options, value, onChange, name: givenName, disabled = false, className }) {
  const name = givenName ?? useId();

  return (
    // A fieldset is the one element that says of several controls that they answer one question
    <fieldset className={cx('flex min-w-0 flex-col gap-1', className)} disabled={disabled}>
      {label && <legend className="text-label text-ink">{label}</legend>}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="relative inline-flex cursor-pointer items-center gap-2.5 text-body text-ink has-disabled:cursor-not-allowed has-disabled:opacity-60"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={option.disabled}
              onChange={() => onChange?.(option.value)}
              className="peer mt-0.5 h-4 w-4 shrink-0 appearance-none rounded-full border border-line-strong bg-surface transition-colors duration-press motion-reduce:transition-none checked:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary disabled:bg-canvas"
            />
            {/* The dot lies over the circle, wherever the circle is: placed from the label, like the checkbox's tick */}
            <span aria-hidden="true" className="pointer-events-none absolute left-[3px] top-[5px] h-2.5 w-2.5 rounded-full bg-primary opacity-0 peer-checked:opacity-100" />
            {option.label}
          </label>
        ))}
      </div>
      {help && <p className="text-caption text-ink-secondary">{help}</p>}
    </fieldset>
  );
}
