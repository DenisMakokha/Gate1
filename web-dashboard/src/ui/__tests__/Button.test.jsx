import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '../Button';

describe('Button', () => {
  it('is a primary button only when asked: filled, for the one next action', () => {
    render(<>
      <Button variant="primary">Save</Button>
      <Button variant="secondary">Cancel</Button>
      <Button variant="quiet">Skip</Button>
      <Button variant="danger">Delete</Button>
    </>);

    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('bg-primary');
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toContain('border-line-strong');
    expect(screen.getByRole('button', { name: 'Skip' }).className).toContain('text-primary');
    expect(screen.getByRole('button', { name: 'Delete' }).className).toContain('bg-danger');
  });

  it('keeps its width, cannot be pressed, and says what is happening while busy', async () => {
    const onClick = vi.fn();
    render(<Button variant="primary" busy busyLabel="Saving…" onClick={onClick}>Save</Button>);

    const button = screen.getByRole('button', { name: 'Saving…' });

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button.textContent).toContain('Saving…');
    expect(button.querySelector('.invisible').textContent).toBe('Save');

    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is a submit button only when told', () => {
    render(<Button>Next</Button>);
    expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute('type', 'button');
  });
});
