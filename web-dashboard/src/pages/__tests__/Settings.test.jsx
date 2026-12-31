import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import settingsWords from '../../messages/settings';
import tagFormWords from '../../messages/tagForm';
import { words } from '../../messages';
import Settings from '../Settings';
import { KEPT } from '../settings/Mail';

const say = words(settingsWords);
const tagFormSay = words(tagFormWords);

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)); };

const ADMIN = { id: 5, name: 'Denis', email: 'who@example.com', roles: ['admin'], is_active: true };

const GENERAL = { app_name: 'Gate 1 System', app_url: '', app_url_in_use: 'https://gate1.local/dashboard', require_approval: true, allow_self_registration: true };
const SMTP = { smtp_host: 'smtp.example.com', smtp_port: 587, smtp_username: 'gate1@example.com', smtp_password: '••••••••', smtp_encryption: 'tls', smtp_from_address: 'gate1@example.com', smtp_from_name: 'Gate 1' };

/** Every setting the parts are made from, as the registry answers it (03, Settings): a kind, a value, a range, and whether a device is told */
const row = (key, kind, value, over = {}) => ({ key, group: key.split('.')[0], type: kind === 'switch' ? 'boolean' : kind === 'number' ? 'integer' : kind === 'word_list' || kind === 'fields' ? 'json' : 'string', description: null, value, is_set: true, kind, default: value, devices: false, retired: false, min: null, max: null, max_length: null, choices: null, fields: null, ...over });

const ROWS = [
  row('upload.slots', 'number', 8, { min: 1, max: 64, devices: true }),
  row('upload.chunk_mb', 'number', 16, { min: 1, max: 64, devices: true }),
  row('upload.per_editor_mb_s', 'number', 60, { min: 0, max: 10000, devices: true }),
  row('upload.parallel_per_editor', 'number', 2, { min: 1, max: 16, devices: true }),
  row('ingest.extensions', 'word_list', ['mp4', 'mov', 'mts'], { devices: true }),
  row('ingest.sidecars', 'word_list', ['jpg', 'thm'], { devices: true }),
  row('oversight.stale_after_seconds', 'number', 90, { min: 15, max: 3600, devices: true }),
  row('devices.auto_approve', 'switch', true),
  row('clear_card.enabled', 'switch', true, { devices: true }),
  row('proxy.enabled', 'switch', true),
  row('proxy.height', 'number', 480, { min: 144, max: 2160 }),
  row('proxy.preset', 'choice', 'veryfast', { choices: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow'] }),
  row('cards.return_target_minutes', 'number', 20, { min: 5, max: 1440 }),
  row('escalation.sla_minutes', 'number', 30, { min: 5, max: 1440 }),
  row('oversight.renotify_minutes', 'number', 60, { min: 5, max: 1440 }),
  row('oversight.close_warning_time', 'time', '16:00'),
  row('broadcast.visible_fields', 'fields', ['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'], { fields: ['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'] }),
  row('closeout.block_close', 'switch', true),
  row('backup.round_times', 'times', '13:00,18:00'),
  row('backup.every_hours', 'number', 12, { min: 1, max: 168 }),
  row('backup.verify_every_days', 'number', 7, { min: 1, max: 365 }),
  row('cleanup.enabled', 'switch', false, { is_set: false }),
  row('cleanup.trash_after_days', 'number', 3, { min: 0, max: 365, is_set: false }),
  row('cleanup.purge_after_days', 'number', 7, { min: 1, max: 90, is_set: false }),
  row('cleanup.unkept', 'switch', true, { is_set: false }),
  row('retention.archive_after_days', 'number', 30, { min: 7, max: 3650, is_set: false }),
];

/** The server for the page: every part and every change, each overridable. */
function settingsServer({ who = ADMIN, general = GENERAL, smtp = SMTP, rows = ROWS, onRequest } = {}) {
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
    if (call.url === '/settings' && call.method === 'get') return answer(config, 200, rows);
    if (call.url === '/settings' && call.method === 'put') return answer(config, 200, { message: 'Settings updated successfully' });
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

    // No part Security: the page before promised session management and a second factor, with nothing behind them
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['General', 'Uploads and devices', 'Previews', 'Oversight', 'Broadcast and close-out', 'Backup rounds', 'Computers and the server', 'Tag form', 'Mail']);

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

  it('the other parts are made from what the registry says: a switch, a number with its range, a list as a line, a time, a choice; and a setting not set yet says so', async () => {
    settingsServer();
    renderAt();

    await screen.findByRole('region', { name: say('general.heading') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.devices') }));
    const devices = await screen.findByRole('region', { name: say('parts.devices.heading') });

    await waitFor(() => expect(within(devices).getByLabelText(settingsWords.fields['upload.slots'].label)).toHaveValue(8));
    expect(within(devices).getByText(`${settingsWords.fields['upload.chunk_mb'].help} From 1 to 64 megabytes.`)).toBeInTheDocument();
    expect(within(devices).getByLabelText(settingsWords.fields['ingest.extensions'].label)).toHaveValue('mp4, mov, mts');
    expect(within(devices).getByLabelText(settingsWords.fields['ingest.extensions'].label)).toHaveAttribute('placeholder', 'mp4, mov');
    expect(within(devices).getByRole('checkbox', { name: settingsWords.fields['devices.auto_approve'].label })).toBeChecked();
    expect(within(devices).getByRole('checkbox', { name: settingsWords.fields['clear_card.enabled'].label })).toBeChecked();
    noRawWords();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.oversight') }));
    const oversight = await screen.findByRole('region', { name: say('parts.oversight.heading') });

    expect(within(oversight).getByLabelText(settingsWords.fields['oversight.close_warning_time'].label)).toHaveValue('16:00');
    expect(within(oversight).getByLabelText(settingsWords.fields['cards.return_target_minutes'].label)).toHaveAttribute('type', 'number');
    expect(within(oversight).getByText(`${settingsWords.fields['cards.return_target_minutes'].help} From 5 to 1440 minutes.`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: say('tabs.previews') }));
    const previews = await screen.findByRole('region', { name: say('parts.previews.heading') });
    const preset = within(previews).getByLabelText(settingsWords.fields['proxy.preset'].label);

    expect(preset).toHaveValue('veryfast');
    expect([...preset.options].map((option) => option.textContent)).toEqual(['Ultrafast', 'Superfast', 'Very fast', 'Faster', 'Fast', 'Slow and careful', 'Slowest and smallest']);

    // A setting the server has no row for yet: its default is shown, and said to be one
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.keeping') }));
    const keeping = await screen.findByRole('region', { name: say('parts.keeping.heading') });

    expect(within(keeping).getByLabelText(settingsWords.fields['cleanup.trash_after_days'].label)).toHaveValue(3);
    expect(within(keeping).getByText((_, element) => element.tagName === 'P' && element.textContent.endsWith(say('part.default', { value: 3 })))).toBeInTheDocument();
    expect(within(keeping).getByRole('checkbox', { name: settingsWords.fields['cleanup.enabled'].label })).not.toBeChecked();
    noRawWords();

    // The tag form is a part of Settings too, under its own lesser heading
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.tagForm') }));
    expect(await screen.findByRole('heading', { level: 2, name: tagFormSay('title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    noRawWords();
  });

  it('a part is saved together as it was typed, the computers are told when a setting they hear of changed, and what is shown is read back from the server', async () => {
    let kept = ROWS;
    const { asked } = settingsServer({ onRequest: (call) => {
      if (call.url === '/settings' && call.method === 'put') {
        // Kept as the server keeps it: a list of words lower case, without dots, each once
        kept = kept.map((one) => ({ ...one, value: one.kind === 'word_list'
          ? [...new Set(String(call.body.settings.find((it) => it.key === one.key)?.value ?? '').toLowerCase().split(',').map((word) => word.trim().replace(/\./g, '')).filter(Boolean))]
          : call.body.settings.find((it) => it.key === one.key)?.value ?? one.value }));
        return { data: { message: 'Settings updated successfully' } };
      }

      if (call.url === '/settings' && call.method === 'get') return { data: kept };

      return null;
    } });
    renderAt();

    await screen.findByRole('region', { name: say('general.heading') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.devices') }));
    const devices = await screen.findByRole('region', { name: say('parts.devices.heading') });

    await waitFor(() => expect(within(devices).getByLabelText(settingsWords.fields['upload.slots'].label)).toHaveValue(8));
    fireEvent.change(within(devices).getByLabelText(settingsWords.fields['upload.slots'].label), { target: { value: '6' } });
    fireEvent.change(within(devices).getByLabelText(settingsWords.fields['ingest.extensions'].label), { target: { value: 'MP4, MOV' } });
    fireEvent.click(within(devices).getByRole('checkbox', { name: settingsWords.fields['devices.auto_approve'].label }));
    fireEvent.click(within(devices).getByRole('button', { name: say('part.save') }));

    await screen.findByText(say('part.saved'));
    expect(screen.getByText(say('part.savedDevices'))).toBeInTheDocument();

    const saved = asked.filter((call) => call.url === '/settings' && call.method === 'put');

    expect(saved).toHaveLength(1);
    expect(saved[0].body.settings).toEqual([
      { key: 'upload.slots', value: '6' }, { key: 'upload.chunk_mb', value: 16 }, { key: 'upload.per_editor_mb_s', value: 60 }, { key: 'upload.parallel_per_editor', value: 2 },
      { key: 'ingest.extensions', value: 'MP4, MOV' }, { key: 'ingest.sidecars', value: 'jpg, thm' }, { key: 'oversight.stale_after_seconds', value: 90 },
      { key: 'devices.auto_approve', value: false }, { key: 'clear_card.enabled', value: true },
    ]);

    // Read again: what is shown is what the server kept, not what was typed
    await waitFor(() => expect(within(screen.getByRole('region', { name: say('parts.devices.heading') })).getByLabelText(settingsWords.fields['ingest.extensions'].label)).toHaveValue('mp4, mov'));
    expect(asked.filter((call) => call.url === '/settings' && call.method === 'get').length).toBeGreaterThanOrEqual(2);
    noRawWords();
  });

  it('what the server refuses of a part is said at its field in the page\u2019s words, with the rule and its numbers; a part the computers never hear of says nothing of them', async () => {
    settingsServer({ onRequest: (call) => (call.url === '/settings' && call.method === 'put' && call.body.settings.some((it) => it.key === 'oversight.stale_after_seconds' && it.value === '5')
      ? { status: 422, data: { error: 'invalid_setting', key: 'oversight.stale_after_seconds', message: 'It is a whole number from 15 to 3600.', rule: 'range', min: 15, max: 3600 } }
      : null) });
    renderAt();

    await screen.findByRole('region', { name: say('general.heading') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.devices') }));
    const devices = await screen.findByRole('region', { name: say('parts.devices.heading') });

    await waitFor(() => expect(within(devices).getByLabelText(settingsWords.fields['oversight.stale_after_seconds'].label)).toHaveValue(90));
    fireEvent.change(within(devices).getByLabelText(settingsWords.fields['oversight.stale_after_seconds'].label), { target: { value: '5' } });
    fireEvent.click(within(devices).getByRole('button', { name: say('part.save') }));

    expect(await within(devices).findByRole('alert')).toHaveTextContent('Out of touch after (seconds) is a whole number from 15 to 3600.');
    expect(screen.queryByText(say('part.saved'))).not.toBeInTheDocument();
    expect(screen.queryByText(say('part.savedDevices'))).not.toBeInTheDocument();
    // The refusal stands at its field alone
    expect(within(devices).getAllByRole('alert')).toHaveLength(1);
    noRawWords();

    // Previews are the server's own work: saved, and nothing said of the computers
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.previews') }));
    const previews = await screen.findByRole('region', { name: say('parts.previews.heading') });

    await waitFor(() => expect(within(previews).getByLabelText(settingsWords.fields['proxy.height'].label)).toHaveValue(480));
    fireEvent.click(within(previews).getByRole('button', { name: say('part.save') }));
    await screen.findByText(say('part.saved'));
    expect(screen.queryByText(say('part.savedDevices'))).not.toBeInTheDocument();
  });

  it('what Broadcast may see: the code is always shown and cannot be taken away, and a field taken away is saved as taken', async () => {
    const { asked } = settingsServer();
    renderAt();

    await screen.findByRole('region', { name: say('general.heading') });
    fireEvent.click(screen.getByRole('tab', { name: say('tabs.broadcast') }));
    const broadcast = await screen.findByRole('region', { name: say('parts.broadcast.heading') });

    const code = await within(broadcast).findByRole('checkbox', { name: settingsWords.broadcastFields.clip_tag });

    expect(code).toBeChecked();
    expect(code).toBeDisabled();
    fireEvent.click(within(broadcast).getByRole('checkbox', { name: settingsWords.broadcastFields.age }));
    fireEvent.click(within(broadcast).getByRole('button', { name: say('part.save') }));
    await screen.findByText(say('part.saved'));

    const sent = asked.find((call) => call.url === '/settings' && call.method === 'put').body.settings;

    expect(sent.find((it) => it.key === 'broadcast.visible_fields').value).toEqual(['full_name', 'condition', 'region', 'event', 'date', 'clip_tag']);
    expect(sent.find((it) => it.key === 'closeout.block_close').value).toBe(true);
    noRawWords();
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
