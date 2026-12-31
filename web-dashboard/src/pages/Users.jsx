import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { groupService, userService } from '../services/api';
import users from '../messages/users';
import { words } from '../messages';
import { Button, InlineNotice, Skeleton, Tabs } from '../ui';
import { statusOf } from './refusal';
import Accounts from './users/Accounts';
import Invitations from './users/Invitations';
import Many from './users/Many';

const say = words(users);

/**
 * The roles the server lets a manager give, as its own rule has it (UserController,
 * getManageableRoles). An administrator's list leaves broadcast out here because the
 * server's does: a person of broadcast is added one by one, as an account.
 */
export const MAY_GIVE = {
  admin: ['admin', 'team-lead', 'group-leader', 'qa-lead', 'qa', 'backup-lead', 'backup', 'editor'],
  'team-lead': ['group-leader', 'qa-lead', 'qa', 'backup-lead', 'backup', 'editor'],
  'group-leader': ['editor'],
  'qa-lead': ['qa'],
  'backup-lead': ['backup'],
};

export const mayGiveOf = (user) => Object.keys(MAY_GIVE).find((role) => user?.roles?.includes(role)) ?? '';

const groupsOf = (answer) => (Array.isArray(answer) ? answer : answer?.data ?? []);

/**
 * Users (08, section 8.1; 03, the users routes): an administrator's accounts, and, for every
 * manager, invitations and adding many at once for the roles the server lets them give. The
 * page it replaces asked every manager for the list of accounts, which the server keeps to
 * administrators: a group leader opened it to an empty page and refusals in the console.
 *
 * The groups too are not every manager's to read: the server keeps them to administrators, the
 * coordinator and group leaders, and refuses the others. A refusal is not a failure of the page: it
 * says there is no group to choose, and the invitation and the many go for no group in particular.
 * Until 31 December 2026 the page read the groups for every manager, so on a real server a QA lead
 * and a backup lead opened Users to "The accounts could not be read." and no tab that worked.
 */
export default function Users() {
  const { user } = useAuth();
  const admin = user?.roles?.includes('admin');
  const giver = mayGiveOf(user);

  const [roles, setRoles] = useState([]);
  const [groups, setGroups] = useState([]);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  const tabs = useMemo(() => [
    ...(admin ? [{ key: 'accounts', label: say('tabs.accounts') }] : []),
    { key: 'invitations', label: say('tabs.invitations') },
    { key: 'many', label: say('tabs.many') },
  ], [admin]);

  const [chosen, setChosen] = useState('accounts');
  // The first tab a person has, until they choose another: an administrator's is the accounts, a manager's the invitations
  const tab = tabs.some((one) => one.key === chosen) ? chosen : tabs[0].key;

  const read = useCallback(async () => {
    try {
      const [rolesAnswer, groupsAnswer] = await Promise.all([
        userService.getRoles(),
        groupService.getAll().catch((error) => {
          if (Number(statusOf(error)) === 403) return [];

          throw error;
        }),
      ]);

      setRoles(Array.isArray(rolesAnswer) ? rolesAnswer : []);
      setGroups(groupsOf(groupsAnswer));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say(admin ? 'lead.admin' : 'lead.manager')}</p>
      </header>

      {!giver && ready && !failed && <InlineNotice tone="warning">{say('lead.manager')}</InlineNotice>}

      <Tabs id="users" tabs={tabs} value={tab} aria-label={say('tabs.label')} onChange={setChosen} />

      {(!ready || failed) && (
        <div className="flex flex-col gap-4">
          {failed && (
            <InlineNotice role="alert" tone="danger" action={<Button size="sm" variant="quiet" onClick={() => { setReady(false); void read(); }}>{say('readAgain')}</Button>}>
              {say('loadFailed')}
            </InlineNotice>
          )}
          {!ready && <Skeleton kind="card" />}
        </div>
      )}

      {ready && !failed && (
        <>
          {tab === 'accounts' && admin && <Accounts roles={roles} me={user} groups={groups} />}
          {tab === 'invitations' && giver && <Invitations roles={roles} groups={groups} mayGive={MAY_GIVE[giver]} />}
          {tab === 'many' && giver && <Many roles={roles} groups={groups} mayGive={MAY_GIVE[giver]} />}
        </>
      )}
    </div>
  );
}
