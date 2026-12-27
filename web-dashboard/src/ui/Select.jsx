import React from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from './cx';
import { inputClass } from './Field';

/**
 * A choice among a few options (up to about twelve; above that a searchable list).
 * options: [{ value, label }]
 */
export function Select({ options, placeholder, invalid, className, id, ...rest }) {
  return (
    <span className={cx('relative inline-flex w-full', className)}>
      <select id={id} className={cx(inputClass(invalid), 'appearance-none pr-8')} aria-invalid={invalid || undefined} {...rest}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-secondary" aria-hidden="true" />
    </span>
  );
}
