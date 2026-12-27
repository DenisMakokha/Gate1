import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Stepper } from '../Stepper';

const steps = ['Welcome', 'Server', 'Sign in', 'Folder', 'This computer'];

describe('Stepper', () => {
  it('shows what is checked, where we are, and what is left', () => {
    render(<Stepper steps={steps} current={2} label="First run" />);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[2]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('Sign in').className).not.toContain('text-ink-muted');
    expect(screen.getByText('Folder').className).toContain('text-ink-muted');
    // The two that are done carry a check instead of a number
    expect(items[0].querySelector('svg')).not.toBeNull();
    expect(items[1].querySelector('svg')).not.toBeNull();
    expect(items[3].textContent).toContain('4');
  });

  it('compact, for a narrow window: names the current step alone before the eye, and keeps every name to be read', () => {
    render(<Stepper compact steps={steps} current={2} label="First run" />);

    const named = (name) => screen.getByText(name).className;

    expect(named('Sign in')).not.toContain('visually-hidden');
    for (const other of ['Welcome', 'Server', 'Folder', 'This computer']) {
      expect(named(other)).toContain('visually-hidden');
    }
  });
});
