import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, SearchX } from 'lucide-react';
import { cx } from './cx';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { t } from '../messages';

/**
 * Rows in a table: 50 to a page, a header that stays, the action of a row at its end.
 * A row is never clickable as a whole.
 *
 * columns: [{ key, header, align?: 'start' | 'end', width?: 'w-24' (a width class for the column), compact?: true (less padding, for a board of numbers), render?: (row) => node, sortable?: boolean }]
 * rows, rowKey(row); empty: what to show when there is nothing; caption: for assistive technology.
 *
 * Sorting: a column marked `sortable` shows its header as a button when `onSort` is given.
 * The table does not sort; the page keeps the order, so that a board can keep its own rule
 * (who needs help first) as the order nothing was asked for. `sort` is what is shown:
 * { key, dir: 'asc' | 'desc' }.
 *
 * @param {{
 *   columns: Array<{ key: string; header: import('react').ReactNode; align?: 'start' | 'end'; width?: string; compact?: boolean; render?: (row: any) => import('react').ReactNode; sortable?: boolean }>;
 *   rows: any[]; rowKey: (row: any) => string; pageSize?: number; caption?: string; empty?: import('react').ReactNode;
 *   toolbar?: import('react').ReactNode; className?: string; sort?: { key: string | null; dir: 'asc' | 'desc' } | null; onSort?: (key: string) => void;
 * }} props
 */
export function DataTable({ columns, rows, rowKey, pageSize = 50, caption, empty, toolbar, className, sort = null, onSort }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * pageSize, (current + 1) * pageSize);

  if (rows.length === 0) {
    return empty || (
      <EmptyState icon={SearchX} title="Nothing here yet">{caption}</EmptyState>
    );
  }

  return (
    <div className={cx('flex flex-col gap-3', className)}>
      {toolbar}
      <div className="overflow-auto rounded-card border border-line">
        <table className="w-full border-collapse text-body">
          {caption && <caption className="visually-hidden">{caption}</caption>}
          <thead className="sticky top-0 z-10 bg-canvas">
            <tr>
              {columns.map((column) => {
                const sorted = Boolean(sort && column.sortable && sort.key === column.key);
                const SortIcon = sorted ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown;
                const label = (
                  <>
                    {column.header}
                    {column.sortable && onSort && <SortIcon className="h-3.5 w-3.5" aria-hidden="true" />}
                  </>
                );

                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={sorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={cx('whitespace-nowrap border-b border-line py-2 text-left text-label text-ink-secondary', column.compact ? 'px-2' : 'px-4', column.align === 'end' && 'text-right', column.width)}
                  >
                    {column.sortable && onSort
                      ? (
                        <button
                          type="button"
                          onClick={() => onSort(column.key)}
                          aria-label={sorted ? undefined : `Sort by ${typeof column.header === 'string' ? column.header : column.key}`}
                          className={cx('inline-flex items-center gap-1 rounded-control hover:text-ink focus-visible:outline-2 focus-visible:outline-primary', !sorted && 'text-ink-muted')}
                        >
                          {label}
                        </button>
                      )
                      : label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={rowKey(row)} className="border-b border-line last:border-b-0 hover:bg-canvas">
                {columns.map((column) => (
                  <td key={column.key} className={cx('py-2 align-top text-ink', column.compact ? 'px-2' : 'px-4', column.align === 'end' && 'text-right', column.width)}>
                    {column.render ? column.render(row) : row[column.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <nav className="flex items-center justify-between" aria-label={caption ? `${caption}: pages` : 'Pages'}>
          <Button variant="quiet" size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            {t('kit.previous')}
          </Button>
          <span className="tabular text-caption text-ink-secondary">{t('kit.page', { page: current + 1, pages })}</span>
          <Button variant="quiet" size="sm" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
            {t('kit.next')}
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}
