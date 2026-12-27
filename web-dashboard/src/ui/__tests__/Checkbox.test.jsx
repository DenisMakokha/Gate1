import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Checkbox } from '../Checkbox';

describe('Checkbox', () => {
  it('ties its label to its box, and says when it is checked', () => {
    render(<Checkbox label="Start Gate 1 at login" defaultChecked />);

    expect(screen.getByLabelText('Start Gate 1 at login')).toBeChecked();
  });

  it('changes when the person clicks the words, and can be switched off', () => {
    const { rerender } = render(<Checkbox label="I compared it. It matches." />);

    fireEvent.click(screen.getByText('I compared it. It matches.'));
    expect(screen.getByLabelText('I compared it. It matches.')).toBeChecked();

    rerender(<Checkbox label="I compared it. It matches." disabled />);
    expect(screen.getByLabelText('I compared it. It matches.')).toBeDisabled();
  });

  it('draws its tick over its box, not in the row beside it', () => {
    // Seen in the agent's window: a step that is not on the scale pulled nothing back, and the
    // tick floated between the box and the words
    const { container } = render(<Checkbox label="Words" />);

    const tick = container.querySelector('svg');

    expect(tick.getAttribute('class')).toContain('absolute');
    expect(tick.getAttribute('class')).toContain('left-0');
  });
});
