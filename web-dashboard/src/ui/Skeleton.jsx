import React from 'react';
import { cx } from './cx';
import { t } from '../messages';

const shapes = {
  text: 'h-4 rounded-control',
  title: 'h-6 w-2/3 rounded-control',
  circle: 'h-10 w-10 rounded-full',
  card: 'h-24 rounded-card',
  button: 'h-[var(--control-height)] w-24 rounded-control',
};

/** The shape of the content while it loads. Never a spinner on a whole page.
 * @param {{ kind?: 'text' | 'title' | 'circle' | 'card' | 'button'; width?: string | number; className?: string; style?: import('react').CSSProperties }} props
 */
export function Skeleton({ kind = 'text', width, className, style }) {
  return (
    <div
      aria-hidden="true"
      className={cx('animate-pulse bg-line motion-reduce:animate-none', shapes[kind], className)}
      style={{ ...(width ? { width } : {}), ...style }}
    />
  );
}

/** Wraps what is loading: tells assistive technology so, and hides the shapes from it */
export function Loading({ label, children }) {
  return (
    <div role="status" aria-busy="true">
      <span className="visually-hidden">{label || t('kit.loading')}</span>
      <div aria-hidden="true">{children}</div>
    </div>
  );
}
