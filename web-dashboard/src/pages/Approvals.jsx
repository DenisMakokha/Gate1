import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UserCheck, UserX, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { groupService, registrationService } from '../services/api';
import approvals from '../messages/approvals';
import { absoluteTime, Button, DataTable, EmptyState, InlineNotice, Loading, Skeleton, useToast } from '../ui';
import { ApproveDialog, RefuseDialog } from './approvals/Dialogs';
import { groupName, say } from './approvals/shared';

const PER_PAGE = 20;

/**
 * Approvals (08, section 8.1; 03, the accounts waiting): the people who asked for their own
 * account and are waiting, the newest first, each approved into a group as an editor or refused
 * with a reason, the server mailing them either way. An administrator and the coordinator decide
 * for everyone, a group leader for the people of their groups and those of no group yet, into
 * their own groups. The page it replaces offered to send an invitation by mail from here, which
 * the server cannot do (an account's password may not be empty): invitations are the links made
 * in Users, and this page sends nobody anywhere but there.
 */
export default function Approvals() {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, activeEvent } = useAuth();
  const roles = user?.roles ?? [];
  const leaderOnly = roles.includes('group-leader') && !roles.includes('admin') && !roles.includes('team-lead');

  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // The groups a person may be approved into, read once, when the first approval is begun
  const [groups, setGroups] = useState(null);
  const [groupsFailed, setGroupsFailed] = useState(false);

  const [approving, setApproving] = useState(null);
  const [refusing, setRefusing] = useState(null);

  // One read at a time; a change while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const list = await registrationService.getPending({ page });

      // The last person of a page decided: the page before is shown rather than an empty one
      if ((list?.data ?? []).length === 0 && (list?.current_page ?? 1) > 1) {
        setPage(list.current_page - 1);

        return;
      }

      setAnswer(list);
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
  }, [page]);

  latest.current = read;

  useEffect(() => {
    setLoading(true);
    void read();
  }, [read]);

  // Read every time a dialog opens, not once a visit: until 31 December 2026 the list was read once, and a
  // group made while the page was open (another tab, the Groups page) never appeared among the choices
  useEffect(() => {
    if (!approving) return;

    let live = true;
    groupService.getAll({ per_page: 100 })
      .then((found) => { if (live) { setGroups(found?.data ?? []); setGroupsFailed(false); } })
      .catch(() => { if (live) setGroupsFailed(true); });

    return () => { live = false; };
  }, [approving]);

  // After a decision the list is read again, so what is shown is what the server holds
  const changed = (wordsOf) => {
    void read({ quiet: true });
    toast.show(wordsOf);
  };

  const rows = answer?.data ?? [];
  const total = answer?.total ?? 0;
  const pages = answer?.last_page ?? 1;
  // Only an administrator sets the server's mail; the others are told to ask for it
  const mailWords = roles.includes('admin') ? 'mailNotSet' : 'mailNotSetAsk';

  // The groups a person may join, the meeting in progress first; each with the name it goes by in a list
  const groupOptions = useMemo(() => [...(groups ?? [])]
    .sort((a, b) => (String(a.event_id) === String(activeEvent?.id) ? -1 : 0) - (String(b.event_id) === String(activeEvent?.id) ? -1 : 0))
    .map((one) => ({ ...one, label: groupName(one, activeEvent?.id) })), [groups, activeEvent?.id]);

  const columns = useMemo(() => [
    // Everything of a person in one place: their name, how to reach them, the groups they are in already
    { key: 'who', header: say('columns.who'), render: (row) => {
      const joined = (row.groups ?? []).map((one) => (one.group_code ? `${one.group_code} · ${one.name}` : one.name));

      return (
        <span className="flex w-60 flex-col gap-0.5">
          <span className="truncate font-medium text-ink">{row.name}</span>
          <span className="truncate text-caption text-ink-secondary">{row.email}</span>
          {row.phone && <span className="truncate text-caption text-ink-secondary">{row.phone}</span>}
          <span className={`truncate text-caption ${joined.length > 0 ? 'text-ink' : 'text-ink-secondary'}`}>{joined.length > 0 ? joined.join(', ') : say('noGroups')}</span>
        </span>
      );
    } },
    { key: 'asked', header: say('columns.asked'), render: (row) => <span className="whitespace-nowrap tabular text-ink">{absoluteTime(row.created_at)}</span> },
    // A width of its own, so that a long reason is cut here and never pushes the buttons off the card
    { key: 'why', header: say('columns.why'), render: (row) => (row.registration_notes ? <span className="line-clamp-2 w-48 whitespace-normal text-ink-secondary min-[1400px]:w-96" title={row.registration_notes}>{row.registration_notes}</span> : <span className="text-ink-secondary">—</span>) },
    { key: 'actions', header: '', width: 'w-56 whitespace-nowrap', render: (row) => (
      <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
        <Button size="sm" variant="quiet" icon={UserX} onClick={() => setRefusing(row)}>{say('actions.refuse')}</Button>
        <Button size="sm" variant="secondary" icon={UserCheck} onClick={() => setApproving(row)}>{say('actions.approve')}</Button>
      </span>
    ) },
  ], []);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(leaderOnly ? 'lead.leader' : 'lead.staff')}</p>
      </header>

      <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4">
        {answer && <span className="text-caption tabular text-ink-secondary" role="status">{say(total === 1 ? 'countOne' : 'countMany', { n: total })}</span>}
        <Button variant="quiet" onClick={() => { void read({ quiet: true }); }}>{say('refresh')}</Button>
      </div>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

      {/* Until 31 December 2026 the page said "they are mailed" whatever the server had done; the server now says whether mail is set */}
      {answer && answer.mail_set === false && (
        <InlineNotice role="alert" tone="warning" action={roles.includes('admin') ? <Button size="sm" variant="quiet" onClick={() => navigate('/settings')}>{say('toSettings')}</Button> : null}>
          {say(mailWords)}
        </InlineNotice>
      )}

      {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

      {answer && rows.length === 0 && (
        <EmptyState icon={UserCheck} title={say('empty.title')} action={<Button variant="secondary" icon={Users} onClick={() => navigate('/users')}>{say('empty.toUsers')}</Button>}>{say('empty.text')} {say('empty.invite')}</EmptyState>
      )}

      {answer && rows.length > 0 && (
        <>
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(row) => String(row.id)}
            caption={say('title')}
            pageSize={PER_PAGE}
          />
          {pages > 1 && (
            <nav aria-label={say('title')} className="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-2">
              <Button size="sm" variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>{say('previous')}</Button>
              <span className="text-caption tabular text-ink-secondary">{say('page', { page, pages })}</span>
              <Button size="sm" variant="quiet" disabled={page >= pages} onClick={() => setPage(page + 1)}>{say('next')}</Button>
            </nav>
          )}
        </>
      )}

      <ApproveDialog person={approving} groups={groupOptions} groupsFailed={groupsFailed} activeEventId={activeEvent?.id} onClose={() => setApproving(null)} onDone={(name, group, mailed) => { setApproving(null); changed(say(mailed ? 'approve.done' : 'approve.doneNotMailed', { name, group })); }} />
      <RefuseDialog person={refusing} onClose={() => setRefusing(null)} onDone={(name, mailed) => { setRefusing(null); changed(say(mailed ? 'refuse.done' : 'refuse.doneNotMailed', { name })); }} />
    </div>
  );
}
