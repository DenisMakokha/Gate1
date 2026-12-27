import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InlineNotice } from '../InlineNotice';
import { Button } from '../Button';

describe('InlineNotice', () => {
  it('brings a row\'s problem with its fix beside it', () => {
    render(<InlineNotice tone="warning" action={<Button size="sm" variant="quiet">Name it</Button>}>This clip still needs a name.</InlineNotice>);

    expect(screen.getByText('This clip still needs a name.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Name it' })).toBeInTheDocument();
    expect(screen.getByText('This clip still needs a name.').parentElement.querySelector('svg')).not.toBeNull();
  });
});
