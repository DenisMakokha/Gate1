import React, { useId } from 'react';
import { cx } from './cx';
import { formatCount } from './format';

/**
 * A row of tabs: one of a few pages of one screen, chosen by a word. The chosen one is said by
 * its place and by the reader's tools, never by colour alone; the arrow keys move between tabs,
 * and each tab names the panel it leads to (`${id}-${key}-panel`, for a page that gives `id`).
 *
 * @param {{ tabs: Array<{ key: string, label: string, count?: number }>, value: string, onChange: (key: string) => void, id?: string, 'aria-label'?: string, className?: string }} props
 */
export function Tabs({ tabs, value, onChange, id: given, className, 'aria-label': label }) {
  const generated = useId();
  const id = given ?? generated;

  const move = (event, at) => {
    const to = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;

    if (to === null) return;

    event.preventDefault();
    const next = (to + tabs.length) % tabs.length;

    onChange(tabs[next].key);
    document.getElementById(`${id}-${tabs[next].key}`)?.focus();
  };

  return (
    <div role="tablist" aria-orientation="horizontal" aria-label={label} className={cx('inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-card border border-line bg-canvas p-1', className)}>
      {tabs.map((tab, at) => {
        const chosen = tab.key === value;

        return (
          <button
            key={tab.key}
            id={`${id}-${tab.key}`}
            type="button"
            role="tab"
            aria-selected={chosen}
            aria-controls={`${id}-${tab.key}-panel`}
            tabIndex={chosen ? 0 : -1}
            className={cx('inline-flex items-center gap-2 whitespace-nowrap rounded-pill px-4 py-2 text-label font-semibold transition-colors duration-press focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary', chosen ? 'bg-surface text-ink' : 'text-ink-secondary hover:text-ink')}
            onClick={() => onChange(tab.key)}
            onKeyDown={(event) => move(event, at)}
          >
            {tab.label}
            {tab.count != null && (
              <span className={cx('tabular rounded-pill px-1.5 text-caption', chosen ? 'bg-primary-soft text-primary' : 'bg-surface text-ink-secondary')}>
                {formatCount(tab.count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
