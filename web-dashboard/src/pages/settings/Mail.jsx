import React, { useEffect, useState } from 'react';
import { settingsService } from '../../services/api';
import { Button, Field, InlineNotice, Select, TextInput, useToast } from '../../ui';
import { fieldError, refusalOf, say } from './shared';

/** What the server answers for a password it keeps: nothing of it leaves the server */
export const KEPT = '••••••••';

const SECURITY = ['tls', 'ssl', 'none'];

/**
 * The server's mail (03, the settings routes): the account it sends through, saved together, and a
 * test to an address given here. A password that is kept is never shown; an empty field keeps it.
 */
export default function Mail({ open, initial, onSaved }) {
  const toast = useToast();
  const [host, setHost] = useState('');
  const [port, setPort] = useState('587');
  const [security, setSecurity] = useState('tls');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromAddress, setFromAddress] = useState('');
  const [fromName, setFromName] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const [testTo, setTestTo] = useState('');
  const [testing, setTesting] = useState(false);
  const [testOwn, setTestOwn] = useState(false);
  const [testAnswer, setTestAnswer] = useState(null);

  useEffect(() => {
    if (!open) return;

    setHost(initial?.smtp_host ?? '');
    setPort(String(initial?.smtp_port ?? 587));
    setSecurity(initial?.smtp_encryption ?? 'tls');
    setUsername(initial?.smtp_username ?? '');
    setPassword('');
    setFromAddress(initial?.smtp_from_address ?? '');
    setFromName(initial?.smtp_from_name ?? '');
    setError(null);
    setTestOwn(false);
    setTestAnswer(null);
  }, [open, initial]);

  const kept = initial?.smtp_password === KEPT;

  const save = async () => {
    setError(null);
    setSending(true);
    setTestAnswer(null);

    // A kept password is sent as the server's own mask, which it reads as "keep it"
    const body = {
      smtp_host: host.trim(),
      smtp_port: Number(port),
      smtp_username: username.trim(),
      smtp_password: password !== '' ? password : (kept ? KEPT : ''),
      smtp_encryption: security,
      smtp_from_address: fromAddress.trim(),
      smtp_from_name: fromName.trim(),
    };

    try {
      await settingsService.updateSmtp(body);
      toast.show(say('mail.saved'));
      setPassword('');
      onSaved(body);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const sendTest = async () => {
    setTestOwn(false);
    setTestAnswer(null);

    if (testTo.trim() === '') {
      setTestOwn(true);

      return;
    }

    setTesting(true);

    try {
      const answer = await settingsService.testSmtp(testTo.trim());

      setTestAnswer({ tone: 'success', text: answer?.message ?? '' });
    } catch (caught) {
      setTestAnswer({ tone: 'danger', text: refusalOf(caught, say('mail.testFailed')) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="settings-mail" className="flex flex-col gap-6 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="flex flex-col gap-0.5">
          <h2 id="settings-mail" className="text-title text-ink">{say('mail.heading')}</h2>
          <p className="max-w-3xl text-caption text-ink-secondary">{say('mail.lead')}</p>
        </div>

        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field id="mail-host" label={say('mail.server')} help={say('mail.serverHelp')} error={fieldError(error, 'smtp_host')} forceError={error != null}>
            {(input) => <TextInput {...input} value={host} autoComplete="off" spellCheck={false} placeholder="smtp.example.com" onChange={(e) => setHost(e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-x-4">
            <Field id="mail-port" label={say('mail.port')} error={fieldError(error, 'smtp_port')} forceError={error != null}>
              {(input) => <TextInput {...input} type="number" min="1" max="65535" value={port} onChange={(e) => setPort(e.target.value)} />}
            </Field>
            <Field id="mail-security" label={say('mail.security')} error={fieldError(error, 'smtp_encryption')} forceError={error != null}>
              {(input) => <Select {...input} value={security} options={SECURITY.map((one) => ({ value: one, label: say(`mail.security${one[0].toUpperCase()}${one.slice(1)}`) }))} onChange={(e) => setSecurity(e.target.value)} />}
            </Field>
          </div>
          <Field id="mail-username" label={say('mail.username')} help={say('mail.usernameHelp')} error={fieldError(error, 'smtp_username')} forceError={error != null}>
            {(input) => <TextInput {...input} value={username} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />}
          </Field>
          <Field id="mail-password" label={say('mail.password')} help={say(kept ? 'mail.passwordKept' : 'mail.passwordNone')} error={fieldError(error, 'smtp_password')} forceError={error != null}>
            {(input) => <TextInput {...input} type="password" value={password} autoComplete="new-password" placeholder={kept ? KEPT : undefined} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <Field id="mail-from-address" label={say('mail.fromAddress')} help={say('mail.fromAddressHelp')} error={fieldError(error, 'smtp_from_address')} forceError={error != null}>
            {(input) => <TextInput {...input} type="email" value={fromAddress} autoComplete="off" onChange={(e) => setFromAddress(e.target.value)} />}
          </Field>
          <Field id="mail-from-name" label={say('mail.fromName')} error={fieldError(error, 'smtp_from_name')} forceError={error != null}>
            {(input) => <TextInput {...input} value={fromName} autoComplete="off" onChange={(e) => setFromName(e.target.value)} />}
          </Field>
        </div>

        {error && !['smtp_host', 'smtp_port', 'smtp_username', 'smtp_password', 'smtp_encryption', 'smtp_from_address', 'smtp_from_name'].some((field) => fieldError(error, field)) && <InlineNotice tone="danger">{refusalOf(error, say('mail.refused'))}</InlineNotice>}

        <span className="flex justify-end">
          <Button variant="primary" busy={sending} busyLabel={say('mail.saving')} onClick={save}>{say('mail.save')}</Button>
        </span>
      </section>

      <section aria-labelledby="settings-mail-test" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="flex flex-col gap-0.5">
          <h3 id="settings-mail-test" className="text-title text-ink">{say('mail.testHeading')}</h3>
          <p className="max-w-3xl text-caption text-ink-secondary">{say('mail.testLead')}</p>
        </div>
        <Field id="mail-test-to" label={say('mail.testTo')} error={testOwn ? say('mail.testNeed') : null} forceError={testOwn} className="max-w-md">
          {(input) => <TextInput {...input} type="email" value={testTo} autoComplete="off" onChange={(e) => { setTestTo(e.target.value); setTestOwn(false); }} />}
        </Field>
        <span className="flex items-center gap-3">
          <Button variant="secondary" busy={testing} busyLabel={say('mail.testing')} onClick={sendTest}>{say('mail.testButton')}</Button>
        </span>
        {testAnswer && <InlineNotice tone={testAnswer.tone}>{testAnswer.text}</InlineNotice>}
      </section>
    </div>
  );
}
