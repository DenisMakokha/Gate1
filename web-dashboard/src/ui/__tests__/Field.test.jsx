import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Field, TextInput } from '../Field';

function EmailField({ forceError = false }) {
  return (
    <Field id="email" label="Email" help="The one you sign in with" error="Enter the email you sign in with" forceError={forceError}>
      {(input) => <TextInput {...input} type="email" defaultValue="" />}
    </Field>
  );
}

describe('Field', () => {
  it('can offer something beside the label, as the way to a forgotten password', () => {
    render(
      <Field id="password" label="Password" aside={<a href="/forgot">Forgot password?</a>}>
        {(input) => <TextInput {...input} type="password" />}
      </Field>,
    );

    expect(screen.getByRole('link', { name: 'Forgot password?' })).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('id', 'password');
  });

  it('puts the label above, the help below, and ties them to the input', () => {
    render(<EmailField />);

    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'email');
    expect(screen.getByText('The one you sign in with')).toHaveAttribute('id', 'email-note');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-describedby', 'email-note');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the error only once the person has left the field, never while typing', async () => {
    render(<EmailField />);

    await userEvent.type(screen.getByLabelText('Email'), 'ma');
    expect(screen.queryByRole('alert')).toBeNull();

    await userEvent.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the email you sign in with');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('The one you sign in with')).toBeNull();
  });

  it('shows the error at once when the form says so, as on a failed submit', () => {
    render(<EmailField forceError />);

    expect(screen.getByRole('alert')).toHaveTextContent('Enter the email you sign in with');
  });
});
