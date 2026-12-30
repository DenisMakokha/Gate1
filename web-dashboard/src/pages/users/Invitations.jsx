import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2Off } from 'lucide-react';
import { userService } from '../../services/api';
import users from '../../messages/users';
import { t, words } from '../../messages';
import { Button, DataTable, Dialog, EmptyState, Field, InlineNotice, Select, Skeleton, StatusPill, TextInput, calendarDay, timeUntil, useToast } from '../../ui';
import { refusalOf } from '../refusal';

const say = words(users);


/** Puts text on the clipboard; a browser that refuses says so by leaving the button as it was */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);

    return true;
  } catch {
    return false;
  }
}

/**
 * Invitations: links a person follows to make their own account, with the role and the group
 * chosen here (03, the users routes). A manager's as well as an administrator's, for the roles
 * the server lets them give. Shown with how many uses are left and until when they work.
 */
export default function Invitations({ roles, groups, mayGive }) {
  const toast = useToast();

  // Editor to start with where it may be given: the one most links are for, and the least a link can give
  const [role, setRole] = useState(mayGive.includes('editor') ? 'editor' : (mayGive[0] ?? ''));
  const [group, setGroup] = useState('');
  const [uses, setUses] = useState(10);
  const [days, setDays] = useState(7);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);

  const [links, setLinks] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const [revokeError, setRevokeError] = useState(null);
  const [sending, setSending] = useState(false);

  const read = useCallback(async () => {
    try {
      const answer = await userService.getInvitations();

      setLinks(answer?.invitations ?? []);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  const give = roles.filter((one) => mayGive.includes(one.slug));
  const groupOptions = [{ value: '', label: say('invitations.groupNone') }, ...(groups ?? []).map((one) => ({ value: String(one.id), label: one.name }))];

  const make = async () => {
    setMaking(true);
    setError(null);
    setCopied(false);

    try {
      const answer = await userService.createInvitation({ role, group_id: group || null, max_uses: Number(uses), expires_days: Number(days) });

      setMade(answer?.invitation ?? null);
      toast.show(say('invitations.made'));
      void read();
    } catch (caught) {
      setError(caught);
    } finally {
      setMaking(false);
    }
  };

  const copy = async (text) => {
    if (await copyText(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const revoke = async () => {
    setSending(true);
    setRevokeError(null);

    try {
      await userService.revokeInvitation(revoking.id);
      toast.show(say('invitations.revoked'));
      setRevoking(null);
      void read();
    } catch (caught) {
      setRevokeError(caught);
    } finally {
      setSending(false);
    }
  };

  const columns = [
    { key: 'role', header: say('invitations.role'), render: (row) => <span className="font-medium text-ink">{t(`role.${row.role}`)}</span> },
    { key: 'group', header: say('invitations.group'), render: (row) => <span className="text-ink-secondary">{row.group_name ?? '—'}</span> },
    { key: 'used', header: say('invitations.usesHeader'), render: (row) => <span className="tabular text-ink">{say('invitations.used', { used: row.uses_count, max: row.max_uses })}</span> },
    { key: 'expires', header: say('invitations.expiresHeader'), render: (row) => <span className="flex flex-col"><span className="text-ink">{calendarDay(row.expires_at)}</span><span className="text-caption text-ink-secondary">{timeUntil(row.expires_at)}</span></span> },
    { key: 'state', header: '', render: (row) => <StatusPill tone={row.remaining > 0 ? 'success' : 'neutral'}>{say(row.remaining > 0 ? 'invitations.stillWorks' : 'invitations.usedUp')}</StatusPill> },
    { key: 'by', header: say('invitations.byHeader'), render: (row) => <span className="text-caption text-ink-secondary">{row.created_by ?? '—'}</span> },
    { key: 'actions', header: '', width: 'w-56', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        <Button size="sm" variant="quiet" icon={Copy} onClick={() => { void copy(row.link); }}>{say('invitations.copy')}</Button>
        <Button size="sm" variant="quiet" icon={Link2Off} onClick={() => { setRevokeError(null); setRevoking(row); }}>{say('invitations.revoke')}</Button>
      </span>
    ) },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="invitations-make" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="flex flex-col gap-0.5">
          <h2 id="invitations-make" className="text-title text-ink">{say('invitations.heading')}</h2>
          <p className="max-w-3xl text-caption text-ink-secondary">{say((groups ?? []).length > 0 ? 'invitations.lead' : 'invitations.leadNoGroup')}</p>
        </div>

        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field id="invitation-role" label={say('invitations.role')}>
            {(input) => <Select {...input} value={role} options={give.map((one) => ({ value: one.slug, label: one.name ?? t(`role.${one.slug}`) }))} onChange={(e) => setRole(e.target.value)} />}
          </Field>
          {/* No groups to choose from, for a manager the server shows none to: the invitation is for no group in particular */}
          {(groups ?? []).length > 0 && (
            <Field id="invitation-group" label={say('invitations.group')}>
              {(input) => <Select {...input} value={group} options={groupOptions} onChange={(e) => setGroup(e.target.value)} />}
            </Field>
          )}
          <Field id="invitation-uses" label={say('invitations.uses')} help="1 to 500">
            {(input) => <TextInput {...input} type="number" min="1" max="500" value={uses} onChange={(e) => setUses(e.target.value)} />}
          </Field>
          <Field id="invitation-days" label={say('invitations.days')} help="1 to 30">
            {(input) => <TextInput {...input} type="number" min="1" max="30" value={days} onChange={(e) => setDays(e.target.value)} />}
          </Field>
        </div>

        <span className="flex items-center gap-3">
          <Button variant="primary" busy={making} busyLabel={say('invitations.making')} disabled={!role} onClick={make}>{say('invitations.make')}</Button>
        </span>

        {made && (
          <div className="flex flex-col gap-2 rounded-control bg-canvas p-4">
            <InlineNotice tone="success">{say('invitations.made')}</InlineNotice>
            <Field id="invitation-link" label={say('invitations.linkLabel')}>
              {(input) => <TextInput {...input} value={made.link} readOnly onFocus={(e) => e.target.select()} />}
            </Field>
            <span className="flex items-center gap-2">
              <Button size="sm" variant="secondary" icon={copied ? Check : Copy} onClick={() => { void copy(made.link); }}>{say('invitations.copy')}</Button>
              {copied && <span className="text-caption text-success" role="status">{say('invitations.copied')}</span>}
            </span>
          </div>
        )}

        {error && <InlineNotice tone="danger">{refusalOf(error, say('invitations.refused'))}</InlineNotice>}
      </section>

      <section aria-labelledby="invitations-list" className="flex flex-col gap-3">
        <h2 id="invitations-list" className="text-title text-ink">{say('invitations.listCaption')}</h2>

        {loadFailed && <InlineNotice tone="danger">{say('invitations.loadFailed')}</InlineNotice>}
        {links === null && !loadFailed && <Skeleton kind="card" />}
        {links !== null && (
          <DataTable
            columns={columns}
            rows={links}
            rowKey={(row) => String(row.id)}
            caption={say('invitations.listCaption')}
            empty={<EmptyState title={say('invitations.none.title')}>{say('invitations.none.text')}</EmptyState>}
          />
        )}
      </section>

      <Dialog
        open={Boolean(revoking)}
        title={say('invitations.revokeTitle')}
        onClose={() => { if (!sending) { setRevoking(null); } }}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => setRevoking(null) },
          { label: say('invitations.revokeConfirm'), variant: 'danger', busy: sending, onClick: revoke },
        ]}
      >
        <p className="text-body text-ink-secondary">{say('invitations.revokeText')}</p>
        {revokeError && <InlineNotice tone="danger">{refusalOf(revokeError, '')}</InlineNotice>}
      </Dialog>
    </div>
  );
}
