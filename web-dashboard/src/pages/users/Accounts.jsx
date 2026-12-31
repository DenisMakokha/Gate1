import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, RefreshCw, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { api, userService } from '../../services/api';
import users from '../../messages/users';
import { rolesNamed, t, words } from '../../messages';
import { Button, Checkbox, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, TextInput, calendarDay, cx, useToast } from '../../ui';
import { fieldError, refusalOf } from '../refusal';
import { ApproveDialog } from '../approvals/Dialogs';
import { say as approvalsSay } from '../approvals/shared';
import { eventService, groupService } from '../../services/api';

const say = words(users);

/** What a page catches is the server's answer itself, its status riding along out of sight */
// The server's own words, whatever the status: a 422 with no field named carries its message in `message`

const roleOptions = (roles, { every = false } = {}) => [
  ...(every ? [{ value: '', label: say('roles.any') }] : []),
  ...roles.map((role) => ({ value: role.slug, label: role.name ?? t(`role.${role.slug}`) })),
];

/**
 * Accounts: every account, what it may do and whether it is on (03, the users routes). An
 * administrator's alone: the server refuses the list to anyone else. Read again after every
 * change, so what is shown is what the server holds.
 */
export default function Accounts({ roles, me, groups }) {
  const toast = useToast();

  // An account that asked for itself and waits: approved from here as on Approvals (until 31 December 2026 this
  // page offered only to switch it on or change it, neither of which approves, and said nothing; the venue's
  // administrator met it on the NAS)
  const [approving, setApproving] = useState(null);
  const [ownGroups, setOwnGroups] = useState(null);
  const [groupsFailed, setGroupsFailed] = useState(false);
  const [activeEventId, setActiveEventId] = useState(null);
  const groupsAsked = useRef(false);

  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [standing, setStanding] = useState('');
  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const reading = React.useRef(false);
  const pending = React.useRef(false);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [switching, setSwitching] = useState(null);
  const [removing, setRemoving] = useState(null);

  // One read at a time; a filter changed while one is under way is read when it is done, never dropped
  const latest = useRef(null);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const next = await userService.getAll({ search: search || undefined, role: role || undefined, status: standing || undefined, page });

      setAnswer(next);
      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);

      if (pending.current) {
        pending.current = false;
        void latest.current?.();
      }
    }
  }, [search, role, standing, page]);

  latest.current = read;

  useEffect(() => {
    setLoading(true);
    void read();
  }, [read]);

  // A new search or filter starts from the first page, in the same breath, so one request is made and not two
  const narrow = (setter) => (event) => {
    setter(event.target.value);
    setPage(1);
  };

  // The groups a person may be approved into, read once, when the first approval is begun: the page's own when it
  // has them, else read here
  useEffect(() => {
    if (!approving || groupsAsked.current) return;

    groupsAsked.current = true;
    if (groups && groups.length > 0) { setOwnGroups(groups); } else {
      groupService.getAll({ per_page: 100 })
        .then((found) => setOwnGroups(found?.data ?? []))
        .catch(() => setGroupsFailed(true));
    }
    eventService.getActive()
      .then((found) => setActiveEventId(found?.event?.id ?? null))
      .catch(() => undefined);
  }, [approving, groups]);

  const waiting = (row) => row.approval_status === 'pending';
  const rows = answer?.data ?? [];
  const pages = answer?.last_page ?? 1;
  const total = answer?.total ?? 0;
  const groupOptions = useMemo(() => [...(ownGroups ?? [])]
    .sort((a, b) => (String(a.event_id) === String(activeEventId) ? -1 : 0) - (String(b.event_id) === String(activeEventId) ? -1 : 0))
    .map((one) => ({ ...one, label: `${one.group_code ? `${one.group_code} · ` : ''}${one.name}${one.event_id != null && String(one.event_id) !== String(activeEventId) && one.event?.name ? ` · ${one.event.name}` : ''}` })), [ownGroups, activeEventId]);

  const columns = useMemo(() => [
    { key: 'person', header: say('form.name'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 font-semibold text-ink">
          <span className="truncate">{row.name}</span>
          {me?.id === row.id && <span className="rounded-control bg-canvas px-1.5 py-0.5 text-caption text-ink-secondary">{say('accounts.you')}</span>}
        </span>
        <span className="truncate text-caption text-ink-secondary">{row.email}{row.phone ? ` · ${row.phone}` : ''}</span>
      </span>
    ) },
    { key: 'roles', header: say('form.role'), render: (row) => <span className="text-ink">{rolesNamed((row.roles ?? []).map((one) => one.slug))}</span> },
    { key: 'standing', header: say('standing.label'), render: (row) => (waiting(row)
      ? <StatusPill tone="warning">{say('state.pending')}</StatusPill>
      : <StatusPill tone={row.is_active ? 'success' : 'neutral'}>{say(row.is_active ? 'state.active' : 'state.inactive')}</StatusPill>) },
    { key: 'since', header: '', align: 'end', render: (row) => <span className="text-caption text-ink-secondary">{row.created_at ? say('since', { day: calendarDay(row.created_at) }) : ''}</span> },
    { key: 'actions', header: '', width: 'w-56', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        {waiting(row) && (
          <Button size="sm" variant="secondary" icon={UserCheck} onClick={() => setApproving(row)}>{say('accounts.approve')}</Button>
        )}
        {!waiting(row) && (row.is_active ? (
          <Button size="sm" variant="quiet" disabled={row.id === me?.id} onClick={() => setSwitching(row)}>{say('accounts.switchOff')}</Button>
        ) : (
          <Button size="sm" variant="quiet" onClick={() => setSwitching(row)}>{say('accounts.switchOn')}</Button>
        ))}
        <Button size="sm" variant="quiet" icon={Pencil} onClick={() => setEditing(row)}>{say('accounts.edit')}</Button>
        <Button size="sm" variant="quiet" icon={Trash2} disabled={row.id === me?.id} onClick={() => setRemoving(row)}>{say('accounts.remove')}</Button>
      </span>
    ) },
  ], [me]);

  const changed = (wordsOf) => {
    void read();
    toast.show(wordsOf);
  };

  const empty = search || role || standing
    ? <EmptyState title={say('accounts.none.title')}>{say('accounts.none.text')}</EmptyState>
    : <EmptyState icon={UserPlus} title={say('accounts.empty.title')}>{say('accounts.empty.text')}</EmptyState>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
        <Field id="accounts-search" label={say('accounts.search.label')} className="min-w-56 flex-1">
          {(input) => <TextInput {...input} type="search" value={search} placeholder={say('accounts.search.placeholder')} onChange={narrow(setSearch)} />}
        </Field>
        <Field id="accounts-role" label={say('accounts.roleFilter')} className="w-48">
          {(input) => <Select {...input} value={role} options={roleOptions(roles, { every: true })} onChange={narrow(setRole)} />}
        </Field>
        <Field id="accounts-standing" label={say('standing.label')} className="w-44">
          {(input) => <Select {...input} value={standing} options={[{ value: '', label: say('standing.any') }, { value: 'active', label: say('state.active') }, { value: 'inactive', label: say('state.inactive') }]} onChange={narrow(setStanding)} />}
        </Field>
        <Button variant="quiet" icon={RefreshCw} onClick={() => { void read({ quiet: true }); }}>{say('accounts.refresh')}</Button>
        <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(total === 1 ? 'accounts.countOne' : 'accounts.countMany', { n: total })}</span>
        <Button variant="primary" icon={UserPlus} className="ml-auto" onClick={() => setAdding(true)}>{say('accounts.add')}</Button>
      </div>

      {failed && <InlineNotice tone="danger">{say('accounts.loadFailed')}</InlineNotice>}

      {loading && !answer && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.id)} caption={say('accounts.caption')} empty={empty} pageSize={20} />
          {pages > 1 && (
            <nav aria-label={say('accounts.caption')} className="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-2">
              <Button size="sm" variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>{say('accounts.previous')}</Button>
              <span className="text-caption tabular text-ink-secondary">{say('accounts.page', { page, pages })}</span>
              <Button size="sm" variant="quiet" disabled={page >= pages} onClick={() => setPage(page + 1)}>{say('accounts.next')}</Button>
            </nav>
          )}
        </>
      )}

      <AccountDialog open={adding} roles={roles} onClose={() => setAdding(false)} onSaved={(name) => { setAdding(false); changed(say('form.saved', { name })); }} />
      <AccountDialog open={Boolean(editing)} roles={roles} user={editing} onClose={() => setEditing(null)} onSaved={(name) => { setEditing(null); changed(say('form.savedEdit', { name })); }} />
      <SwitchDialog user={switching} me={me} onClose={() => setSwitching(null)} onDone={(name, on) => { setSwitching(null); changed(say(on ? 'switchOn.done' : 'switchOff.done', { name })); }} />
      <RemoveDialog user={removing} onClose={() => setRemoving(null)} onDone={(name) => { setRemoving(null); changed(say('remove.done', { name })); }} />
      <ApproveDialog person={approving} groups={groupOptions} groupsFailed={groupsFailed} activeEventId={activeEventId} onClose={() => setApproving(null)} onDone={(name, group, mailed) => { setApproving(null); groupsAsked.current = false; changed(approvalsSay(mailed ? 'approve.done' : 'approve.doneNotMailed', { name, group })); }} />
    </div>
  );
}

export function AccountDialog({ open, roles, user, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [chosen, setChosen] = useState(['editor']);
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState(null);
  const [ownRoles, setOwnRoles] = useState(null);

  useEffect(() => {
    if (!open) return;

    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
    setPhone(user?.phone ?? '');
    setChosen(user?.roles?.map((one) => one.slug) ?? ['editor']);
    setActive(user?.is_active ?? true);
    setPassword('');
    setError(null);
    setOwn(null);
    setOwnRoles(null);
  }, [open, user]);

  const save = async () => {
    setError(null);
    setOwn(null);
    setOwnRoles(null);

    const body = { name: name.trim(), email: email.trim(), phone: phone.trim(), roles: chosen, is_active: active };

    if (chosen.length === 0) {
      setOwnRoles(say('form.needRole'));

      return;
    }

    if (password !== '') {
      if (password.length < 8) {
        setOwn(say('form.shortPassword'));

        return;
      }

      body.password = password;
    } else if (!user) {
      setOwn(say('form.needPassword'));

      return;
    }

    setSending(true);

    try {
      if (user) {
        await userService.update(user.id, body);
      } else {
        await userService.create(body);
      }

      onSaved(body.name || (user?.name ?? ''));
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const rolesError = ownRoles ?? fieldError(error, 'roles') ?? fieldError(error, 'roles.0');

  return (
    <Dialog
      open={open}
      width="max-w-lg"
      title={user ? say('form.editTitle', { name: user.name }) : say('form.addTitle')}
      onClose={() => { if (!sending) { setError(null); onClose(); } }}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: () => { setError(null); onClose(); } },
        { label: say(user ? 'form.saveEdit' : 'form.save'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: save },
      ]}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-secondary">{say('form.lead')}</p>

          <Field id="account-name" label={say('form.name')} error={fieldError(error, 'name')} forceError={error != null}>
            {(input) => <TextInput {...input} value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field id="account-email" label={say('form.email')} error={fieldError(error, 'email')} forceError={error != null}>
            {(input) => <TextInput {...input} type="email" value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <Field id="account-phone" label={say('form.phone')} help={say('form.phoneHelp')} error={fieldError(error, 'phone')} forceError={error != null}>
            {(input) => <TextInput {...input} value={phone} autoComplete="off" onChange={(e) => setPhone(e.target.value)} />}
          </Field>
          <fieldset className="flex flex-col gap-2" aria-describedby="account-roles-note">
            <legend className="text-label text-ink">{say('form.role')}</legend>
            <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              {roles.map((one) => (
                <Checkbox
                  key={one.slug}
                  checked={chosen.includes(one.slug)}
                  label={one.name ?? t(`role.${one.slug}`)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, one.slug] : chosen.filter((slug) => slug !== one.slug))}
                />
              ))}
            </div>
            <p id="account-roles-note" className={cx('text-caption', rolesError ? 'text-danger' : 'text-ink-secondary')} role={rolesError ? 'alert' : undefined}>{rolesError ?? say('form.roleHelp')}</p>
          </fieldset>
          <Field id="account-password" label={say(user ? 'form.passwordAgain' : 'form.password')} help={say(user ? 'form.passwordAgainHelp' : 'form.passwordHelp')} error={own ?? fieldError(error, 'password')} forceError={error != null || own != null}>
            {(input) => <TextInput {...input} type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <Checkbox checked={active} onChange={(e) => setActive(e.target.checked)} label={say('form.active')} />
          <p className="-mt-3 text-caption text-ink-secondary">{say('form.activeHelp')}</p>

          {error && !fieldError(error, 'name') && !fieldError(error, 'email') && !fieldError(error, 'phone') && !rolesError && !fieldError(error, 'password') && <InlineNotice tone="danger">{refusalOf(error, say('form.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

function SwitchDialog({ user, me, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const on = !user?.is_active;

  const go = async () => {
    setSending(true);
    setError(null);

    try {
      await userService.toggleStatus(user.id);
      onDone(user.name, on);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(user)}
      title={user ? say(on ? 'switchOn.title' : 'switchOff.title', { name: user.name }) : ''}
      onClose={() => { if (!sending) { setError(null); onClose(); } }}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: () => { setError(null); onClose(); } },
        { label: say(on ? 'switchOn.confirm' : 'switchOff.confirm'), variant: on ? 'primary' : 'danger', busy: sending, onClick: go },
      ]}
    >
      {user && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say(on ? 'switchOn.text' : 'switchOff.text', { name: user.name })}</p>
          {error && <InlineNotice tone="danger">{refusalOf(error, say(on ? 'switchOn.refused' : 'switchOff.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

function RemoveDialog({ user, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const go = async () => {
    setSending(true);
    setError(null);

    try {
      await userService.delete(user.id);
      onDone(user.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(user)}
      title={user ? say('remove.title', { name: user.name }) : ''}
      onClose={() => { if (!sending) { setError(null); onClose(); } }}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: () => { setError(null); onClose(); } },
        { label: say('remove.confirm'), variant: 'danger', busy: sending, onClick: go },
      ]}
    >
      {user && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('remove.text')}</p>
          {error && <InlineNotice tone="danger">{refusalOf(error, say('remove.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
