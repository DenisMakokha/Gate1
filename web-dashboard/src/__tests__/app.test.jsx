import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { AppRoutes } from '../App';
import { api } from '../services/api';
import { noteUnreachable, resetConnection } from '../services/connection';
import { signedInAs } from '../test/auth';

// Where an address leads is what is tested here, not the screens themselves
vi.mock('../pages/Dashboard', () => ({ default: () => <h1>Home</h1> }));
vi.mock('../pages/AuditLogs', () => ({ default: () => <h1>Audit</h1> }));

const mary = (roles) => ({ id: 7, name: 'Mary', email: 'mary@example.com', roles });

function open(at) {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('where an address leads', () => {
  it('a person who is not signed in is asked to sign in, and sees no menu', async () => {
    localStorage.clear();

    open('/users');

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('a page the account does not include says whose it is, keeps the menu, and offers the way back', async () => {
    signedInAs(mary(['editor']));

    open('/audit-logs');

    expect(await screen.findByRole('heading', { name: 'This page is for administrators.' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(within(menu).queryByRole('link', { name: 'Audit' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));

    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('an address that is no page says so, with the menu still there', async () => {
    signedInAs(mary(['admin']));

    open('/no-such-page');

    expect(await screen.findByRole('heading', { name: 'There is no page at this address.' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('shows the shape of a page while it is found out who is signed in, never a blank page', async () => {
    resetConnection();
    localStorage.clear();
    localStorage.setItem('token', 'stored');
    localStorage.setItem('user', JSON.stringify(mary(['admin'])));

    let answer;
    const gate = new Promise((resolve) => { answer = resolve; });
    api.defaults.adapter = async (config) => {
      await gate;

      return {
        status: 200,
        data: config.url === '/auth/me' ? { user: mary(['admin']) } : { event: null },
        statusText: '',
        headers: {},
        config,
      };
    };

    open('/');

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('heading', { name: 'Home' })).not.toBeInTheDocument();

    await act(async () => {
      answer();
    });

    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('a server that answers some calls and not others keeps the person and the menu', async () => {
    resetConnection();
    noteUnreachable({ maintenance: true });
    signedInAs(mary(['qa']), { answered: () => ({ status: 503, data: {} }) });

    open('/');

    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByText('Gate 1 is being updated.')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('stored');
  });
});
