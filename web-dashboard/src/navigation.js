import {
  Activity, AlertTriangle, BarChart3, Calendar, Camera, CheckCircle2, Clock, FileText, Film, Gauge, HardDrive, Heart,
  Clapperboard, ClipboardCheck, Eye, HelpCircle, Home as HomeIcon, Laptop, ScrollText, Search, Settings, Shield, Tag, TrendingUp, UserCheck, UserCog, Users,
} from 'lucide-react';
import Home from './pages/Home';
import Events from './pages/Events';
import Groups from './pages/Groups';
import Cameras from './pages/Cameras';
import Operations from './pages/Operations';
import Oversight from './pages/oversight/Oversight';
import Broadcast from './pages/broadcast/Broadcast';
import Closeout from './pages/closeout/Closeout';
import AnalyticsDashboard from './pages/AnalyticsDashboard';
import SearchPage from './pages/search/Search';
import Library from './pages/library/Library';
import QualityControl from './pages/quality/QualityControl';
import Issues from './pages/issues/Issues';
import HealingCases from './pages/healing/HealingCases';
import Backup from './pages/backup/Backup';
import StorageForecast from './pages/storage/StorageForecast';
import DataProtection from './pages/protection/Protection';
import Devices from './pages/devices/Devices';
import UsersPage from './pages/Users';
import Approvals from './pages/Approvals';
import AuditLogs from './pages/AuditLogs';
import SettingsPage from './pages/Settings';
import TagFormPage from './pages/TagForm';
import Profile from './pages/Profile';
import Notifications from './pages/Notifications';
import Reports from './pages/Reports';
import Shifts from './pages/Shifts';
import ActivityFeed from './pages/ActivityFeed';
import Help from './pages/Help';

// The dashboard's pages, each in one of the six groups of 08 section 8.1, in that order. A role
// sees a group's pages only where it may use them, and a group with nothing for a role is not
// shown (08 section 3: "the navigation shows the groups that role uses, in the order of the
// table, and nothing else"). The routes and their guards are made from this table too, so the
// menu, the address and the role rule can never disagree.

/** Every role an account can have, as the server names it. */
export const ROLES = ['admin', 'team-lead', 'group-leader', 'qa-lead', 'qa', 'backup-lead', 'backup', 'broadcast', 'editor'];

const everyone = ROLES;
// The team lead, a group leader and an administrator look after the meeting
const meeting = ['admin', 'team-lead', 'group-leader'];
// Review is QA's, with the leaders who step in
const review = ['admin', 'team-lead', 'group-leader', 'qa-lead', 'qa'];
// Storage is the backup team's, with the team lead and an administrator
const storage = ['admin', 'team-lead', 'backup-lead', 'backup'];
// Those who manage people
const managers = ['admin', 'team-lead', 'group-leader', 'qa-lead', 'backup-lead'];

/**
 * A page: `name` as the menu says it, `path`, `icon` (decorative: the name carries the meaning),
 * `roles` that may use it, and `page`, the screen itself.
 */
export const navigation = [
  {
    name: 'Home',
    items: [
      { name: 'Home', path: '/', icon: HomeIcon, roles: everyone, page: Home },
    ],
  },
  {
    name: 'Meeting',
    items: [
      { name: 'Groups', path: '/groups', icon: Users, roles: meeting, page: Groups },
      { name: 'Events', path: '/events', icon: Calendar, roles: ['admin', 'team-lead'], page: Events },
      { name: 'Operations center', path: '/operations', icon: Gauge, roles: meeting, page: Operations },
      { name: 'Oversight', path: '/oversight', icon: Eye, roles: meeting, page: Oversight },
      { name: 'Close-out', path: '/closeout', icon: ClipboardCheck, roles: meeting, page: Closeout },
      { name: 'Analytics', path: '/analytics-dashboard', icon: BarChart3, roles: meeting, page: AnalyticsDashboard },
      { name: 'Cameras', path: '/cameras', icon: Camera, roles: ['admin', 'team-lead'], page: Cameras },
    ],
  },
  {
    name: 'Review',
    items: [
      { name: 'Broadcast library', path: '/broadcast', icon: Clapperboard, roles: ['broadcast', 'admin', 'team-lead'], page: Broadcast },
      { name: 'Quality control', path: '/quality-control', icon: CheckCircle2, roles: review, page: QualityControl },
      { name: 'Issues', path: '/issues', icon: AlertTriangle, roles: review, page: Issues },
      { name: 'Healing cases', path: '/healing-cases', icon: Heart, roles: meeting, page: HealingCases },
      { name: 'Search and playback', path: '/search', icon: Search, roles: review, page: SearchPage },
      { name: 'Media library', path: '/media', icon: Film, roles: ['admin', 'team-lead'], page: Library },
    ],
  },
  {
    name: 'Storage',
    items: [
      // The backup team's dashboard (05, section 7; 07, 6.3), in place of the earlier Backups page
      { name: 'Backup', path: '/backup', icon: HardDrive, roles: storage, page: Backup },
      { name: 'Storage forecast', path: '/storage-forecast', icon: TrendingUp, roles: storage, page: StorageForecast },
      // What happens to the footage once a meeting closes: the local cleanup, removal requests, retention (07, 6.4 to 6.6)
      { name: 'Data protection', path: '/data-protection', icon: Shield, roles: ['admin', 'team-lead', 'backup-lead', 'backup'], page: DataProtection },
    ],
  },
  {
    name: 'People',
    items: [
      { name: 'Users', path: '/users', icon: UserCog, roles: managers, page: UsersPage },
      { name: 'Shifts', path: '/shifts', icon: Clock, roles: ['admin', 'team-lead', 'group-leader'], page: Shifts },
      { name: 'Approvals', path: '/approvals', icon: UserCheck, roles: ['admin', 'team-lead', 'group-leader'], page: Approvals },
    ],
  },
  {
    name: 'System',
    items: [
      { name: 'Reports', path: '/reports', icon: FileText, roles: meeting, page: Reports },
      { name: 'Activity', path: '/activity-feed', icon: Activity, roles: meeting, page: ActivityFeed },
      { name: 'Audit', path: '/audit-logs', icon: ScrollText, roles: ['admin'], page: AuditLogs },
      // The computers that run the app, and which of them may work (03, section 2); the design's table lists it first among these, and it stands after Audit here because it is looked at when a computer asks to join or is lost, not day by day
      { name: 'Devices', path: '/devices', icon: Laptop, roles: ['admin'], page: Devices },
      { name: 'Tag form', path: '/tag-form', icon: Tag, roles: ['admin'], page: TagFormPage },
      { name: 'Settings', path: '/settings', icon: Settings, roles: ['admin'], page: SettingsPage },
    ],
  },
];

/** Help is for everyone and stands on its own, after the groups. */
export const helpPage = { name: 'Help', path: '/help', icon: HelpCircle, roles: everyone, page: Help };

/** The two pages that are the person's own, reached from the bottom of the menu. */
export const ownPages = [
  { name: 'Notifications', path: '/notifications', page: Notifications },
  { name: 'Profile', path: '/profile', page: Profile },
];

/** Pages reached another way than the menu: sign-in and its neighbours, and the Gallery. */
export const outsideTheNavigation = ['/login', '/register', '/forgot-password', '/reset-password', '/gallery'];

/** Every page of the menu, groups and help alike. */
export function everyPage() {
  return [...navigation.flatMap((group) => group.items), helpPage];
}

/** The page at a path, or null. */
export function pageAt(pathname) {
  return everyPage().find((item) => item.path === pathname) || null;
}

/** The groups a person with these roles may use, in order, each holding only the pages they may use. */
export function navigationFor(roleNames) {
  const mayUse = (item) => item.roles.some((role) => roleNames.includes(role));

  return navigation
    .map((group) => ({ ...group, items: group.items.filter(mayUse) }))
    .filter((group) => group.items.length > 0);
}
