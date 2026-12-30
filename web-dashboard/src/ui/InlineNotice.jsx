import React from 'react';
import { AlertTriangle, XCircle, CheckCircle2, Info } from 'lucide-react';
import { cx } from './cx';

const tones = {
  warning: { look: 'bg-warning-soft', Icon: AlertTriangle, iconLook: 'text-warning' },
  danger: { look: 'bg-danger-soft', Icon: XCircle, iconLook: 'text-danger' },
  success: { look: 'bg-success-soft', Icon: CheckCircle2, iconLook: 'text-success' },
  primary: { look: 'bg-primary-soft', Icon: Info, iconLook: 'text-primary' },
};

/**
 * A problem of one row, with its fix right beside it. A page that uses it for the
 * outcome of a whole form gives it `role="alert"`, so that it is announced at once.
 *
 * @param {{
 *   tone?: 'warning' | 'danger' | 'success' | 'primary';
 *   icon?: import('react').ComponentType<{ className?: string }> | null;
 *   action?: import('react').ReactNode;
 *   children?: import('react').ReactNode;
 *   className?: string;
 *   role?: string;
 *   id?: string;
 * }} props
 */
export function InlineNotice({ tone = 'warning', icon: Icon, action, className, children, ...rest }) {
  const Glyph = Icon || tones[tone].Icon;

  return (
    // The action wraps under the words where there is no room beside them: in a narrow column it squeezed a sentence to a word a line (30 December 2026)
    <div className={cx('inline-flex flex-wrap items-start gap-2 rounded-control px-3 py-2 text-caption', tones[tone].look, className)} {...rest}>
      <Glyph className={cx('mt-0.5 h-4 w-4 shrink-0', tones[tone].iconLook)} aria-hidden="true" />
      <span className="min-w-0 text-ink">{children}</span>
      {action && <span className="ml-1">{action}</span>}
    </div>
  );
}
