import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { registrationService } from '../services/api';
import { Banner, Button, Field, InlineNotice, Loading, Skeleton, TextArea, TextInput, t } from '../ui';
import { OutsidePage, refusalOf, useRead } from './outside/shared';

const EMPTY = { name: '', email: '', phone: '', password: '', password_confirmation: '', registration_notes: '' };
const SignIn = ({ children }) => <Link to="/login" className="font-semibold text-primary hover:text-primary-hover hover:underline">{children}</Link>;

/** The password and its confirmation: one question with one answer, refused together until they agree */
function Passwords({ busy, form, set, refused }) {
  const underPassword = refused?.focus === 'password' ? refused.field : undefined;
  const underAgain = refused?.focus === 'confirmation' ? refused.field : undefined;

  return (
    <>
      <Field id="register-password" label={t('register.password')} help={underPassword ? undefined : t('register.passwordHelp')} error={underPassword} forceError={Boolean(underPassword)}>
        {(input) => <TextInput {...input} type="password" autoComplete="new-password" placeholder="••••••••" value={form.password} onChange={(e) => set('password', e.target.value)} disabled={busy} required />}
      </Field>
      <Field id="register-password-again" label={t('register.passwordAgain')} error={underAgain} forceError={Boolean(underAgain)}>
        {(input) => <TextInput {...input} type="password" autoComplete="new-password" placeholder="••••••••" value={form.password_confirmation} onChange={(e) => set('password_confirmation', e.target.value)} disabled={busy} required />}
      </Field>
    </>
  );
}

/** What both ways ask: who, how to reach them, and the password; a refusal about what was typed is said under its field */
function Details({ busy, form, set, refused, children }) {
  const emailField = useRef(null);

  // Back to what was typed, once the form can be used again, so that trying again is one keystroke away
  useEffect(() => {
    if (refused?.focus && !busy) emailField.current?.focus();
  }, [refused, busy]);

  const under = (field) => (refused?.focus === field ? refused.field : undefined);

  return (
    <>
      <Field id="register-name" label={t('register.name')} error={under('name')} forceError={Boolean(under('name'))}>
        {(input) => <TextInput {...input} autoComplete="name" value={form.name} onChange={(e) => set('name', e.target.value)} disabled={busy} required />}
      </Field>
      <Field id="register-email" label={t('register.email')} help={under('email') ? undefined : t('register.emailHelp')} error={under('email')} forceError={Boolean(under('email'))}>
        {(input) => (
          <TextInput
            {...input}
            ref={emailField}
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            disabled={busy}
            required
          />
        )}
      </Field>
      <Field id="register-phone" label={t('register.phone')} help={t('register.phoneHelp')} error={under('phone')} forceError={Boolean(under('phone'))}>
        {(input) => <TextInput {...input} type="tel" autoComplete="tel" placeholder="+254 700 000 000" value={form.phone} onChange={(e) => set('phone', e.target.value)} disabled={busy} />}
      </Field>
      {children}
    </>
  );
}

/**
 * Asking for an account (08, section 11), or coming in by an invitation link (`?token=`). The page asks
 * the server first whether asking is open and whether an account waits, so that it never shows a form
 * that cannot succeed; an invitation link is read before the form, so that an old link is said to be
 * one at once. What is said about a refusal is in outside/shared.
 *
 * The page it replaces showed its form whether or not asking was open, said "Request failed with
 * status code 422" for a taken address, and sent the address as typed.
 */
export default function Register() {
  const [params] = useSearchParams();
  const token = params.get('token') || params.get('invite');
  const { user } = useAuth();
  const navigate = useNavigate();

  // A person who is already signed in has nothing to do here
  useEffect(() => {
    if (user) navigate('/', { replace: true });
  }, [user, navigate]);

  const loadOpen = useCallback(() => registrationService.open(), []);
  const loadNothing = useCallback(() => new Promise(() => {}), []);
  const { answer: open, error: openError, read: readOpen } = useRead(token ? loadNothing : loadOpen);
  const loadLink = useCallback(() => (token ? registrationService.checkInvitation(token) : new Promise(() => {})), [token]);
  const { answer: link, error: linkError } = useRead(loadLink);

  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(null);
  const [done, setDone] = useState(null);
  const set = (key, value) => setForm((now) => ({ ...now, [key]: value }));

  const reading = token ? link == null && !linkError : open == null && !openError;
  const invited = Boolean(token && link?.valid);
  const closed = !token && open != null && !open.open;
  const notRead = !token && Boolean(openError);
  const linkBad = Boolean(token && (linkError || link?.valid === false));
  // A link the server refuses is one thing; a server that cannot be reached is another
  const linkNotice = linkError && linkError.status == null ? refusalOf(linkError).notice : t('register.linkBad');

  const submit = async (event) => {
    event.preventDefault();

    if (busy) return;

    if (form.password !== form.password_confirmation) {
      setRefused({ field: t('register.mismatch'), focus: 'confirmation' });

      return;
    }

    setRefused(null);
    setBusy(true);

    const details = { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() || null, password: form.password, password_confirmation: form.password_confirmation };

    try {
      if (token) {
        await registrationService.registerWithInvitation({ token, ...details });
        setDone({ title: t('register.doneInvitedTitle'), text: t('register.doneInvitedText') });
      } else {
        const result = await registrationService.register({ ...details, registration_notes: form.registration_notes.trim() || null });
        const key = result.requires_approval ? 'doneWaits' : 'doneReady';

        setDone({ title: t(`register.${key}Title`), text: t(`register.${key}Text`, { name: details.name.split(' ')[0] }) });
      }
    } catch (error) {
      setRefused(refusalOf(error, { taken: t('register.taken'), bad: t('register.linkBad') }));
    } finally {
      setBusy(false);
    }
  };

  let lead = null;

  if (invited) {
    lead = t('register.invitedLead', { role: link.role ? t(`role.${link.role}`) : '', group: link.group?.name ? t('register.invitedGroup', { group: link.group.name }) : '' });
  } else if (!closed) {
    lead = t(open?.waits_for_approval ? 'register.leadWaits' : 'register.leadReady');
  }

  return (
    <OutsidePage title={invited ? t('register.invitedTitle') : closed ? t('register.closedTitle') : t('register.title')}>
      {reading && <Loading><Skeleton kind="card" /></Loading>}

      {done && (
        <>
          <Banner className="mt-4" tone="success" title={done.title}>{done.text}</Banner>
          <Button variant="primary" className="mt-6 w-full" onClick={() => navigate('/login')}>{t('register.signIn')}</Button>
        </>
      )}

      {!done && !reading && linkBad && <InlineNotice className="mt-4" role="alert" tone="danger">{linkNotice}</InlineNotice>}

      {!done && !reading && closed && <p className="mt-2 text-body text-ink-secondary">{t('register.closedText')}</p>}

      {!done && !reading && notRead && (
        <InlineNotice className="mt-4" role="alert" tone="danger" action={<Button variant="quiet" onClick={() => void readOpen()}>{t('register.tryAgain')}</Button>}>{refusalOf(openError).notice}</InlineNotice>
      )}

      {!done && !reading && (invited || (!token && open?.open)) && (
        <>
          <p className="mt-2 text-body text-ink-secondary">{lead}</p>

          <form onSubmit={submit} noValidate aria-label={invited ? t('register.invitedTitle') : t('register.title')} className="mt-6 flex flex-col gap-5 rounded-card border border-line bg-surface p-6" aria-busy={busy}>
            {refused?.notice && <InlineNotice role="alert" tone={refused.tone}>{refused.notice}</InlineNotice>}

            <Details busy={busy} form={form} set={set} refused={refused}>
              <Passwords busy={busy} form={form} set={set} refused={refused} />
              {!token && (
                <Field id="register-notes" label={t('register.notes')}>
                  {(input) => <TextArea {...input} rows={3} placeholder={t('register.notesPlaceholder')} value={form.registration_notes} onChange={(e) => set('registration_notes', e.target.value)} disabled={busy} />}
                </Field>
              )}
            </Details>

            <Button type="submit" variant="primary" busy={busy} busyLabel={t('register.busy')} className="w-full">{t(token ? 'register.invitedSubmit' : 'register.submit')}</Button>
          </form>
        </>
      )}

      {!done && !reading && <p className="mt-4 text-center text-body text-ink-secondary"><SignIn>{t('register.backToSignIn')}</SignIn></p>}
    </OutsidePage>
  );
}
