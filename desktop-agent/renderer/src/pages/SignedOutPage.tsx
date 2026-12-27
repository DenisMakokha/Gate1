import React, { useState } from 'react';
import { Button, Field, InlineNotice, TextInput } from '@gate1/ui';
import { t } from '../messages';

/**
 * Signed out (docs/upgrade/04-editor-agent.md, section 10): why, and the sign-in form.
 * The work of signing in is the main process's (auth:login); this asks and shows what comes back.
 */
type Props = { reason: string | null; onDone: () => void };

export default function SignedOutPage({ reason, onDone }: Props) {
  const auth = window.gate1!.auth!;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const why = reason && t(`signedOut.why.${reason}`) !== `signedOut.why.${reason}` ? t(`signedOut.why.${reason}`) : t('signedOut.whyDefault');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError(t('signedOut.missing'));

      return;
    }

    setBusy(true);

    try {
      await auth.login({ email: email.trim(), password });
      onDone();
    } catch (error_) {
      const response = (error_ as { response?: { status?: number; data?: { message?: string } } })?.response;

      setError(response?.status === 401 || response?.status === 422 ? t('signedOut.wrong') : response?.status ? t('signedOut.server') : t('signedOut.unreachable'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate1-kit flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <div className="flex w-full max-w-xs flex-col gap-4 rounded-control border border-line bg-surface p-5">
        <header className="flex flex-col gap-1">
          <h1 className="text-title text-ink">{t('signedOut.title')}</h1>
          <p className="text-caption text-ink-secondary">{why}</p>
        </header>

        <form className="flex flex-col gap-4" onSubmit={(event) => { void submit(event); }} noValidate>
          <Field id="sign-in-email" label={t('signedOut.email')}>
            {(input) => <TextInput {...input} type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} autoFocus />}
          </Field>
          <Field id="sign-in-password" label={t('signedOut.password')}>
            {(input) => <TextInput {...input} type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />}
          </Field>

          {error && <InlineNotice role="alert" tone="danger">{error}</InlineNotice>}

          <Button type="submit" variant="primary" busy={busy} busyLabel={t('signedOut.busy')}>{t('signedOut.submit')}</Button>
        </form>
      </div>
      <p className="text-caption text-ink-secondary">{t('signedOut.intro')}</p>
    </div>
  );
}
