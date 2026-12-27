import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, SearchX } from 'lucide-react';
import { cx } from './cx';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { t } from '../messages';

/**
 * Rows in a table: 50 to a page, a header that stays, the action of a row at its end.
 * A row is never clickable as a whole.
 *
 * columns: [{ key, header, align?: 'start' | 'end', render?: (row) => node }]
 * rows, rowKey(row); empty: what to show when there is nothing; caption: for assistive technology.
 */
export function DataTable({ columns, rows, rowKey, pageSize = 50, caption, empty, toolbar, className }) {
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
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx('border-b border-line px-4 py-2 text-label text-ink-secondary', column.align === 'end' && 'text-right')}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={rowKey(row)} className="border-b border-line last:border-b-0 hover:bg-canvas">
                {columns.map((column) => (
                  <td key={column.key} className={cx('px-4 py-2 align-top text-ink', column.align === 'end' && 'text-right')}>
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
