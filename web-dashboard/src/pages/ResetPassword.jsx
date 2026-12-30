import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/api';
import { Banner, Button, Field, InlineNotice, TextInput, t } from '../ui';
import { OutsidePage, refusalOf } from './outside/shared';

const Text = ({ path, className = 'font-semibold text-primary hover:text-primary-hover hover:underline' }) => <Link to="/forgot-password" className={className}>{t(path)}</Link>;

/**
 * Choosing a new password through the link an email brought (08, section 11). The link works once,
 * for an hour; when it no longer stands, the page says so and offers to ask for another.
 *
 * The page it replaces jumped to the sign-in page after three seconds on its own and said "Failed to
 * reset password" for a link that had expired.
 */
export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const { user } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(null);
  const [done, setDone] = useState(false);

  // A person who is already signed in has nothing to do here
  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  const submit = async (event) => {
    event.preventDefault();

    if (busy) return;

    if (password !== again) {
      setRefused({ field: t('reset.mismatch'), focus: 'confirmation' });

      return;
    }

    setRefused(null);
    setBusy(true);

    try {
      await authService.resetPassword({ token, password, password_confirmation: again });
      setDone(true);
    } catch (error) {
      setRefused(refusalOf(error, { bad: t('reset.linkBad') }));
    } finally {
      setBusy(false);
    }
  };

  const underPassword = refused?.focus === 'password' ? refused.field : undefined;
  const underAgain = refused?.focus === 'confirmation' ? refused.field : undefined;

  return (
    <OutsidePage title={done ? t('reset.doneTitle') : !token ? t('reset.noLinkTitle') : t('reset.title')}>
      {done && (
        <>
          <Banner className="mt-4" tone="success" title={t('reset.doneTitle')}>{t('reset.doneText')}</Banner>
          <Button variant="primary" className="mt-6 w-full" onClick={() => navigate('/login')}>{t('reset.signIn')}</Button>
        </>
      )}

      {!done && !token && (
        <>
          <p className="mt-2 text-body text-ink-secondary">{t('reset.noLinkText')}</p>
          <p className="mt-6 text-center text-body text-ink-secondary"><Text path="reset.askAgain" /></p>
        </>
      )}

      {!done && token && (
        <>
          <p className="mt-2 text-body text-ink-secondary">{t('reset.lead')}</p>

          <form onSubmit={submit} noValidate aria-label={t('reset.title')} className="mt-6 flex flex-col gap-5 rounded-card border border-line bg-surface p-6" aria-busy={busy}>
            {refused?.notice && (
              <InlineNotice role="alert" tone="danger" action={refused.notice === t('reset.linkBad') ? <Button variant="quiet" onClick={() => navigate('/forgot-password')}>{t('reset.askAgain')}</Button> : undefined}>
                {refused.notice}
              </InlineNotice>
            )}

            <Field id="reset-password" label={t('reset.password')} help={underPassword ? undefined : t('reset.passwordHelp')} error={underPassword} forceError={Boolean(underPassword)}>
              {(input) => <TextInput {...input} type="password" autoComplete="new-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} required />}
            </Field>
            <Field id="reset-password-again" label={t('reset.passwordAgain')} error={underAgain} forceError={Boolean(underAgain)}>
              {(input) => <TextInput {...input} type="password" autoComplete="new-password" placeholder="••••••••" value={again} onChange={(e) => setAgain(e.target.value)} disabled={busy} required />}
            </Field>

            <Button type="submit" variant="primary" busy={busy} busyLabel={t('reset.busy')} className="w-full">{t('reset.submit')}</Button>
          </form>

          <p className="mt-4 text-center text-body text-ink-secondary">
            <Link to="/login" className="font-semibold text-primary hover:text-primary-hover hover:underline">{t('register.backToSignIn')}</Link>
          </p>
        </>
      )}
    </OutsidePage>
  );
}
