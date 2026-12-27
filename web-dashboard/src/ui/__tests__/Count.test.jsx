import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Count } from '../Count';

const NOW = new Date('2026-12-27T14:02:04Z');

// Testing-library folds spaces when it matches text, so a number is read where it stands
const numbers = () => Array.from(document.querySelectorAll('.text-display, .inline-flex .tabular'), (node) => node.textContent);

describe('Count', () => {
  it('is a number with a label and the time it was true', () => {
    render(<Count label="Undecided" value={1742} at={new Date('2026-12-27T14:02:00Z')} now={NOW} />);

    expect(screen.getByText('Undecided')).toBeInTheDocument();
    expect(numbers()).toEqual(['1\u00a0742']);
    expect(document.querySelector('.text-display')).toHaveClass('tabular');
    expect(screen.getByText('4 s ago')).toHaveAttribute('title');
  });

  it('groups thousands with a space that does not break, and says so when there is nothing to count', () => {
    render(<>
      <Count label="Clips" value={12480} />
      <Count label="Failed" value={null} />
    </>);

    expect(numbers()).toEqual(['12\u00a0480', '—']);
    expect(screen.queryByText(/ago/)).toBeNull();
  });

  it('reads as one line when asked', () => {
    render(<Count inline label="Undecided" value={6} at={NOW} now={NOW} />);

    const line = document.querySelector('.inline-flex');
    expect(line.textContent).toContain('Undecided');
    expect(line.querySelector('.font-semibold').textContent).toBe('6');
  });
});
