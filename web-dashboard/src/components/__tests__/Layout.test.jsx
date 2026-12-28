import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import { AuthProvider } from '../../context/AuthContext';
import { noteAnswered, noteUnreachable, resetConnection } from '../../services/connection';
import { api } from '../../services/api';
import { ROLES, everyPage, helpPage, navigation, navigationFor, ownPages, pageAt } from '../../navigation';
import { fakeServer, signedInAs } from '../../test/auth';
import Layout from '../Layout';

const mary = (roles) => ({ id: 7, name: 'Mary', email: 'mary@example.com', roles });

function WhereAmI() {
  const { pathname } = useLocation();

  return pathname === '/login' ? <p>The sign-in page</p> : <Layout><h1>A page</h1></Layout>;
}

function open(at, user) {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<WhereAmI />} />
          <Route path="*" element={<WhereAmI />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('the navigation, by role', () => {
  const orderOf08 = ['Home', 'Meeting', 'Review', 'Storage', 'People', 'System'];

  it.each([
    ['admin', ['Home', 'Meeting', 'Review', 'Storage', 'People', 'System']],
    ['team-lead', ['Home', 'Meeting', 'Review', 'Storage', 'People', 'System']],
    ['group-leader', ['Home', 'Meeting', 'Review', 'People', 'System']],
    ['qa-lead', ['Home', 'Review', 'People']],
    ['qa', ['Home', 'Review']],
    ['backup-lead', ['Home', 'Storage', 'People']],
    ['backup', ['Home', 'Storage']],
    ['broadcast', ['Home', 'Review']],
    ['editor', ['Home']],
  ])('%s sees the groups %j, in the order of 08 and no other', (role, groups) => {
    const shown = navigationFor([role]).map((group) => group.name);

    expect(shown).toEqual(groups);
    expect(orderOf08.filter((name) => shown.includes(name))).toEqual(shown);
  });

  it('gives every page one place, one address, and roles the server knows', () => {
    const pages = everyPage();
    const paths = pages.map((page) => page.path);

    expect(new Set(paths).size).toBe(pages.length);
    expect(paths).not.toContain('/profile');
    expect(ownPages.map((page) => page.path)).toEqual(['/notifications', '/profile']);

    for (const page of [...pages, ...ownPages.filter((page) => page.roles)]) {
      expect(page.page, page.path).toBeTypeOf('function');
      expect(page.roles.length, page.path).toBeGreaterThan(0);
      for (const role of page.roles || []) expect(ROLES).toContain(role);
    }
  });

  it('lists pages in a group only for roles the group is for', () => {
    for (const group of navigation) {
      for (const role of ROLES) {
        const mine = navigationFor([role]).find((shown) => shown.name === group.name);

        for (const page of group.items) {
          expect(Boolean(mine?.items.includes(page)), `${role} on ${page.path}`).toBe(page.roles.includes(role));
        }
      }
    }
  });

  it('finds the page at an address, and says when there is none', () => {
    expect(pageAt('/issues').name).toBe('Issues');
    expect(pageAt(helpPage.path).name).toBe('Help');
    expect(pageAt('/no-such-page')).toBeNull();
    expect(pageAt('/')).toBe(navigation[0].items[0]);
  });
});

describe('the frame', () => {
  it('shows a group leader their pages and no others, in words, with the page they are on marked', async () => {
    signedInAs(mary(['group-leader']));
    noteAnswered();

    open('/issues', mary(['group-leader']));

    const menu = await screen.findByRole('navigation', { name: 'Main' });

    expect(within(menu).getByText('Meeting')).toBeInTheDocument();
    expect(within(menu).getByText('Review')).toBeInTheDocument();
    expect(within(menu).getByText('Users')).toBeInTheDocument();
    expect(within(menu).queryByText('Storage')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Events')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Media library')).not.toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Issues' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu).getByRole('link', { name: 'Help' })).toBeInTheDocument();
  });

  it('shows an editor Home and Help, and nothing of the meeting', async () => {
    signedInAs(mary(['editor']));

    open('/', mary(['editor']));

    const menu = await screen.findByRole('navigation', { name: 'Main' });
    const links = within(menu).getAllByRole('link').map((link) => link.textContent);

    expect(links).toEqual(['Home', 'Help']);
  });

  it('says who is signed in and what they are, and lets them skip to the content', async () => {
    signedInAs(mary(['team-lead', 'qa-lead']));

    const { container } = open('/', mary(['team-lead', 'qa-lead']));

    expect(await screen.findByText('Team lead · QA lead')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to the content' })).toHaveAttribute('href', '#content');
    expect(container.querySelector('main#content')).toBeInTheDocument();
  });

  it('signs out when asked, and comes to the sign-in page', async () => {
    const mine = signedInAs(mary(['admin']));

    open('/', mary(['admin']));

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));

    expect(await screen.findByText('The sign-in page')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBeNull();
    expect(mine.calls).toContain('/auth/logout');
  });

  it('is opened and closed by the menu button, and closes when a page is chosen', async () => {
    signedInAs(mary(['admin']));

    open('/', mary(['admin']));

    const button = await screen.findByRole('button', { name: 'Open the menu' });
    const closers = () => screen.getAllByRole('button', { name: 'Close the menu' });

    // Closed: the menu's own cross is in the tree, and nothing covers the page
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(closers()).toHaveLength(1);

    // Open: the page behind is covered, and pressing the cover closes the menu
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(closers()).toHaveLength(2);
    fireEvent.click(closers()[1]);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(closers()).toHaveLength(1);

    fireEvent.click(button);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Users' }));
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });
});

describe('when the server is gone', () => {
  const gone = async (config) => {
    throw new AxiosError('Network Error', 'ERR_NETWORK', config);
  };

  beforeEach(() => {
    // What was learned about the server in an earlier case does not carry over
    resetConnection();
  });

  it('says so, as of the last answer, and leaves when the server answers again', async () => {
    noteAnswered(new Date(2026, 11, 27, 14, 2).getTime());
    signedInAs(mary(['admin']));
    // The person is signed in, and now nothing reaches the server
    api.defaults.adapter = gone;

    open('/', mary(['admin']));

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('The server could not be reached.');
    expect(banner).toHaveTextContent('Showing the situation as of 27 Dec 2026, 14:02. The dashboard asks again on its own.');

    // Still signed in: a server that cannot be reached does not end a sign-in
    expect(await screen.findByText('Administrator')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('stored');

    const back = fakeServer(() => ({ status: 200, data: {} }));
    api.defaults.adapter = back.adapter;

    fireEvent.click(within(banner).getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(back.calls).toEqual(['/auth/me']);
  });

  it('asks again on its own while the server is being worked on, and stops when it is back', async () => {
    const asked = vi.spyOn(globalThis, 'setInterval');
    const stopped = vi.spyOn(globalThis, 'clearInterval');
    // The dashboard's own keep-fresh timer is not the one being counted
    stopped.mockClear();

    noteUnreachable({ maintenance: true });
    signedInAs(mary(['admin']));
    api.defaults.adapter = fakeServer(() => ({ status: 503, data: { message: 'Maintenance mode' } })).adapter;

    open('/', mary(['admin']));

    expect(await screen.findByText('Gate 1 is being updated.')).toBeInTheDocument();
    expect(screen.getByText(/Nothing on this page has been checked with the server in this visit\./)).toBeInTheDocument();
    expect(asked.mock.calls.map((call) => call[1])).toContain(15_000);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    // The server is back: the banner goes, and with it the asking
    api.defaults.adapter = fakeServer(() => ({ status: 200, data: {} })).adapter;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Gate 1 is being updated.')).not.toBeInTheDocument());

    expect(stopped.mock.calls.length).toBeGreaterThan(0);
    asked.mockRestore();
    stopped.mockRestore();
  });
});
