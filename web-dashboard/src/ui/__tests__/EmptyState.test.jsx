import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Camera } from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { Button } from '../Button';

describe('EmptyState', () => {
  it('says what this place is for and shows the action that fills it', () => {
    render(
      <EmptyState icon={Camera} title="No cards yet" action={<Button variant="primary">Copy all</Button>}>
        Insert a card to begin.
      </EmptyState>,
    );

    expect(screen.getByRole('heading', { name: 'No cards yet' })).toBeInTheDocument();
    expect(screen.getByText('Insert a card to begin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy all' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy all' }).className).toContain('bg-primary');
  });
});
