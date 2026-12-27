import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusPill } from '../StatusPill';

describe('StatusPill', () => {
  it.each([
    ['success', 'Verified', 'text-success'],
    ['warning', 'Needs a name', 'text-warning'],
    ['danger', 'Wrong now', 'text-danger'],
    ['primary', 'To do', 'text-primary'],
  ])('shows a %s status with an icon and its word', (tone, word, look) => {
    render(<StatusPill tone={tone}>{word}</StatusPill>);

    const pill = screen.getByText(word);
    expect(pill.className).toContain(look);
    expect(pill.querySelector('svg')).not.toBeNull();
  });

  it('lets the icon go, and be replaced', () => {
    const { rerender } = render(<StatusPill tone="success">Verified</StatusPill>);
    expect(screen.getByText('Verified').querySelector('svg')).not.toBeNull();

    rerender(<StatusPill tone="success" icon={null}>Verified</StatusPill>);
    expect(screen.getByText('Verified').querySelector('svg')).toBeNull();
  });
});
