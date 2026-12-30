import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cx } from './cx';
import { Button } from './Button';
import { t } from '../messages';

const focusable = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A decision that must be made now.
 * The title says the decision, the body says what happens, and each button names its outcome
 * ("Clear card", "Keep clips"). It takes the focus when it opens and gives it back when it closes.
 *
 * @param {{
 *   open?: boolean;
 *   title?: import('react').ReactNode;
 *   children?: import('react').ReactNode;
 *   actions?: Array<{ label: import('react').ReactNode; variant?: 'primary' | 'secondary' | 'quiet' | 'danger'; busy?: boolean; busyLabel?: string; disabled?: boolean; onClick?: () => void }>;
 *   onClose?: () => void;
 *   className?: string;
 *   width?: string;
 * }} props
 */
export function Dialog({ open, title, children, actions = [], onClose, className, width = 'max-w-md' }) {
  const panel = useRef(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return undefined;

    const before = document.activeElement;
    const node = panel.current;
    const list = () => Array.from(node.querySelectorAll(focusable));

    // The dialog itself takes the focus: its title is read before any outcome is offered
    node.focus();

    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close.current?.();

        return;
      }

      if (event.key !== 'Tab') return;

      const items = list();

      // The focus stays inside; it comes back when it was taken out
      if (!items.length || !node.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0] || node).focus();

        return;
      }

      const first = items[0];
      const last = items[items.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      if (before instanceof HTMLElement) before.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-ink/40 p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx('flex max-h-[calc(100dvh-3rem)] w-full flex-col rounded-card bg-surface shadow-dialog outline-none', width, className)}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 px-6 pt-6">
          <h2 id={titleId} className="text-title text-ink">{title}</h2>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('kit.close')}
              className="-mr-2 -mt-1 rounded-control p-1 text-ink-secondary hover:bg-canvas focus-visible:outline-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {/* A tall body scrolls here, so that the outcomes below it never leave the screen */}
        <div className="min-h-0 overflow-y-auto px-6 py-4 text-body text-ink-secondary">{children}</div>
        {actions.length > 0 && (
          <div className="flex shrink-0 justify-end gap-2 px-6 pb-6">
            {actions.map((action) => (
              <Button
                key={action.label}
                variant={action.variant || 'secondary'}
                busy={action.busy}
                busyLabel={action.busyLabel}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
