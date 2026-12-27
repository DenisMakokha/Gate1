import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Brand } from '../components/Brand';
import { Banner, Button, Field, InlineNotice, TextInput, t } from '../ui';

/**
 * What is said about a refused sign-in, and where: under the email field when it is about what
 * was typed, above the form for everything else. In the voice of 08 section 6: what happened,
 * and what to do. Never "Network Error".
 */
export function refusal(error) {
  const status = error?.status;
  const sentence = error?.errors?.email?.[0] || error?.message;

  if (status === 422) {
    if (/credentials/i.test(sentence || '')) {
      return { field: t('login.wrongCredentials'), focus: 'email' };
    }

    return { notice: sentence, tone: /waiting for approval/i.test(sentence || '') ? 'warning' : 'danger' };
  }

  if (status === 429) return { notice: t('login.tooMany'), tone: 'danger' };
  if (status === 503) return { notice: t('login.maintenance'), tone: 'primary' };
  if (!status) return { notice: t('login.unreachable'), tone: 'danger' };

  return { notice: t('login.failed'), tone: 'danger' };
}

/** The page asked for before signing in, if it is one of this dashboard's; Home otherwise. */
function pageAskedFor(state) {
  const from = state?.from;

  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login') ? from : '/';
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [refused, setRefused] = useState(null);
  const [busy, setBusy] = useState(false);
  const emailField = useRef(null);
  const { user, login, signedOutReason } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // A person who is already signed in has nothing to do here
  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (busy) return;

    setRefused(null);
    setBusy(true);

    try {
      await login(email, password);
      navigate(pageAskedFor(location.state), { replace: true });
    } catch (err) {
      setRefused(refusal(err));
    } finally {
      setBusy(false);
    }
  };

  // After a wrong email or password, back to what was typed, once the form can be used again,
  // so that trying again is one keystroke away
  useEffect(() => {
    if (refused?.focus && !busy) emailField.current?.focus();
  }, [refused, busy]);

  const signedOut = signedOutReason
    ? t(signedOutReason === 'account_not_active' ? 'login.signedOutAccount' : 'login.signedOut')
    : null;

  return (
    <div className="min-h-screen bg-canvas">
      {/* The product's header, so the person knows where they are */}
      <header className="flex h-14 items-center border-b border-line bg-surface px-4">
        <Brand link={false} />
      </header>

      <main className="mx-auto flex w-full max-w-sm flex-col px-4 py-12">
        <h1 className="text-title text-ink">{t('login.title')}</h1>

        {signedOut && (
          <Banner className="mt-4" role="status" tone={signedOutReason === 'account_not_active' ? 'warning' : 'primary'} title={signedOut} />
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-6 flex flex-col gap-5 rounded-card border border-line bg-surface p-6" aria-busy={busy}>
          {refused?.notice && <InlineNotice role="alert" tone={refused.tone}>{refused.notice}</InlineNotice>}

          <Field id="login-email" label={t('login.email')} help={refused?.field ? undefined : t('login.emailHelp')} error={refused?.field} forceError={Boolean(refused?.field)}>
            {(input) => (
              <TextInput
                {...input}
                ref={emailField}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={busy}
                required
              />
            )}
          </Field>

          <Field id="login-password" label={t('login.password')} aside={<Link to="/forgot-password" className="text-caption text-primary hover:text-primary-hover hover:underline">{t('login.forgot')}</Link>}>
            {(input) => (
              <TextInput
                {...input}
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                required
              />
            )}
          </Field>

          <Button type="submit" variant="primary" busy={busy} busyLabel={t('login.busy')} className="w-full">
            {t('login.title')}
          </Button>
        </form>

        <p className="mt-4 text-center text-body text-ink-secondary">
          {t('login.noAccount')}{' '}
          <Link to="/register" className="font-semibold text-primary hover:text-primary-hover hover:underline">{t('login.register')}</Link>
        </p>
      </main>
    </div>
  );
}
