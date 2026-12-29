import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, authService, userService } from '../services/api';
import profile from '../messages/profile';
import { rolesNamed, words } from '../messages';
import { Button, Checkbox, Field, InlineNotice, StatusPill, Tabs, TextInput, calendarDay, useToast } from '../ui';

const say = words(profile);

/** The server's word on a request that failed, as the page shows it */
const refusalOf = (error, fallback) => error?.status != null ? (error.message || fallback) : fallback;

/** What the server said of one field, if it said something */
const fieldError = (error, field) => error?.status === 422 ? (error.errors?.[field]?.[0] ?? null) : null;

/**
 * Profile: a person's own details and password (03, the profile routes). Saving the details keeps
 * them in the shell at once, without a sign-in; a password is changed only with the one before it.
 */
export default function Profile() {
  const { user, updateUser } = useAuth();

  const [tab, setTab] = useState('details');

  const tabs = useMemo(() => [
    { key: 'details', label: say('tabs.details') },
    { key: 'password', label: say('tabs.password') },
  ], []);

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      <section aria-label={say('roles.label')} className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border border-line bg-surface p-5">
        <span className="flex items-center gap-3">
          <span className="text-title text-ink" data-testid="profile-name">{user?.name}</span>
          {/* Nobody switched off is here to read it: the server refuses such an account on every request (S-3) */}
          <StatusPill tone={user?.is_active === false ? 'neutral' : 'success'}>{say(user?.is_active === false ? 'account.inactive' : 'account.active')}</StatusPill>
        </span>
        <span className="text-label text-ink-secondary">{say('roles.label')}: <span className="font-medium text-ink">{rolesNamed(user?.roles ?? [])}</span></span>
        {user?.created_at && <span className="text-caption text-ink-muted">{say('account.since', { day: calendarDay(user.created_at) })}</span>}
      </section>

      <Tabs id="profile" tabs={tabs} value={tab} aria-label={say('tabs.label')} onChange={setTab} />

      {/* The parts are keyed by the person: what is typed is theirs, and their details fill the fields when the shell knows them */}
      {user && tab === 'details' && <Details key={user.id} user={user} onSaved={updateUser} />}
      {user && tab === 'password' && <Password />}
    </div>
  );
}

function Details({ user, onSaved }) {
  const toast = useToast();

  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const draft = { name: name.trim(), email: email.trim(), phone: phone.trim() };
  const changed = draft.name !== (user?.name ?? '') || draft.email !== (user?.email ?? '') || draft.phone !== (user?.phone ?? '');

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError(null);

    try {
      await userService.update(user.id, draft);
      onSaved(draft);
      toast.show(say('details.saved'));
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-title text-ink">{say('details.heading')}</h2>
        <p className="text-caption text-ink-secondary">{say('details.lead')}</p>
      </div>

      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
        {/* What the server said of a field is said at once: the person answered, which is further than a touch */}
        <Field id="profile-name" label={say('details.name')} error={fieldError(error, 'name')} forceError={error != null}>
          {(input) => <TextInput {...input} value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field id="profile-email" label={say('details.email')} error={fieldError(error, 'email')} forceError={error != null}>
          {(input) => <TextInput {...input} type="email" value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field id="profile-phone" label={say('details.phone')} help={say('details.phoneHelp')} error={fieldError(error, 'phone')} forceError={error != null}>
          {(input) => <TextInput {...input} value={phone} autoComplete="tel" onChange={(e) => setPhone(e.target.value)} />}
        </Field>
      </div>

      {error && error?.status !== 422 && <InlineNotice tone="danger">{refusalOf(error, say('details.refused'))}</InlineNotice>}
      {error && error?.status === 422 && !fieldError(error, 'name') && !fieldError(error, 'email') && !fieldError(error, 'phone') && <InlineNotice tone="danger">{refusalOf(error, say('details.refused'))}</InlineNotice>}

      <span className="flex items-center gap-3">
        <Button type="submit" variant="primary" busy={saving} busyLabel={say('details.saving')} disabled={!changed || saving}>{say('details.save')}</Button>
        {changed && <Button variant="quiet" onClick={() => { setName(user?.name ?? ''); setEmail(user?.email ?? ''); setPhone(user?.phone ?? ''); setError(null); }}>{say('details.cancel')}</Button>}
      </span>
    </form>
  );
}

function Password() {
  const toast = useToast();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState(null);

  const reset = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
  };

  const change = async (event) => {
    event.preventDefault();
    setError(null);
    setOwn(null);

    if (next.length < 8) {
      setOwn(say('password.tooShort'));

      return;
    }

    if (next !== confirm) {
      setOwn(say('password.mismatch'));

      return;
    }

    setSaving(true);

    try {
      await authService.changePassword({ current_password: current, password: next, password_confirmation: confirm });
      reset();
      toast.show(say('password.changed'));
    } catch (caught) {
      setError(caught);
    } finally {
      setSaving(false);
    }
  };

  const ready = current !== '' && next !== '' && confirm !== '';

  return (
    <form onSubmit={change} noValidate className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-title text-ink">{say('password.heading')}</h2>
        <p className="text-caption text-ink-secondary">{say('password.lead')}</p>
      </div>

      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
        <Field id="profile-current" label={say('password.current')} className="lg:col-span-2 lg:max-w-md">
          {(input) => <TextInput {...input} type={show ? 'text' : 'password'} value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />}
        </Field>
        <Field id="profile-next" label={say('password.next')} help={next.length > 0 && next.length < 8 ? say('password.tooShort') : undefined}>
          {(input) => <TextInput {...input} type={show ? 'text' : 'password'} value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />}
        </Field>
        <Field id="profile-confirm" label={say('password.confirm')} error={own} forceError={own != null}>
          {(input) => <TextInput {...input} type={show ? 'text' : 'password'} value={confirm} autoComplete="new-password" onChange={(e) => setConfirm(e.target.value)} />}
        </Field>
      </div>

      <Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} label={say(show ? 'password.hide' : 'password.show')} />

      {error && <InlineNotice tone="danger">{refusalOf(error, say('password.refused'))}</InlineNotice>}

      <span className="flex items-center gap-3">
        <Button type="submit" variant="primary" icon={KeyRound} busy={saving} busyLabel={say('password.changing')} disabled={!ready || saving}>{say('password.change')}</Button>
      </span>
    </form>
  );
}
