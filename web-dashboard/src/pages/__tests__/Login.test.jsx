import React, { useEffect } from 'react';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetConnection } from '../../services/connection';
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
    if (user) void dashboardService.getMyDay().catch(() => undefined);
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

describe('the sign-in page', () => {
  const incorrect = () => answer(422, { message: 'The provided credentials are incorrect.', errors: { email: ['The provided credentials are incorrect.'] } });

  function openSignIn(at = '/login', state) {
    return render(
      <MemoryRouter initialEntries={[{ pathname: at, state }]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="*" element={<h1>The page asked for</h1>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  function fillIn(email = 'mary@example.com', password = 'secret') {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  }

  beforeEach(() => {
    localStorage.clear();
    resetConnection();
  });

  it('names its fields, keeps the product\'s header, and offers the other ways in', () => {
    api.defaults.adapter = fakeServer(incorrect);

    openSignIn();

    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Ask for one' })).toHaveAttribute('href', '/register');
    // The server's welcome page, outside the dashboard, has the steps for the first time on this network
    expect(screen.getByRole('link', { name: 'First time here, or a warning about the certificate? The server\u2019s welcome page says what to do.' })).toHaveAttribute('href', '/');
    expect(screen.getByText('Gate 1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in', level: 1 })).toBeInTheDocument();
  });

  it('says under the field what to do about a wrong email or password, and comes back to the email', async () => {
    api.defaults.adapter = fakeServer(incorrect);

    openSignIn();
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    expect(await screen.findByRole('alert')).toHaveTextContent('The email or the password is not right. Check them and try again, or reset the password.');
    expect(screen.queryByText('The provided credentials are incorrect.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(localStorage.getItem('token')).toBeNull();
  });

  it.each([
    ['an account waiting for approval', answer(422, { message: 'Your account is waiting for approval.', errors: { email: ['Your account is waiting for approval.'] } }), 'Your account is waiting for approval.'],
    ['too many tries', answer(429, { message: 'Too many attempts.' }), 'Too many tries. Wait a minute, then try again.'],
    ['a server being worked on', answer(503, { message: 'Maintenance mode.' }), 'Gate 1 is being updated. It comes back on its own in a few minutes.'],
    ['a server that failed', answer(500, { message: 'Server Error' }), 'Gate 1 did not answer as it should. Try again; if it goes on, tell your administrator.'],
  ])('says what to do after %s, and never the machine\'s words', async (_, theAnswer, said) => {
    api.defaults.adapter = fakeServer(() => theAnswer);

    openSignIn();
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    expect(await screen.findByRole('alert')).toHaveTextContent(said);
    expect(screen.queryByText(/Server Error|Too many attempts|Maintenance/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
  });

  it('says what to do when the server cannot be reached, instead of "Network Error"', async () => {
    api.defaults.adapter = networkError;

    openSignIn();
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached. Check the network cable or the Wi-Fi, or that you are on the venue\'s network, then try again.');
  });

  it('brings the person back to the page they asked for, and to Home otherwise', async () => {
    const signedIn = () => fakeServer((url) => {
      if (url === '/auth/login') {
        return answer(200, { status: 'success', user: mary, authorization: { token: 'new', type: 'bearer', expires_in: 3600 } });
      }

      return answer(200, url === '/auth/me' ? { user: mary } : { event: null });
    });

    api.defaults.adapter = signedIn();
    const asked = openSignIn('/login', { from: '/issues?group=2' });
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    expect(await screen.findByText('The page asked for')).toBeInTheDocument();
    expect(asked.container.querySelector('form')).toBeNull();

    cleanup();
    localStorage.clear();

    api.defaults.adapter = signedIn();
    openSignIn('/login');
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    expect(await screen.findByText('The page asked for')).toBeInTheDocument();
  });

  it('sends a person who is already signed in to Home, instead of a form they do not need', async () => {
    localStorage.setItem('token', 'stored');
    localStorage.setItem('user', JSON.stringify(mary));
    api.defaults.adapter = fakeServer(() => answer(200, {}));

    const { container } = openSignIn();

    await waitFor(() => expect(container.querySelector('form')).toBeNull());
  });

  it('will not take an outside address as the page asked for', async () => {
    api.defaults.adapter = fakeServer(() => answer(200, { status: 'success', user: mary, authorization: { token: 'new', type: 'bearer', expires_in: 3600 } }));

    const { container } = openSignIn('/login', { from: '//elsewhere.example' });
    fillIn();
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form'));

    await waitFor(() => expect(container.querySelector('form')).toBeNull());
  });

  it('says it is signing in while it is, and cannot be sent twice', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const calls = [];
    api.defaults.adapter = async (config) => {
      calls.push(config.url);
      await gate;

      return { status: 200, data: { event: null }, statusText: '', headers: {}, config };
    };

    openSignIn();
    fillIn();
    const form = screen.getByRole('button', { name: 'Sign in' }).closest('form');
    fireEvent.submit(form);
    fireEvent.submit(form);

    const button = screen.getByRole('button', { name: 'Signing in…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      release();
    });

    expect(calls.filter((url) => url === '/auth/login')).toHaveLength(1);
  });
});
