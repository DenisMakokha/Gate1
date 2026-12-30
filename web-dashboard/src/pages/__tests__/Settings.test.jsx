import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import settingsWords from '../../messages/settings';
import { words } from '../../messages';
import Settings from '../Settings';
import { KEPT } from '../settings/Mail';

const say = words(settingsWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };

const GENERAL = { app_name: 'Gate 1 System', app_url: '', app_url_in_use: 'https://gate1.local/dashboard', require_approval: true, allow_self_registration: true };
const SMTP = { smtp_host: 'smtp.example.com', smtp_port: 587, smtp_username: 'gate1@example.com', smtp_password: '••••••••', smtp_encryption: 'tls', smtp_from_address: 'gate1@example.com', smtp_from_name: 'Gate 1' };

/** The server for the page: both parts and every change, each overridable. */
function settingsServer({ who = ADMIN, general = GENERAL, smtp = SMTP, onRequest } = {}) {
  const asked = [];

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null };

    asked.push(call);

    const taken = onRequest?.(call);

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: who });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === '/settings/general' && call.method === 'get') return answer(config, 200, general);
    if (call.url === '/settings/smtp' && call.method === 'get') return answer(config, 200, smtp);
    if (call.url === '/settings/general' && call.method === 'put') return answer(config, 200, { message: 'General settings updated successfully' });
    if (call.url === '/settings/smtp' && call.method === 'put') return answer(config, 200, { message: 'SMTP settings updated successfully' });
    if (call.url === '/settings/smtp/test') return answer(config, 200, { success: true, message: 'Test email sent successfully to rose@example.com' });

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

/** No word is shown as the name it is kept under ("general.saved"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][a-zA-Z]*\b(?!\.[a-z])/);

const renderAt = () => render(<AuthProvider><ToastProvider><Settings /></ToastProvider></AuthProvider>);

afterEach(cleanup);

describe('Settings, for an administrator', () => {
  it('reads both parts; the general part says the address in use and what each switch does, and the mail part shows a kept password as kept', async () => {
    settingsServer();
    renderAt();

    const general = await screen.findByRole('region', { name: say('general.heading') });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(screen.getByRole('tab', { name: say('tabs.general') })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(within(general).getByLabelText(say('general.appName'))).toHaveValue('Gate 1 System'));

    // No real address is kept: the field is empty and the one in use is said, never shown as a setting
    const url = within(general).getByLabelText(say('general.appUrl'));

    expect(url).toHaveValue('');
    expect(url).toHaveAttribute('placeholder', say('general.appUrlPlaceholder', { url: 'https://gate1.local/dashboard' }));
    expect(within(general).getByText(say('general.appUrlHelp', { url: 'https://gate1.local/dashboard' }))).toBeInTheDocument();
    expect(within(general).getByRole('checkbox', { name: say('general.selfRegistration') })).toBeChecked();
    expect(within(general).getByRole('checkbox', { name: say('general.approval') })).toBeChecked();
    expect(within(general).getByText(say('general.approvalHelp'))).toBeInTheDocument();
    noRawWords();

    // No third part: the page before promised session management and a second factor, with nothing behind them
    expect(screen.getAllByRole('tab')).toHaveLength(2);

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.mail') }));
    const mail = await screen.findByRole('region', { name: say('mail.heading') });

    await waitFor(() => expect(within(mail).getByLabelText(say('mail.server'))).toHaveValue('smtp.example.com'));
    expect(within(mail).getByLabelText(say('mail.port'))).toHaveValue(587);
    expect(within(mail).getByLabelText(say('mail.password'))).toHaveValue('');
    expect(within(mail).getByText(say('mail.passwordKept'))).toBeInTheDocument();
    noRawWords();
  });

  it('the general settings are saved together with the switches as the server reads them; what it refuses is said at the field', async () => {
    let tries = 0;
    const { asked } = settingsServer({ onRequest: (call) => (call.url === '/settings/general' && call.method === 'put' && ++tries === 1 ? { status: 422, data: { message: "The dashboard's address is not an address.", errors: { app_url: ["The dashboard's address is not an address."] } } } : null) });
    renderAt();

    const general = await screen.findByRole('region', { name: say('general.heading') });
    // The answer is in before anything is typed: arriving later, it would overwrite what was typed
    await waitFor(() => expect(within(general).getByLabelText(say('general.appName'))).toHaveValue('Gate 1 System'));

    fireEvent.change(within(general).getByLabelText(say('general.appName')), { target: { value: 'Gate 1' } });
    fireEvent.change(within(general).getByLabelText(say('general.appUrl')), { target: { value: 'not an address' } });
    fireEvent.click(within(general).getByRole('checkbox', { name: say('general.approval') }));
    fireEvent.click(within(general).getByRole('button', { name: say('general.save') }));

    expect(await within(general).findByText("The dashboard's address is not an address.")).toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/settings/general' && call.method === 'put').at(-1).body).toEqual({ app_name: 'Gate 1', app_url: 'not an address', require_approval: false, allow_self_registration: true });

    fireEvent.change(within(general).getByLabelText(say('general.appUrl')), { target: { value: 'https://dashboard.gate1.local' } });
    fireEvent.click(within(general).getByRole('button', { name: say('general.save') }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/settings/general' && call.method === 'put').at(-1).body).toEqual({ app_name: 'Gate 1', app_url: 'https://dashboard.gate1.local', require_approval: false, allow_self_registration: true }));
    expect(await screen.findByText(say('general.saved'))).toBeInTheDocument();
  });

  it('what the server refuses of the mail settings is said at its field, and nothing else; the lead no longer promises a mail for an invitation', async () => {
    let tries = 0;
    const { asked } = settingsServer({ smtp: { ...SMTP, smtp_from_address: '' }, onRequest: (call) => (call.url === '/settings/smtp' && call.method === 'put' && ++tries === 1 ? { status: 422, data: { message: 'Say the from address.', errors: { smtp_from_address: ['Say the from address.'] } } } : null) });
    renderAt();

    fireEvent.click(await screen.findByRole('tab', { name: say('tabs.mail') }));
    const mail = await screen.findByRole('region', { name: say('mail.heading') });
    await waitFor(() => expect(within(mail).getByLabelText(say('mail.server'))).toHaveValue('smtp.example.com'));

    // Until 31 December 2026 the lead said the server writes when someone is invited by mail, which it no longer does
    expect(within(mail).getByText(say('mail.lead'))).toBeInTheDocument();
    expect(say('mail.lead')).not.toMatch(/invited/);

    fireEvent.change(within(mail).getByLabelText(say('mail.security')), { target: { value: 'tls' } });
    fireEvent.click(within(mail).getByRole('button', { name: say('mail.save') }));

    expect(await within(mail).findByText('Say the from address.')).toBeInTheDocument();
    expect(screen.queryByText(say('mail.refused'))).not.toBeInTheDocument();
    expect(screen.queryByText(say('mail.saved'))).not.toBeInTheDocument();

    fireEvent.change(within(mail).getByLabelText(say('mail.fromAddress')), { target: { value: 'gate@example.com' } });
    fireEvent.click(within(mail).getByRole('button', { name: say('mail.save') }));

    expect(await screen.findByText(say('mail.saved'))).toBeInTheDocument();
    expect(within(mail).queryByText('Say the from address.')).not.toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/settings/smtp' && call.method === 'put')).toHaveLength(2);
    noRawWords();
  });

  it('the mail settings are saved with a kept password kept, and with a new one when one is typed', async () => {
    const { asked } = settingsServer();
    renderAt();

    fireEvent.click(await screen.findByRole('tab', { name: say('tabs.mail') }));
    const mail = await screen.findByRole('region', { name: say('mail.heading') });
    await waitFor(() => expect(within(mail).getByLabelText(say('mail.server'))).toHaveValue('smtp.example.com'));

    fireEvent.click(within(mail).getByRole('button', { name: say('mail.save') }));

    await waitFor(() => expect(asked.find((call) => call.url === '/settings/smtp' && call.method === 'put').body).toEqual({ smtp_host: 'smtp.example.com', smtp_port: 587, smtp_username: 'gate1@example.com', smtp_password: KEPT, smtp_encryption: 'tls', smtp_from_address: 'gate1@example.com', smtp_from_name: 'Gate 1' }));
    expect(await screen.findByText(say('mail.saved'))).toBeInTheDocument();

    fireEvent.change(within(mail).getByLabelText(say('mail.password')), { target: { value: 'a-new-secret' } });
    fireEvent.change(within(mail).getByLabelText(say('mail.security')), { target: { value: 'ssl' } });
    fireEvent.click(within(mail).getByRole('button', { name: say('mail.save') }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/settings/smtp' && call.method === 'put').at(-1).body).toMatchObject({ smtp_password: 'a-new-secret', smtp_encryption: 'ssl' }));
    await waitFor(() => expect(within(mail).getByLabelText(say('mail.password'))).toHaveValue(''));
  });

  it('a test mail is sent to an address, asked for before anything is sent, and what the server says of it is shown as it is', async () => {
    let tries = 0;
    const { asked } = settingsServer({ onRequest: (call) => (call.url === '/settings/smtp/test' && ++tries === 1 ? { status: 400, data: { success: false, message: 'Connection failed: SMTP connect() failed.' } } : null) });
    renderAt();

    fireEvent.click(await screen.findByRole('tab', { name: say('tabs.mail') }));
    const mail = await screen.findByRole('region', { name: say('mail.heading') });

    fireEvent.click(screen.getByRole('button', { name: say('mail.testButton') }));

    expect(await screen.findByText(say('mail.testNeed'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/settings/smtp/test')).toBe(false);

    fireEvent.change(screen.getByLabelText(say('mail.testTo')), { target: { value: 'rose@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: say('mail.testButton') }));

    expect(await screen.findByText('Connection failed: SMTP connect() failed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: say('mail.testButton') }));

    expect(await screen.findByText('Test email sent successfully to rose@example.com')).toBeInTheDocument();
    expect(asked.find((call) => call.url === '/settings/smtp/test').body).toEqual({ email: 'rose@example.com' });
  });

  it('when the settings cannot be read, it is said and reading again is offered', async () => {
    let tries = 0;
    settingsServer({ onRequest: (call) => (call.url === '/settings/general' && call.method === 'get' && ++tries === 1 ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByText(say('loadFailed'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: say('refresh') }));

    expect(await screen.findByRole('region', { name: say('general.heading') })).toBeInTheDocument();
    expect(screen.queryByText(say('loadFailed'))).not.toBeInTheDocument();
  });
});
