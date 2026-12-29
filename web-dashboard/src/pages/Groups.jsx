import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Pencil, RefreshCw, UserPlus, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { eventService, groupService } from '../services/api';
import groupsWords from '../messages/groups';
import { Button, DataTable, EmptyState, Field, InlineNotice, Select, Skeleton, StatusPill, useToast } from '../ui';
import { AddMemberDialog, GroupDialog, RemoveMemberDialog } from './groups/Dialogs';
import { dayOf, say } from './groups/shared';

const issuesOf = (row) => say(row.open_issues === 1 ? 'openIssuesOne' : 'openIssuesMany', { n: row.open_issues ?? 0 });

/**
 * Groups (08, section 8.1; 03, the groups routes): the groups of a meeting, their leader and their
 * members, one chosen on the left and shown on the right. Administrators and the coordinator read
 * every group, a group leader their own; only an administrator makes, changes, adds to or removes
 * from a group (D-25). The page it replaces offered "New group" and "Add member" to everyone and
 * filled them from the list of accounts, which the server keeps to administrators: for a leader
 * and the coordinator every button failed in silence.
 */
export default function Groups() {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, activeEvent } = useAuth();
  const admin = Boolean(user?.roles?.includes('admin'));

  const [meetings, setMeetings] = useState(null);
  const [meetingsFailed, setMeetingsFailed] = useState(false);
  const [meetingId, setMeetingId] = useState(null);

  const [groups, setGroups] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState(null);

  const [members, setMembers] = useState(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersFailed, setMembersFailed] = useState(false);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [removing, setRemoving] = useState(null);

  const readMeetings = useCallback(async () => {
    try {
      const answer = await eventService.getAll({ per_page: 50 });

      setMeetings(answer?.data ?? []);
      setMeetingsFailed(false);
    } catch {
      setMeetingsFailed(true);
    }
  }, []);

  useEffect(() => {
    void readMeetings();
  }, [readMeetings]);

  // The meeting whose groups are shown: the one chosen, else the one in progress, else the newest
  const chosen = meetings?.find((one) => String(one.id) === String(meetingId)) ?? meetings?.find((one) => one.status === 'active' && String(one.id) === String(activeEvent?.id)) ?? meetings?.find((one) => one.status === 'active') ?? meetings?.[0] ?? null;

  const readGroups = useCallback(async ({ quiet = false } = {}) => {
    if (!chosen) {
      setGroups([]);

      return;
    }

    try {
      const answer = await groupService.getAll({ event_id: chosen.id, per_page: 100 });

      setGroups(answer?.data ?? []);
      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [chosen?.id]);

  useEffect(() => {
    setLoading(true);
    setPicked(null);
    void readGroups();
  }, [readGroups]);

  // The group shown: the one chosen, else the first of the meeting
  const group = groups?.find((one) => String(one.id) === picked) ?? groups?.[0] ?? null;

  const readMembers = useCallback(async (id) => {
    if (!id) {
      setMembers(null);

      return;
    }

    setMembersLoading(true);

    try {
      const answer = await groupService.getMembers(id);

      setMembers(answer?.members ?? []);
      setMembersFailed(false);
    } catch {
      setMembersFailed(true);
    } finally {
      setMembersLoading(false);
    }
  }, []);

  useEffect(() => {
    void readMembers(group?.id);
  }, [group?.id, readMembers]);

  // After a change both are read again, so what is shown is what the server holds
  const changed = async (wordsOf) => {
    await readGroups({ quiet: true });
    await readMembers(group?.id);
    toast.show(wordsOf);
  };

  const meetingOptions = (meetings ?? []).map((one) => ({ value: String(one.id), label: `${one.name} · ${dayOf(one.start_date)}` }));
  const memberIds = useMemo(() => (members ?? []).map((one) => one.id), [members]);

  const columns = useMemo(() => [
    { key: 'member', header: say('detail.member'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium text-ink">{row.name}</span>
        <span className="truncate text-caption text-ink-secondary">{row.email}</span>
      </span>
    ) },
    { key: 'today', header: say('detail.today'), align: 'end', render: (row) => <span className="tabular text-ink">{row.media_today ?? 0}</span> },
    { key: 'issues', header: say('detail.issues'), align: 'end', render: (row) => (row.open_issues > 0 ? <StatusPill tone="warning">{say('openIssuesMany', { n: row.open_issues })}</StatusPill> : <span className="text-ink-secondary">0</span>) },
    { key: 'presence', header: say('detail.presence'), render: (row) => <StatusPill tone={row.is_online ? 'success' : 'neutral'} icon={null}>{say(row.is_online ? 'detail.online' : 'detail.offline')}</StatusPill> },
    ...(admin ? [{ key: 'actions', header: '', width: 'w-28', render: (row) => <Button size="sm" variant="quiet" onClick={() => setRemoving(row)}>{say('detail.remove')}</Button> }] : []),
  ], [admin]);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(admin ? 'lead.admin' : 'lead.reader')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger">{say('meetingsFailed')}</InlineNotice>}

      {meetings !== null && meetings.length === 0 && (
        <EmptyState icon={CalendarPlus} title={say('noMeeting.title')} action={admin ? <Button variant="secondary" onClick={() => navigate('/events')}>{say('noMeeting.toEvents')}</Button> : undefined}>{say('noMeeting.text')}</EmptyState>
      )}

      {meetings !== null && meetings.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="groups-meeting" label={say('meeting.label')} className="min-w-56 flex-1">
              {(input) => <Select {...input} value={chosen?.id ? String(chosen.id) : ''} options={meetingOptions} onChange={(e) => setMeetingId(e.target.value)} />}
            </Field>
            <Button variant="quiet" icon={RefreshCw} onClick={() => { void readMeetings(); void readGroups({ quiet: true }); }}>{say('refresh')}</Button>
            {groups !== null && <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(groups.length === 1 ? 'countOne' : 'countMany', { n: groups.length })}</span>}
            {admin && chosen && <Button variant="primary" icon={Users} className="ml-auto" onClick={() => setAdding(true)}>{say('newGroup')}</Button>}
          </div>

          {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

          <div className="grid gap-6 lg:grid-cols-[minmax(0,19rem)_1fr]">
            <nav aria-label={say('listLabel')} className="flex min-w-0 flex-col rounded-card border border-line bg-surface">
              {loading && groups === null && <Skeleton kind="card" className="m-4" />}
              {groups !== null && groups.length === 0 && (
                <div className="p-4">
                  <EmptyState icon={Users} title={say('none.title')} action={admin ? <Button variant="secondary" onClick={() => setAdding(true)}>{say('newGroup')}</Button> : undefined}>{say('none.text')}</EmptyState>
                </div>
              )}
              {groups !== null && groups.length > 0 && (
                <ul className="flex flex-col gap-1 p-2">
                  {groups.map((one) => {
                    const here = String(one.id) === String(group?.id);

                    return (
                      <li key={one.id}>
                        <button
                          type="button"
                          aria-current={here ? 'true' : undefined}
                          onClick={() => setPicked(String(one.id))}
                          className={`flex w-full flex-col gap-0.5 rounded-control px-3 py-2 text-left transition-colors duration-press motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-primary ${here ? 'bg-primary-soft' : 'hover:bg-canvas'}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-label font-semibold text-ink">{one.group_code} · {one.name}</span>
                            {one.open_issues > 0 && <StatusPill tone="warning">{say('openIssuesMany', { n: one.open_issues })}</StatusPill>}
                          </span>
                          <span className="truncate text-caption text-ink-secondary">{one.leader?.name ?? say('detail.noLeader')} · {say(one.members_count === 1 ? 'membersOne' : 'membersMany', { n: one.members_count ?? 0 })}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </nav>

            <div className="min-w-0">
              {!loading && !group && <EmptyState icon={Users} title={say('choose.title')}>{say('choose.text')}</EmptyState>}

              {group && (
                <section aria-labelledby="group-heading" className="flex flex-col gap-6 rounded-card border border-line bg-surface p-5 lg:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h2 id="group-heading" className="text-title text-ink">{group.group_code} · {group.name}</h2>
                      <p className="max-w-2xl whitespace-pre-wrap text-body text-ink-secondary">{group.description || say('detail.noAbout')}</p>
                      <p className="text-caption text-ink-secondary">{say('detail.meeting')}: {group.event?.name ?? chosen?.name} · <StatusPill tone={group.is_active ? 'success' : 'neutral'} icon={null}>{say(group.is_active ? 'detail.active' : 'detail.inactive')}</StatusPill></p>
                    </div>
                    {admin && (
                      <span className="flex flex-wrap items-center gap-2">
                        <Button variant="quiet" icon={Pencil} onClick={() => setEditing(true)}>{say('detail.change')}</Button>
                        <Button variant="primary" icon={UserPlus} onClick={() => setAddingMember(true)}>{say('detail.add')}</Button>
                      </span>
                    )}
                  </div>

                  <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-label text-ink-secondary">{say('detail.leader')}</dt>
                      <dd className="text-body text-ink">{group.leader?.name ?? say('detail.noLeader')}</dd>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-label text-ink-secondary">{say('detail.phone')}</dt>
                      <dd className="text-body text-ink">{group.leader_phone || '—'}</dd>
                    </div>
                  </dl>

                  <div className="flex flex-col gap-3">
                    <h3 className="text-label font-semibold text-ink">{say('detail.members')}</h3>
                    {membersFailed && <InlineNotice tone="danger">{say('detail.membersFailed')}</InlineNotice>}
                    {membersLoading && !members && <Skeleton kind="card" />}
                    {members !== null && (
                      <DataTable
                        columns={columns}
                        rows={members}
                        rowKey={(row) => String(row.id)}
                        caption={say('detail.members')}
                        pageSize={50}
                        empty={<EmptyState icon={UserPlus} title={say(admin ? 'detail.noMembers' : 'detail.noMembersReader')} />}
                      />
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        </>
      )}

      <GroupDialog open={adding} meeting={chosen} onClose={() => setAdding(false)} onSaved={(name, id) => { setAdding(false); if (id) setPicked(String(id)); void changed(say('form.saved', { name })); }} />
      <GroupDialog open={editing} group={group} meeting={chosen} onClose={() => setEditing(false)} onSaved={(name) => { setEditing(false); void changed(say('form.savedEdit', { name })); }} />
      <AddMemberDialog group={addingMember ? group : null} memberIds={memberIds} onClose={() => setAddingMember(false)} onDone={(name, groupName) => { setAddingMember(false); void changed(say('add.done', { name, group: groupName })); }} />
      <RemoveMemberDialog member={removing} group={group} onClose={() => setRemoving(null)} onDone={(name, groupName) => { setRemoving(null); void changed(say('remove.done', { name, group: groupName })); }} />
    </div>
  );
}
