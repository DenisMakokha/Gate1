import React, { useId, useState } from 'react';
import { cx } from './cx';

/** The look of every text control of the kit */
export const inputClass = (invalid) => cx(
  'w-full h-9 rounded-control border bg-surface px-3 text-body text-ink placeholder:text-ink-muted',
  'focus:outline-none focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-1',
  'disabled:bg-canvas disabled:text-ink-muted',
  invalid ? 'border-danger' : 'border-line-strong',
);

/**
 * A field: the label above, help below, the error in place in red.
 *
 * The error is shown once the person has left the field (`touched`), or at
 * once when the form says so (`forceError`): nothing turns red while they type.
 */
export function Field({ id: givenId, label, help, error, forceError = false, required = false, children, className }) {
  const id = givenId || useId();
  const [touched, setTouched] = useState(false);
  const noteId = `${id}-note`;
  const showError = Boolean(error) && (touched || forceError);

  return (
    <div className={cx('flex flex-col gap-1', className)} onBlurCapture={() => setTouched(true)}>
      <label htmlFor={id} className="text-label text-ink">
        {label}
        {required && <span className="text-primary" aria-hidden="true"> *</span>}
      </label>
      {children({ id, invalid: showError, 'aria-describedby': showError || help ? noteId : undefined })}
      {showError ? (
        <p id={noteId} className="text-caption text-danger flex items-start gap-1" role="alert">
          {error}
        </p>
      ) : help ? (
        <p id={noteId} className="text-caption text-ink-secondary">{help}</p>
      ) : null}
    </div>
  );
}

/** A one-line text field */
export function TextInput({ invalid, className, ...rest }) {
  return <input className={cx(inputClass(invalid), className)} aria-invalid={invalid || undefined} {...rest} />;
}

/** A field of several lines */
export function TextArea({ invalid, className, rows = 4, ...rest }) {
  return <textarea rows={rows} className={cx(inputClass(invalid), 'h-auto py-2', className)} aria-invalid={invalid || undefined} {...rest} />;
}
