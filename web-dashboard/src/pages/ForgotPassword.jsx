import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/api';
import { Banner, Button, Field, InlineNotice, TextInput, t } from '../ui';
import { OutsidePage, refusalOf } from './outside/shared';

/**
 * Forgot password (08, section 11): the address of the account, and the server sends a link if the
 * account exists. The server answers the same whether or not it does, so that no address can be
 * discovered here, and the page says the same too.
 *
 * The page it replaces said "Failed to send reset instructions" for every refusal and nothing of the
 * link's life.
 */
export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(null);
  const [sent, setSent] = useState(null);
  // The server has no mail set: said plainly instead of "look for a message" that cannot come
  const [noMail, setNoMail] = useState(false);
  const emailField = useRef(null);
  const { user } = useAuth();
  const navigate = useNavigate();

  // A person who is already signed in has nothing to do here
  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  useEffect(() => {
    if (refused?.focus && !busy) emailField.current?.focus();
  }, [refused, busy]);

  const submit = async (event) => {
    event.preventDefault();

    if (busy) return;

    setRefused(null);
    setBusy(true);

    try {
      const answer = await authService.forgotPassword(email.trim());

      setNoMail(answer?.mail_set === false);
      setSent(email.trim());
    } catch (error) {
      setRefused(refusalOf(error));
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    setSent(null);
    setNoMail(false);
    setRefused(null);
  };

  return (
    <OutsidePage title={t('forgot.title')}>
      {sent ? (
        <>
          <Banner className="mt-4" tone={noMail ? 'warning' : 'success'} title={t(noMail ? 'forgot.doneNoMailTitle' : 'forgot.doneTitle', { email: sent })}>{t(noMail ? 'forgot.doneNoMailText' : 'forgot.doneText', { email: sent })}</Banner>
          <Button variant="secondary" className="mt-6 w-full" onClick={again}>{t('forgot.again')}</Button>
        </>
      ) : (
        <>
          <p className="mt-2 text-body text-ink-secondary">{t('forgot.lead')}</p>

          <form onSubmit={submit} noValidate aria-label={t('forgot.title')} className="mt-6 flex flex-col gap-5 rounded-card border border-line bg-surface p-6" aria-busy={busy}>
            {refused?.notice && <InlineNotice role="alert" tone={refused.tone}>{refused.notice}</InlineNotice>}

            <Field id="forgot-email" label={t('forgot.email')} help={t('login.emailHelp')} error={refused?.focus === 'email' ? refused.field : undefined} forceError={refused?.focus === 'email'}>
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

            <Button type="submit" variant="primary" busy={busy} busyLabel={t('forgot.busy')} className="w-full">{t('forgot.submit')}</Button>
          </form>
        </>
      )}

      <p className="mt-4 text-center text-body text-ink-secondary">
        <Link to="/login" className="font-semibold text-primary hover:text-primary-hover hover:underline">{t('forgot.backToSignIn')}</Link>
      </p>
    </OutsidePage>
  );
}
