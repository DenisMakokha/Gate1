import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Board, BoardCard, sortForBoard } from '../Board';

describe('Board', () => {
  it('gives each card a name, the counts that matter, one bar and its most urgent status', () => {
    render(
      <Board title="Groups">
        <BoardCard name="Alpha" counts={[{ label: 'Clips', value: 120 }, { label: 'Undecided', value: 6 }]} progress={{ value: 114, max: 120, label: 'Named' }} urgency="warning" />
      </Board>,
    );

    expect(screen.getByRole('heading', { name: 'Groups' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Named' })).toHaveAttribute('aria-valuenow', '114');
    expect(screen.getByText('Waiting on someone').querySelector('svg')).not.toBeNull();
  });

  it('puts who needs help first, then alphabetical, and never ranks anyone', () => {
    const sorted = sortForBoard([
      { name: 'Zeta', urgency: 'success' },
      { name: 'Beta', urgency: 'danger' },
      { name: 'Alpha', urgency: 'success' },
      { name: 'Gamma', urgency: 'warning' },
      { name: 'Delta', urgency: 'danger' },
    ]);

    expect(sorted.map((card) => card.name)).toEqual(['Beta', 'Delta', 'Gamma', 'Alpha', 'Zeta']);
  });
});
