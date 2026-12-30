import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DataTable } from '../DataTable';
import { Button } from '../Button';

const columns = [
  { key: 'name', header: 'Card' },
  { key: 'clips', header: 'Clips', align: 'end' },
  { key: 'action', header: '', render: (row) => <Button size="sm" variant="quiet">Open {row.name}</Button> },
];

const rows = Array.from({ length: 51 }, (_, index) => ({ name: `SD-${String(index + 1).padStart(3, '0')}`, clips: index }));

describe('DataTable', () => {
  it('shows fifty rows to a page, with the page said in numbers', async () => {
    render(<DataTable caption="Cards" columns={columns} rows={rows} rowKey={(row) => row.name} />);

    expect(screen.getAllByRole('row')).toHaveLength(51);
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open SD-001' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open SD-051' })).toBeInTheDocument();
  });

  it('keeps the rows from being clickable as a whole, and the action at the end', () => {
    render(<DataTable columns={columns} rows={rows.slice(0, 2)} rowKey={(row) => row.name} />);

    const first = screen.getAllByRole('row')[1];
    expect(first).not.toHaveAttribute('role');
    expect(first).not.toHaveAttribute('tabindex');
    expect(first.lastElementChild).toContainElement(screen.getByRole('button', { name: 'Open SD-001' }));
    expect(screen.getByRole('columnheader', { name: 'Clips' }).className).toContain('text-right');
    // A header stands as its cells do: the browser's own default for a header is centred, which stood over every table until 30 December 2026
    expect(screen.getByRole('columnheader', { name: 'Card' }).className).toContain('text-left');
  });

  it('sorts only when the page does: the header is a button, says the direction, and leaves the order to the page', async () => {
    const order = [];
    const { container, rerender } = render(
      <DataTable caption="Cards" columns={columns.slice(0, 2).map((column) => ({ ...column, sortable: true }))} rows={rows.slice(0, 2)} rowKey={(row) => row.name} sort={{ key: null, dir: 'asc' }} onSort={(key) => order.push(key)} />,
    );

    // Nothing asked for yet: every column offers itself, none claims to be the order
    expect(screen.getByRole('button', { name: 'Sort by Card' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sort by Clips' })).toBeInTheDocument();
    expect(container.querySelectorAll('[aria-sort]')).toHaveLength(0);
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('SD-001');

    await userEvent.click(screen.getByRole('button', { name: 'Sort by Clips' }));
    expect(order).toEqual(['clips']);

    rerender(
      <DataTable caption="Cards" columns={columns.slice(0, 2).map((column) => ({ ...column, sortable: true }))} rows={[rows[1], rows[0]]} rowKey={(row) => row.name} sort={{ key: 'clips', dir: 'desc' }} onSort={(key) => order.push(key)} />,
    );

    // The sorted column is named by its header alone, and the header says which way
    expect(screen.getByRole('columnheader', { name: 'Clips' })).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('columnheader', { name: 'Card' })).not.toHaveAttribute('aria-sort');
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('SD-002');

    // A column that cannot be sorted is a plain header, even next to sorted ones
    rerender(<DataTable caption="Cards" columns={[columns[0], { ...columns[1], sortable: true }]} rows={rows.slice(0, 2)} rowKey={(row) => row.name} sort={{ key: 'clips', dir: 'asc' }} onSort={(key) => order.push(key)} />);
    expect(screen.getByRole('columnheader', { name: 'Clips' })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.queryByRole('button', { name: 'Sort by Card' })).not.toBeInTheDocument();
  });

  it('says so when there is nothing, unless told what to say', () => {
    const { rerender } = render(<DataTable columns={columns} rows={[]} rowKey={(row) => row.name} caption="Cards" />);
    expect(screen.getByRole('heading', { name: 'Nothing here yet' })).toBeInTheDocument();

    rerender(<DataTable columns={columns} rows={[]} rowKey={(row) => row.name} empty={<p>No cards match these filters</p>} />);
    expect(screen.getByText('No cards match these filters')).toBeInTheDocument();
  });
});
