import React from 'react';
import { AlertTriangle, CalendarCheck, Settings2, UploadCloud } from 'lucide-react';
import { cx } from '@gate1/ui';
import { t } from '../messages';

/** The window's sections (08, section 8.2): what is due now, what is going to the server, what needs the editor, and this computer */
export type TabId = 'today' | 'sync' | 'issues' | 'settings';

const tabs: Array<{ id: TabId; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'today', Icon: CalendarCheck },
  { id: 'sync', Icon: UploadCloud },
  { id: 'issues', Icon: AlertTriangle },
  { id: 'settings', Icon: Settings2 },
];

/** The tab the address asks for, in the browser while the window is built; none if it names none */
export function tabAsked(search: string): TabId {
  const asked = new URLSearchParams(search).get('tab');

  return tabs.some((tab) => tab.id === asked) ? (asked as TabId) : 'today';
}

export type SyncBadge = { /** Clips that failed and want the person */ failed: number; /** Clips going up or waiting to */ going: number };

/**
 * The way around the window, always in sight: the section you are in is filled, and Issues says
 * how many wait before you look. Sync says how many clips need a look, and otherwise how many
 * are still to go.
 */
export function Nav({ value, onChange, issues = 0, sync }: { value: TabId; onChange: (tab: TabId) => void; issues?: number; sync?: SyncBadge }) {
  const syncLook = (sync?.failed ?? 0) > 0;
  const syncGoing = !syncLook && (sync?.going ?? 0) > 0;

  return (
    <nav aria-label={t('shell.sections')} className="flex shrink-0 gap-1 border-b border-line bg-surface px-2 py-2">
      {tabs.map(({ id, Icon }) => {
        const active = id === value;
        const waiting = id === 'issues' && issues > 0;

        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            aria-label={waiting ? t('shell.nav.issuesWithCount', { n: issues }) : id === 'sync' && syncLook ? t('shell.nav.syncWithLook', { n: sync!.failed }) : id === 'sync' && syncGoing ? t('shell.nav.syncGoing', { n: sync!.going }) : undefined}
            className={cx(
              'flex h-9 items-center gap-2 rounded-control px-3 text-body transition-colors duration-press motion-reduce:transition-none',
              active ? 'bg-primary-soft font-semibold text-primary' : 'text-ink-secondary hover:bg-canvas hover:text-ink',
            )}
            onClick={() => onChange(id)}
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            {t(`shell.nav.${id}`)}
            {waiting && (
              <span aria-hidden="true" className={cx('rounded-pill px-1.5 text-caption font-semibold tabular', active ? 'bg-primary text-surface' : 'bg-warning-soft text-warning')}>{issues}</span>
            )}
            {id === 'sync' && (syncLook || syncGoing) && (
              <span aria-hidden="true" className={cx('rounded-pill px-1.5 text-caption font-semibold tabular', active ? 'bg-primary text-surface' : syncLook ? 'bg-danger-soft text-danger' : 'bg-primary-soft text-primary')}>
                {syncLook ? sync!.failed : sync!.going}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
