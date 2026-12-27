// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SignedOutPage from '../SignedOutPage';

afterEach(() => {
  cleanup();
  delete window.gate1;
});

const refused = (status: number) => Object.assign(new Error('refused'), { response: { status, data: { message: 'Nope.' } } });

describe('signed out', () => {
  it('says why, in the window’s words for a reason it knows and plainly for one it does not', async () => {
    window.gate1 = { auth: { login: vi.fn(async () => ({})) } } as any;

    const { rerender } = render(<SignedOutPage reason="session-expired" onDone={() => undefined} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sign in');
    expect(screen.getByText('Your sign-in ran out. Sign in again to go on.')).toBeInTheDocument();
    expect(screen.getByText('Use the account your administrator made for you.')).toBeInTheDocument();

    rerender(<SignedOutPage reason="something-new" onDone={() => undefined} />);
    expect(screen.getByText('Sign in to go on.')).toBeInTheDocument();
    rerender(<SignedOutPage reason={null} onDone={() => undefined} />);
    expect(screen.getByText('Sign in to go on.')).toBeInTheDocument();
  });

  it('will not send an empty form', async () => {
    window.gate1 = { auth: { login: vi.fn(async () => ({})) } } as any;

    render(<SignedOutPage reason={null} onDone={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter your email and password.');
    expect(window.gate1!.auth!.login).not.toHaveBeenCalled();
  });

  it('signs in with what was written, trimmed, and hands over when the server agrees', async () => {
    const onDone = vi.fn();

    window.gate1 = { auth: { login: vi.fn(async () => ({ user: { id: 1, name: 'Mary' } })) } } as any;
    render(<SignedOutPage reason="revoked" onDone={onDone} />);

    expect(screen.getByText('The server ended this sign-in. Sign in again.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: '  mary@gate1.local ' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(window.gate1!.auth!.login).toHaveBeenCalledWith({ email: 'mary@gate1.local', password: 'a-secret' });
  });

  it('a wrong email or password, a server that refuses, and one that cannot be reached: each said as what it is', async () => {
    let answer = () => Promise.reject(refused(401));

    window.gate1 = { auth: { login: vi.fn(() => answer()) } } as any;

    const { rerender } = render(<SignedOutPage reason={null} onDone={() => undefined} />);
    const send = async () => {
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'mary@gate1.local' } });
      fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'x' } });
      fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    };

    await send();
    expect(await screen.findByRole('alert')).toHaveTextContent('The email or the password is not right. Check them and try again.');

    answer = () => Promise.reject(refused(403));
    rerender(<SignedOutPage reason={null} onDone={() => undefined} />);
    await send();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server did not let you in. Ask your administrator.');

    answer = () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
    rerender(<SignedOutPage reason={null} onDone={() => undefined} />);
    await send();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached. Check that you are on the venue’s network, then try again.');
  });
});
