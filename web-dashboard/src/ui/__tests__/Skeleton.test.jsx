import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Skeleton, Loading } from '../Skeleton';

describe('Skeleton', () => {
  it('is the shape of the content, hidden from assistive technology', () => {
    const { container } = render(<Skeleton kind="title" />);
    expect(container.querySelector('[aria-hidden="true"]').className).toContain('animate-pulse');
  });

  it('tells assistive technology that something is loading', () => {
    render(<Loading><Skeleton kind="card" /></Loading>);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveTextContent('Loading…');
  });
});
