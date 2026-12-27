import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';
import { cx } from './cx';
import { t } from '../messages';

const tones = {
  primary: { look: 'border-primary/30 bg-primary-soft', Icon: Info },
  success: { look: 'border-success/30 bg-success-soft', Icon: CheckCircle2 },
  warning: { look: 'border-warning/30 bg-warning-soft', Icon: AlertTriangle },
  danger: { look: 'border-danger/30 bg-danger-soft', Icon: XCircle },
};

/**
 * Something the person must know before continuing.
 * A sticky banner stays until it is dismissed: the caller keeps it mounted until `onDismiss`.
 */
export function Banner({ tone = 'primary', title, children, action, sticky = false, onDismiss, className, role }) {
  const { look, Icon } = tones[tone];

  return (
    <div
      role={role || (tone === 'danger' || tone === 'warning' ? 'alert' : 'status')}
      className={cx('flex items-start gap-3 rounded-card border px-4 py-3', look, className)}
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-label text-ink">{title}</p>
        {children && <div className="mt-1 text-body text-ink-secondary">{children}</div>}
        {action && <div className="mt-3">{action}</div>}
      </div>
      {sticky && onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('kit.dismiss')}
          className="rounded-control p-1 text-ink-secondary hover:bg-surface focus-visible:outline-primary"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
