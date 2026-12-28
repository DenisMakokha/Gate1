import React from 'react';
import { useAuth } from '../context/AuthContext';
import Dashboard from './Dashboard';
import Oversight from './oversight/Oversight';
import Backup from './backup/Backup';
import Broadcast from './broadcast/Broadcast';

/**
 * The role's own screen (docs/upgrade/08-design-system-and-ux.md, section 3): the meeting as it
 * stands for whoever looks after it, and for everyone else the home they had. A group leader does
 * not land on an operations dashboard; an administrator and the coordinator land on the headline.
 */
export default function Home() {
  const { isAdmin, isTeamLead, isGroupLeader, hasAnyRole } = useAuth();

  if (isAdmin() || isTeamLead() || isGroupLeader()) return <Oversight />;

  // A person of Broadcast lives in the library
  if (hasAnyRole(['broadcast'])) return <Broadcast />;

  // The backup team lives on their dashboard (05, section 7)
  if (hasAnyRole(['backup-lead', 'backup'])) return <Backup />;

  return <Dashboard />;
}
