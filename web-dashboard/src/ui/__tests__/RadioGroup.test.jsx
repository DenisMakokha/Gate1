import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { RadioGroup } from '../RadioGroup';

const options = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No, not asked' }];

describe('RadioGroup', () => {
  it('says of its answers that they answer one question, and which is chosen', () => {
    render(<RadioGroup label="Did the person consent?" options={options} value="no" onChange={() => undefined} />);

    const group = screen.getByRole('group', { name: 'Did the person consent?' });

    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'No, not asked' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  });

  it('names the chosen answer when the person clicks its words', () => {
    const chosen = [];
    const { rerender } = render(<RadioGroup label="Consent" options={options} value={null} onChange={(value) => chosen.push(value)} />);

    fireEvent.click(screen.getByText('Yes'));

    expect(chosen).toEqual(['yes']);

    rerender(<RadioGroup label="Consent" options={options} value="yes" onChange={() => undefined} />);
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeChecked();
  });

  it('can be switched off, with one answer or all of them', () => {
    render(<RadioGroup label="Consent" options={[...options, { value: 'unknown', label: 'Not known', disabled: true }]} value="yes" disabled />);

    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
  });

  it('draws its dot over its circle, not in the row beside it', () => {
    const { container } = render(<RadioGroup label="Consent" options={options} value="yes" />);

    const dot = container.querySelector('span[aria-hidden="true"]');

    expect(dot.getAttribute('class')).toContain('absolute');
    expect(dot.getAttribute('class')).toContain('left-[3px]');
  });
});
