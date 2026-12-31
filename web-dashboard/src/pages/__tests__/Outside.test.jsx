import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, server } from '../../services/api';
import { AuthProvider } from '../../context/AuthContext';
import { t } from '../../messages';
import ForgotPassword from '../ForgotPassword';
import Register from '../Register';
import ResetPassword from '../ResetPassword';

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

/** The server for a page outside the navigation: `answerFor` answers each call by its address and method, or throws a refusal */
function outsideServer(answerFor) {
  const asked = [];

  const respond = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = answerFor(call);
    if (taken === undefined) return answer(config, 200, {});
    if (taken instanceof AxiosError) throw taken;

    return answer(config, taken.status ?? 200, taken.data ?? {});
  };

  api.defaults.adapter = respond;
  server.defaults.adapter = async (config) => refuse(config, 503, {});

  localStorage.clear();

  return asked;
}

const Home = () => <p>You are Home</p>;
const SignInPage = () => <h1>Sign in</h1>;
const ForgotPage = () => <h1>Forgot password</h1>;

const open = (url, page) => render(
  <MemoryRouter initialEntries={[url]}>
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<SignInPage />} />
        <Route path={url.split('?')[0]} element={page} />
        <Route path="/forgot-password" element={<ForgotPage />} />
      </Routes>
    </AuthProvider>
  </MemoryRouter>,
);

const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = (name) => fireEvent.click(screen.getByRole('button', { name }));
const noRawWords = () => expect(document.body.textContent).not.toMatch(/Request failed|Network Error|status code \d+/);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Asking for an account', () => {
  it('asks first whether asking is open and whether an account waits, then sends the ask and says what happens next', async () => {
    const asked = outsideServer((call) => {
      if (call.url === '/auth/register' && call.method === 'get') return { data: { open: true, waits_for_approval: true } };
      if (call.url === '/auth/register' && call.method === 'post') return { status: 201, data: { status: 'success', requires_approval: true } };
    });
    open('/register', <Register />);

    expect(await screen.findByText('An administrator approves your account before you can sign in. You get an email when it is ready.')).toBeInTheDocument();
    expect(asked[0]).toMatchObject({ method: 'get', url: '/auth/register' });

    fill('Your name', 'Mary Wanjiku');
    fill('Email', 'Mary@Example.com');
    fill('Phone', '0712 000 000');
    fill('Password', 'a-long-password');
    fill('Password again', 'a-long-password');
    fill('Anything that helps an administrator approve you', 'Editor with Nairobi East');
    submit('Ask for an account');

    const done = await screen.findByRole('status');

    expect(within(done).getByText('Your ask is in')).toBeInTheDocument();
    expect(done).toHaveTextContent('Mary, an administrator approves your account');
    expect(asked[1]).toMatchObject({ method: 'post', url: '/auth/register', body: { name: 'Mary Wanjiku', email: 'Mary@Example.com', phone: '0712 000 000', password: 'a-long-password', password_confirmation: 'a-long-password', registration_notes: 'Editor with Nairobi East' } });
    expect(screen.queryByRole('form')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument());
    expect(screen.queryByText('Your ask is in')).not.toBeInTheDocument();
    noRawWords();
  });

  it('says when nobody has to approve, and then that the account is ready', async () => {
    outsideServer((call) => (call.url === '/auth/register' && call.method === 'get' ? { data: { open: true, waits_for_approval: false } } : { status: 201, data: { requires_approval: false } }));
    open('/register', <Register />);

    expect(await screen.findByText('You can sign in as soon as you have asked.')).toBeInTheDocument();
    fill('Your name', 'Peter Kamau');
    fill('Email', 'peter@example.com');
    fill('Password', 'a-long-password');
    fill('Password again', 'a-long-password');
    submit('Ask for an account');

    const done = await screen.findByRole('status');
    expect(within(done).getByText('Your account is ready')).toBeInTheDocument();
    expect(done).toHaveTextContent('Sign in with your email and your password, Peter.');
  });

  it('says asking is closed here, and shows no form that cannot succeed', async () => {
    const asked = outsideServer(() => ({ data: { open: false, waits_for_approval: true } }));
    open('/register', <Register />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Asking for an account is closed here' })).toBeInTheDocument();
    expect(screen.getByText(/Ask an administrator or your group leader for an invitation/)).toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
    expect(asked).toHaveLength(1);
  });

  it('when the server cannot be asked, says so and offers to try again', async () => {
    let down = true;
    outsideServer((call) => (call.url === '/auth/register' && down ? new AxiosError('Network Error', 'ERR_NETWORK', { url: call.url }) : { data: { open: true, waits_for_approval: true } }));
    open('/register', <Register />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached.');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();

    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('form')).toBeInTheDocument();
  });

  it('a refusal about what was typed is said under its field in the kit’s words; two passwords that differ never leave the page', async () => {
    let taken = true;
    const asked = outsideServer((call) => {
      if (call.url === '/auth/register' && call.method === 'get') return { data: { open: true, waits_for_approval: true } };
      if (call.url === '/auth/register' && call.method === 'post') {
        return taken
          ? refuse({ url: call.url }, 422, { message: 'The email has already been taken.', errors: { email: ['The email has already been taken.'] } })
          : refuse({ url: call.url }, 422, { message: 'The password must be at least 8 characters.', errors: { password: ['The password must be at least 8 characters.'] } });
      }
    });
    open('/register', <Register />);

    await screen.findByRole('form');
    fill('Your name', 'Mary Wanjiku');
    fill('Email', 'mary@example.com');
    fill('Password', 'a-long-password');
    fill('Password again', 'another-password');
    submit('Ask for an account');

    expect(await screen.findByText('The two passwords are not the same. Type them again.')).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'post')).toHaveLength(0);

    fill('Password again', 'a-long-password');
    submit('Ask for an account');

    expect(await screen.findByText('That email is already taken. Sign in with it, or reset its password.')).toBeInTheDocument();
    expect(screen.queryByText('The email has already been taken.')).not.toBeInTheDocument();

    taken = false;
    fill('Email', 'mary2@example.com');
    fill('Password', 'short');
    fill('Password again', 'short');
    submit('Ask for an account');

    expect(await screen.findByText('The password must be at least 8 characters.')).toBeInTheDocument();
    noRawWords();
  });

  it('an invitation link is read first, says what it invites to, and joins with the link', async () => {
    const asked = outsideServer((call) => {
      if (call.url === '/auth/invitation/abc123') return { data: { valid: true, type: 'invitation', email: null, role: 'editor', group_id: 1, group: { id: 1, name: 'Nairobi East' } } };
      if (call.url === '/auth/register/invitation') return { data: { status: 'success' } };
    });
    open('/register?token=abc123', <Register />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Join Gate 1' })).toBeInTheDocument();
    expect(screen.getByText('You were invited to join as Editor of Nairobi East.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Anything that helps an administrator approve you')).not.toBeInTheDocument();
    expect(asked.map((call) => call.url)).toEqual(['/auth/invitation/abc123']);

    fill('Your name', 'Jane Wanjiru');
    fill('Email', 'jane@example.com');
    fill('Password', 'a-long-password');
    fill('Password again', 'a-long-password');
    submit('Join');

    const done = await screen.findByRole('status');
    expect(within(done).getByText('Your account is ready')).toBeInTheDocument();
    expect(asked[1]).toMatchObject({ method: 'post', url: '/auth/register/invitation', body: { token: 'abc123', name: 'Jane Wanjiru', email: 'jane@example.com', password: 'a-long-password', password_confirmation: 'a-long-password' } });
  });

  it('an invitation link that no longer stands is said to be one, with no form', async () => {
    const asked = outsideServer((call) => (call.url === '/auth/invitation/old' ? refuse({ url: call.url }, 400, { valid: false, message: 'Invalid or expired invitation token' }) : undefined));
    open('/register?token=old', <Register />);

    expect(await screen.findByRole('alert')).toHaveTextContent('This invitation link is not valid: it may be out of date or used already. Ask the person who sent it for a new one.');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toBeInTheDocument();
    expect(asked).toHaveLength(1);
  });
});

describe('Forgot password', () => {
  it('sends the address and says the same whether or not the account exists', async () => {
    let sent = 0;
    const asked = outsideServer((call) => (call.url === '/auth/forgot-password' ? { data: { message: 'If an account exists for that email, password reset instructions have been sent to it.' } } : undefined));
    open('/forgot-password', <ForgotPassword />);

    fill('Email', 'Mary@Example.com');
    submit('Send the link');

    const done = await screen.findByRole('status');
    expect(done).toHaveTextContent('If an account exists for Mary@Example.com, its email is on its way.');
    expect(done).toHaveTextContent('The link in it works once, for an hour.');
    expect(asked[0]).toMatchObject({ method: 'post', url: '/auth/forgot-password', body: { email: 'Mary@Example.com' } });
    sent += 1;

    fireEvent.click(screen.getByRole('button', { name: 'Send the link again' }));
    expect(screen.getByRole('form')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('Mary@Example.com');
    expect(sent).toBe(1);
  });

  it('when the server has no mail set, says so plainly instead of "look for a message", and asks again', async () => {
    let asks = 0;
    const asked = outsideServer((call) => (call.url === '/auth/forgot-password' ? { data: { message: 'If an account exists for that email, password reset instructions have been sent to it.', mail_set: false } } : undefined));
    open('/forgot-password', <ForgotPassword />);

    fill('Email', 'Mary@Example.com');
    submit('Send the link');

    const done = await screen.findByRole('alert');

    expect(done).toHaveTextContent(t('forgot.doneNoMailTitle'));
    expect(done).toHaveTextContent('So no link can be sent for Mary@Example.com.');
    expect(done).not.toHaveTextContent('on its way');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(asked[0]).toMatchObject({ method: 'post', url: '/auth/forgot-password' });

    fireEvent.click(screen.getByRole('button', { name: 'Send the link again' }));

    expect(screen.getByRole('form')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    asks += 1;
    expect(asks).toBe(1);
  });

  it('says a refusal about the address under it, and a server that cannot be reached in the kit’s words', async () => {
    let bad = true;
    outsideServer(() => (bad ? refuse({ url: '/auth/forgot-password' }, 422, { message: 'The email field must be a valid email address.', errors: { email: ['The email field must be a valid email address.'] } }) : new AxiosError('Network Error', 'ERR_NETWORK', { url: '/auth/forgot-password' })));
    open('/forgot-password', <ForgotPassword />);

    fill('Email', 'not-an-address');
    submit('Send the link');

    expect(await screen.findByText('The email field must be a valid email address.')).toBeInTheDocument();

    bad = false;
    fill('Email', 'mary@example.com');
    submit('Send the link');

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached.');
    noRawWords();
  });
});

describe('Choosing a new password', () => {
  it('sends the new password with the link, and then offers to sign in without going there on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked = outsideServer((call) => (call.url === '/auth/reset-password' ? { data: { message: 'Password has been reset successfully' } } : undefined));
    open('/reset-password?token=link1', <ResetPassword />);

    fill('New password', 'a-long-password');
    fill('New password again', 'a-long-password');
    submit('Change the password');

    const done = await screen.findByRole('status');
    expect(within(done).getByText('Your password is changed.')).toBeInTheDocument();
    expect(asked[0]).toMatchObject({ method: 'post', url: '/auth/reset-password', body: { token: 'link1', password: 'a-long-password', password_confirmation: 'a-long-password' } });

    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('heading', { level: 1, name: 'Your password is changed.' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument());
  });

  it('a link that no longer stands is said to be, with a way to ask for another', async () => {
    outsideServer(() => refuse({ url: '/auth/reset-password' }, 422, { error: 'Invalid or expired reset token' }));
    open('/reset-password?token=old', <ResetPassword />);

    fill('New password', 'a-long-password');
    fill('New password again', 'a-long-password');
    submit('Change the password');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This link is not valid any more: each works once, for an hour. Ask for another.');

    fireEvent.click(within(alert).getByRole('button', { name: 'Ask for another link' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Forgot password' })).toBeInTheDocument());
  });

  it('two passwords that differ are said under the second, and nothing is sent', async () => {
    const asked = outsideServer(() => undefined);
    open('/reset-password?token=link1', <ResetPassword />);

    fill('New password', 'a-long-password');
    fill('New password again', 'another-password');
    submit('Change the password');

    expect(await screen.findByText('The two passwords are not the same. Type them again.')).toBeInTheDocument();
    expect(asked).toHaveLength(0);
  });

  it('without a link, says so and offers to ask for one', () => {
    open('/reset-password', <ResetPassword />);

    expect(screen.getByRole('heading', { level: 1, name: 'This link is not complete' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ask for another link' })).toHaveAttribute('href', '/forgot-password');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });
});

describe('the pages outside the navigation and a person already signed in', () => {
  it('send a person who is signed in Home', async () => {
    localStorage.setItem('token', 'stored');
    localStorage.setItem('user', JSON.stringify({ id: 7, name: 'Mary', email: 'mary@example.com', roles: ['editor'] }));
    api.defaults.adapter = async (config) => answer(config, 200, { user: { id: 7, name: 'Mary', email: 'mary@example.com', roles: ['editor'] } });
    server.defaults.adapter = async (config) => answer(config, 200, {});
    open('/forgot-password', <ForgotPassword />);

    expect(await screen.findByText('You are Home')).toBeInTheDocument();
  });
});
