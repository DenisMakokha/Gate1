import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { ToastProvider } from '../ui';
import { AppRoutes } from '../App';
import { api } from '../services/api';
import { noteUnreachable, resetConnection } from '../services/connection';
import { signedInAs } from '../test/auth';

// Where an address leads is what is tested here, not the screens themselves
vi.mock('../pages/myday/MyDay', () => ({ default: () => <h1>My day</h1> }));
vi.mock('../pages/quality/QualityControl', () => ({ default: () => <h1>Quality control</h1> }));
vi.mock('../pages/AuditLogs', () => ({ default: () => <h1>Audit</h1> }));
vi.mock('../pages/backup/Backup', () => ({ default: () => <h1>Backup</h1> }));

const mary = (roles) => ({ id: 7, name: 'Mary', email: 'mary@example.com', roles });

function open(at) {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <AuthProvider>
        {/* As the app is put together (App.jsx): a page built on the kit confirms what it did with the kit's toast */}
        <ToastProvider>
          <AppRoutes />
        </ToastProvider>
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

    expect(await screen.findByRole('heading', { name: 'My day' })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  });

  it('the Tag form is an administrator\'s page, in their menu; a team lead is told whose it is', async () => {
    signedInAs(mary(['admin']));

    open('/tag-form');

    expect(await screen.findByRole('heading', { name: 'Tag form' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Tag form' })).toHaveAttribute('aria-current', 'page');
    expect(await screen.findByRole('heading', { name: 'File name' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    cleanup();
    signedInAs(mary(['team-lead']));

    open('/tag-form');

    expect(await screen.findByRole('heading', { name: 'This page is for administrators.' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Tag form' })).not.toBeInTheDocument();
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
    localStorage.setItem('user', JSON.stringify(mary(['editor'])));

    let answer;
    const gate = new Promise((resolve) => { answer = resolve; });
    api.defaults.adapter = async (config) => {
      await gate;

      return {
        status: 200,
        data: config.url === '/auth/me' ? { user: mary(['editor']) } : { event: null },
        statusText: '',
        headers: {},
        config,
      };
    };

    open('/');

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('heading', { name: 'My day' })).not.toBeInTheDocument();

    await act(async () => {
      answer();
    });

    expect(await screen.findByRole('heading', { name: 'My day' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('home is the role\'s own screen: an administrator lands on Oversight, an editor on their day, QA on the review queue, Broadcast on the library, the backup team on their dashboard', async () => {
    signedInAs(mary(['admin']), { answered: (url) => (url === '/events/active' ? answer(200, { event: { id: 7, name: 'Nairobi 2027', code: 'NAIROBI-2027' } }) : answer(200, {})) });

    open('/');

    expect(await screen.findByRole('heading', { name: 'Oversight' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Live operations' })).not.toBeInTheDocument();

    cleanup();
    signedInAs(mary(['editor']));

    open('/');

    expect(await screen.findByRole('heading', { name: 'My day' })).toBeInTheDocument();

    // QA lives in the review queue
    for (const role of ['qa', 'qa-lead']) {
      cleanup();
      signedInAs(mary([role]));

      open('/');

      expect(await screen.findByRole('heading', { name: 'Quality control' })).toBeInTheDocument();
    }

    // A person of Broadcast lives in the library, and it is where Home takes them
    cleanup();
    const event = { id: 7, name: 'Nairobi 2027', code: 'NAIROBI-2027' };

    signedInAs(mary(['broadcast']), { answered: (url) => (url === '/events/active' ? answer(200, { event }) : url === '/broadcast/search' ? answer(200, { event, fields: ['clip_tag'], total: 0, page: 1, pages: 0, clips: [] }) : url === '/broadcast/flagged' ? answer(200, { event, fields: ['clip_tag'], total: 0, clips: [] }) : url === '/settings' ? answer(200, []) : answer(200, {})) });

    open('/');

    expect(await screen.findByRole('heading', { name: 'Broadcast library' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Broadcast library' })).toHaveAttribute('href', '/broadcast');
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Quality control' })).not.toBeInTheDocument();

    // The backup team lives on their dashboard, and the earlier Backups address leads to it
    for (const role of ['backup-lead', 'backup']) {
      cleanup();
      signedInAs(mary([role]));

      open('/backups');

      expect(await screen.findByRole('heading', { name: 'Backup' })).toBeInTheDocument();
      expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Backup' })).toHaveAttribute('aria-current', 'page');
    }
  });

  it('a server that answers some calls and not others keeps the person and the menu', async () => {
    resetConnection();
    noteUnreachable({ maintenance: true });
    signedInAs(mary(['qa']), { answered: () => ({ status: 503, data: {} }) });

    open('/');

    expect(await screen.findByRole('heading', { name: 'Quality control' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByText('Gate 1 is being updated.')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('stored');
  });
});
