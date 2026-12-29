import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach } from 'vitest';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import profileWords from '../../messages/profile';
import { words } from '../../messages';
import Profile from '../Profile';

const say = words(profileWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)) };

const ROSE = { id: 5, name: 'Rose Awiti', email: 'rose@example.com', phone: '', roles: ['editor'], is_active: true, created_at: '2026-11-02T08:00:00.000000Z' };

/** The server for the page. `onRequest` may take an answer over. */
function profileServer({ user = ROSE, onRequest } = {}) {
  const asked = [];
  // What the server holds of the person: it changes when the details are saved, so a later read agrees with it
  let kept = user;

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null };
    const askedFor = { ...call };

    asked.push(askedFor);

    const taken = onRequest?.(call);

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: kept });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === `/users/${user.id}` && call.method === 'put') return answer(config, 200, (kept = { ...kept, ...call.body }));
    if (call.url === '/auth/change-password' && call.method === 'post') {
      if (call.body.current_password === 'wrong-one') refuse(config, 400, { message: 'Current password is incorrect' });

      return answer(config, 200, { message: 'Password changed successfully' });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked, user };
}

const renderAt = () => render(<AuthProvider><ToastProvider><Profile /></ToastProvider></AuthProvider>);

afterEach(cleanup);

const card = (name) => screen.getByRole('heading', { name, level: 2 }).closest('form');

/** The shell reads the person from the server when it opens; a test waits for that, as a person would before typing */
const settled = async () => {
  await waitFor(() => expect(screen.getByTestId('profile-name')).toBeInTheDocument());
  await act(async () => { await Promise.resolve(); });
};

describe('Profile', () => {
  it('says who the person is, their roles and since when, in two parts chosen by a tab', async () => {
    profileServer();
    renderAt();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(say('title'));
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Rose Awiti');
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Editor')).toBeInTheDocument();

    const details = card(say('details.heading'));

    expect(within(details).getByLabelText(say('details.name'))).toHaveValue('Rose Awiti');
    expect(within(details).getByLabelText(say('details.email'))).toHaveValue('rose@example.com');

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.password') }));

    expect(card(say('password.heading'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: say('details.heading') })).not.toBeInTheDocument();
  });

  it('an edited detail is offered back and sent as typed; saved, the shell says the new name at once', async () => {
    const { asked } = profileServer();
    renderAt();
    await settled();

    const details = card(say('details.heading'));
    const name = within(details).getByLabelText(say('details.name'));

    fireEvent.change(name, { target: { value: 'Rose Awiti-Ochieng' } });
    fireEvent.change(within(details).getByLabelText(say('details.phone')), { target: { value: '+254 700 000 000' } });

    expect(within(details).getByRole('button', { name: say('details.save') })).toBeEnabled();
    fireEvent.click(within(details).getByRole('button', { name: say('details.cancel') }));

    expect(name).toHaveValue('Rose Awiti');
    expect(within(details).getByLabelText(say('details.phone'))).toHaveValue('');

    fireEvent.change(name, { target: { value: 'Rose Awiti-Ochieng' } });
    expect(within(details).getByRole('button', { name: say('details.save') })).toBeEnabled();
    fireEvent.click(within(details).getByRole('button', { name: say('details.save') }));

    await waitFor(() => expect(asked.find((call) => call.url === '/users/5')?.body).toEqual({ name: 'Rose Awiti-Ochieng', email: 'rose@example.com', phone: '' }), 'the phone was put back, so it is not sent');
    expect(await screen.findByText(say('details.saved'))).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('profile-name')).toHaveTextContent('Rose Awiti-Ochieng'));
    expect(JSON.parse(localStorage.getItem('user')).name).toBe('Rose Awiti-Ochieng');
  });

  it('a refusal of the details is said where the field is, and of the rest above the form', async () => {
    profileServer({ onRequest: (call) => (call.url === '/users/5' ? { status: 422, data: { message: 'The email has already been taken.', errors: { email: ['The email has already been taken.'] } } } : null) });
    renderAt();

    const details = card(say('details.heading'));

    fireEvent.change(within(details).getByLabelText(say('details.email')), { target: { value: 'someone@example.com' } });
    fireEvent.click(within(details).getByRole('button', { name: say('details.save') }));

    expect(await within(details).findByText('The email has already been taken.')).toBeInTheDocument();
    expect(screen.getByTestId('profile-name')).toHaveTextContent('Rose Awiti');

    cleanup();
    profileServer({ onRequest: (call) => (call.url === '/users/5' ? { status: 403, data: { message: 'Unauthorized' } } : null) });
    renderAt();

    const again = card(say('details.heading'));

    fireEvent.change(within(again).getByLabelText(say('details.name')), { target: { value: 'Anyone' } });
    fireEvent.click(within(again).getByRole('button', { name: say('details.save') }));

    expect(await within(again).findByText('Unauthorized')).toBeInTheDocument();
  });

  it('a password needs the one before it, eight characters and its confirmation, and each of those is said before the server is asked', async () => {
    const { asked } = profileServer();
    renderAt();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.password') }));

    const form = card(say('password.heading'));
    const change = () => within(form).getByRole('button', { name: say('password.change') });

    expect(change()).toBeDisabled();

    fireEvent.change(within(form).getByLabelText(say('password.current')), { target: { value: 'the-old-one' } });
    fireEvent.change(within(form).getByLabelText(say('password.next')), { target: { value: 'short' } });

    expect(within(form).getByText(say('password.tooShort'))).toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText(say('password.next')), { target: { value: 'a-longer-one' } });
    fireEvent.change(within(form).getByLabelText(say('password.confirm')), { target: { value: 'a-different-one' } });
    fireEvent.click(change());

    expect(await within(form).findByText(say('password.mismatch'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/auth/change-password')).toBe(false);

    fireEvent.change(within(form).getByLabelText(say('password.confirm')), { target: { value: 'a-longer-one' } });
    expect(change()).toBeEnabled();
    fireEvent.click(change());

    await waitFor(() => expect(asked.find((call) => call.url === '/auth/change-password')?.body).toEqual({ current_password: 'the-old-one', password: 'a-longer-one', password_confirmation: 'a-longer-one' }));
    expect(await screen.findByText(say('password.changed'))).toBeInTheDocument();
    expect(within(form).getByLabelText(say('password.current'))).toHaveValue('');

    // What is typed can be read while it is typed, only when the person says so
    fireEvent.change(within(form).getByLabelText(say('password.next')), { target: { value: 'another-long-one' } });
    expect(within(form).getByLabelText(say('password.next'))).toHaveAttribute('type', 'password');
    fireEvent.click(within(form).getByRole('checkbox', { name: say('password.show') }));
    expect(within(form).getByLabelText(say('password.next'))).toHaveAttribute('type', 'text');
    expect(within(form).getByRole('checkbox', { name: say('password.hide') })).toBeChecked();
  });

  it('a wrong password before this one is refused where the person can act', async () => {
    profileServer();
    renderAt();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.password') }));

    const form = card(say('password.heading'));

    fireEvent.change(within(form).getByLabelText(say('password.current')), { target: { value: 'wrong-one' } });
    fireEvent.change(within(form).getByLabelText(say('password.next')), { target: { value: 'a-longer-one' } });
    fireEvent.change(within(form).getByLabelText(say('password.confirm')), { target: { value: 'a-longer-one' } });
    fireEvent.click(within(form).getByRole('button', { name: say('password.change') }));

    expect(await within(form).findByText('Current password is incorrect')).toBeInTheDocument();
    expect(within(form).getByLabelText(say('password.current'))).toHaveValue('wrong-one');
  });
});
