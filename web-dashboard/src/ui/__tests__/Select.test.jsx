import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Select } from '../Select';

const options = [
  { value: 'win', label: 'Windows' },
  { value: 'mac', label: 'macOS' },
];

describe('Select', () => {
  it('offers the options and takes a value', async () => {
    render(<Select aria-label="System" options={options} placeholder="Choose" />);

    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: 'Choose' })).toHaveValue('');

    await userEvent.selectOptions(screen.getByLabelText('System'), 'mac');
    expect(screen.getByLabelText('System')).toHaveValue('mac');
  });

  it('turns red only when it is wrong, and hides its arrow from assistive technology', () => {
    const { rerender } = render(<Select aria-label="System" options={options} />);
    expect(screen.getByLabelText('System').className).toContain('border-line-strong');

    rerender(<Select aria-label="System" options={options} invalid />);
    expect(screen.getByLabelText('System').className).toContain('border-danger');
    expect(screen.getByLabelText('System')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('System').parentElement.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
