import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Banner } from '../Banner';
import { Button } from '../Button';

describe('Banner', () => {
  it('tells what must be known, with the way out', () => {
    render(
      <Banner tone="primary" title="Showing the situation as of 14:02." action={<Button variant="quiet">Reconnect</Button>}>
        The server has not answered for a minute.
      </Banner>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Showing the situation as of 14:02.');
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('is an alert when something is wrong, and stays until dismissed when sticky', async () => {
    const onDismiss = vi.fn();
    render(<Banner tone="danger" title="This card could not be checked." sticky onDismiss={onDismiss}>Try another USB port.</Banner>);

    expect(screen.getByRole('alert')).toHaveTextContent('This card could not be checked.');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
