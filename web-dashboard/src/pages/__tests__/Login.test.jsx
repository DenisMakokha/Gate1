import React, { useEffect } from 'react';
import { AxiosError } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { api, server } from '../../services/api';
import { dashboardService } from '../../services/api';
import { AuthProvider, useAuth } from '../../context/AuthContext';
import Login from '../Login';

const mary = { id: 7, name: 'Mary', email: 'mary@example.com', roles: ['editor'] };

function answer(status, data) {
  return { status, data };
}

/** Stands in for the server: answers each call from its address. */
function fakeServer(answerFor) {
  return async (config) => {
    const { status, data } = answerFor(config.url, config.headers?.Authorization);
    const response = { ...answer(status, data), statusText: '', headers: {}, config };

    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);
    }

    return response;
  };
}

/** A page that asks the server for something once the person is signed in. */
function PageAskingTheServer() {
  const { user } = useAuth();

  useEffect(() => {
    if (user) void dashboardService.getEditor().catch(() => undefined);
  }, [user]);

  return null;
}

function openDashboard() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <AuthProvider>
        <PageAskingTheServer />
        <Login />
      </AuthProvider>
    </MemoryRouter>,
  );
}

/** Says who is signed in, as the dashboard's frame does. */
function SignedInAs() {
  const { user } = useAuth();

  return user ? <p>Signed in as {user.name}</p> : null;
}

const networkError = async (config) => {
  throw new AxiosError('Network Error', 'ERR_NETWORK', config);
};

describe('when the server ends a sign-in', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', 'old');
    localStorage.setItem('user', JSON.stringify(mary));
  });

  it('the person is told why they must sign in again', async () => {
    // The person is known when the page opens; then the server refuses every token
    const refusesTokens = (url) => (url === '/auth/me' ? answer(200, { user: mary }) : answer(401, { message: 'Unauthenticated.' }));
    api.defaults.adapter = fakeServer(refusesTokens);
    server.defaults.adapter = fakeServer(() => answer(401, { error: 'token_unusable' }));

    openDashboard();

    expect(await screen.findByText('Your session ended. Sign in again and your work continues where it stopped.')).toBeInTheDocument();
    expect(screen.queryByText(/Mary/)).not.toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('token')).toBeNull());
  });

  it('an account that was switched off is said to be that', async () => {
    api.defaults.adapter = fakeServer((url) => (url === '/auth/me' ? answer(200, { user: mary }) : answer(401, {})));
    server.defaults.adapter = fakeServer(() => answer(403, { error: 'account_not_active' }));

    openDashboard();

    expect(await screen.findByText('Your account was switched off. Contact your administrator.')).toBeInTheDocument();
  });

  it('nothing is said when the person simply has not signed in yet', async () => {
    localStorage.clear();
    api.defaults.adapter = fakeServer(() => answer(200, { event: null }));
    server.defaults.adapter = fakeServer(() => answer(200, {}));

    openDashboard();

    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('when the dashboard opens and the server does not answer as hoped', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', 'old');
    localStorage.setItem('user', JSON.stringify(mary));
  });

  it('a server that cannot be reached does not end the sign-in: the person stays, with what was saved', async () => {
    api.defaults.adapter = networkError;

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider>
          <SignedInAs />
          <Login />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Signed in as Mary')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('old');
  });

  it('a call the server failed on does not end the sign-in either', async () => {
    api.defaults.adapter = fakeServer(() => answer(500, { message: 'Server Error' }));

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider>
          <SignedInAs />
          <Login />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Signed in as Mary')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('old');
  });

  it('an account the server refuses ends the sign-in, and the person is told why', async () => {
    api.defaults.adapter = fakeServer(() => answer(403, { error: 'account_not_active', message: 'Your account has been deactivated.' }));

    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider>
          <SignedInAs />
          <Login />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Your account was switched off. Contact your administrator.')).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('token')).toBeNull());
    expect(screen.queryByText('Signed in as Mary')).not.toBeInTheDocument();
  });
});
