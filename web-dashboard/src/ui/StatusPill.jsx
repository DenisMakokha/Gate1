import React from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, Circle } from 'lucide-react';
import { cx } from './cx';

const tones = {
  success: { look: 'bg-success-soft text-success', Icon: CheckCircle2 },
  warning: { look: 'bg-warning-soft text-warning', Icon: AlertTriangle },
  danger: { look: 'bg-danger-soft text-danger', Icon: XCircle },
  primary: { look: 'bg-primary-soft text-primary', Icon: Info },
  neutral: { look: 'bg-canvas text-ink-secondary', Icon: Circle },
};

/** The words that go with a tone when a caller has none of its own */
export const toneLabel = { success: 'Done', warning: 'Waiting', danger: 'Needs attention', primary: 'To do', neutral: '—' };

/**
 * A status with an icon and a word: never colour alone.
 * tone: success | warning | danger | primary | neutral. `icon` replaces the icon; `icon={null}` leaves it out.
 * @param {{ tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger'; icon?: import('react').ComponentType<{ className?: string }> | null; className?: string; children?: import('react').ReactNode }} props
 */
export function StatusPill({ tone = 'neutral', icon, className, children }) {
  const { look, Icon } = tones[tone];
  const Glyph = icon === undefined ? Icon : icon;

  return (
    <span className={cx('inline-flex items-center gap-1 rounded-pill px-2 py-0.5 text-caption font-semibold whitespace-nowrap', look, className)}>
      {Glyph && <Glyph className="h-3.5 w-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}
