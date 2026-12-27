import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Progress } from '../Progress';

describe('Progress', () => {
  it('shows the number, not only the bar', () => {
    render(<Progress value={7} max={10} label="Copied" />);

    expect(screen.getByText('Copied')).toBeInTheDocument();
    expect(screen.getByText('7 of 10')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Copied' })).toHaveAttribute('aria-valuenow', '7');
  });

  it('can speak in percent, and never passes the end', () => {
    render(<Progress value={12} max={10} label="Copied" show="percent" />);

    expect(screen.getByText('100 %')).toBeInTheDocument();
    expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '100%' });
  });

  it('can say a size in the caller’s words, where what is measured is not a count', () => {
    render(<Progress value={41_014_112_016} max={62_616_964_910} label="Copied" of="38.3 GB of 58.3 GB" />);

    expect(screen.getByText('38.3 GB of 58.3 GB')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Copied' })).toHaveAttribute('aria-valuetext', '38.3 GB of 58.3 GB');
  });

  it('is green when a thing is finished', () => {
    render(<Progress value={10} max={10} label="Copied" tone="success" />);
    expect(screen.getByRole('progressbar').firstElementChild.className).toContain('bg-success');
  });
});
