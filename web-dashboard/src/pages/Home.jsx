import React from 'react';
import { useAuth } from '../context/AuthContext';
import Oversight from './oversight/Oversight';
import MyDay from './myday/MyDay';
import Backup from './backup/Backup';
import Broadcast from './broadcast/Broadcast';
import QualityControl from './quality/QualityControl';

/**
 * The role's own screen (docs/upgrade/08-design-system-and-ux.md, section 3): the meeting as it
 * stands for whoever looks after it, and for everyone else the one they live in. A group leader does
 * not land on an operations dashboard; an administrator and the coordinator land on the headline;
 * an editor lands on their own numbers; a QA reviewer on the review queue; a person of Broadcast on
 * the library; the backup team on their dashboard.
 */
export default function Home() {
  const { isAdmin, isTeamLead, isGroupLeader, hasAnyRole } = useAuth();

  if (isAdmin() || isTeamLead() || isGroupLeader()) return <Oversight />;

  // A person of Broadcast lives in the library
  if (hasAnyRole(['broadcast'])) return <Broadcast />;

  // The backup team lives on their dashboard (05, section 7)
  if (hasAnyRole(['backup-lead', 'backup'])) return <Backup />;

  // QA lives in the review queue
  if (hasAnyRole(['qa-lead', 'qa'])) return <QualityControl />;

  // An editor on their own day: their numbers and their issues (08, section 3)
  return <MyDay />;
}
