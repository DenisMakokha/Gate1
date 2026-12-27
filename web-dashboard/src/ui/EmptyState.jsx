import React from 'react';
import { cx } from './cx';

/** What this place is for, and the action that fills it: "No cards yet. Insert a card to begin."
 * @param {{ icon?: import('react').ComponentType<{ className?: string }>; title?: import('react').ReactNode; children?: import('react').ReactNode; action?: import('react').ReactNode; className?: string }} props
 */
export function EmptyState({ icon: Icon, title, children, action, className }) {
  return (
    <div className={cx('flex flex-col items-center gap-3 rounded-card border border-dashed border-line bg-surface px-6 py-12 text-center', className)}>
      {Icon && (
        <span className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <h3 className="text-title text-ink">{title}</h3>
      {children && <p className="max-w-md text-body text-ink-secondary">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
