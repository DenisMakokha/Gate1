import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, LogOut, Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { authService } from '../services/api';
import { helpPage, navigationFor } from '../navigation';
import { useConnection } from './useConnection';
import { Banner, Button, Loading, Skeleton, absoluteTime, t } from '../ui';
import { rolesNamed } from '../messages';

// How often the dashboard asks the server again while it is gone, so that the banner leaves by itself
const ASK_AGAIN_MS = 15_000;

/** Asks the server the lightest question. The answer, or its absence, is noted by the call itself. */
function askAgain() {
  authService.me().catch(() => undefined);
}

const linkClass = (active) => `flex h-9 items-center gap-3 rounded-control px-3 text-body transition-colors duration-press motion-reduce:transition-none ${
  active ? 'bg-primary-soft font-semibold text-primary' : 'text-ink-secondary hover:bg-canvas hover:text-ink'
}`;

/**
 * The frame of every page: the menu on the left, with the person at the bottom of it, and the
 * page's own content beside it. The menu shows this person's groups and nothing else.
 */
export default function Layout({ children }) {
  const { user, logout, getRoleNames } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const connection = useConnection();
  const [menuOpen, setMenuOpen] = useState(false);

  const roleNames = getRoleNames();
  const groups = navigationFor(roleNames);
  const name = user?.name || '';

  // Choosing a page closes the menu, which is for narrow screens
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (connection.reachable !== false) return undefined;

    const timer = setInterval(askAgain, ASK_AGAIN_MS);

    return () => clearInterval(timer);
  }, [connection.reachable]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const staleLine = connection.lastAnswerAt
    ? t('connection.asOf', { time: absoluteTime(connection.lastAnswerAt) })
    : t('connection.neverChecked');

  return (
    <div className="min-h-screen bg-canvas">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-surface"
      >
        {t('nav.skipToContent')}
      </a>

      {/* The menu. Closed and out of reach on narrow screens until the menu button opens it; always there beside the content on wide ones */}
      {menuOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-ink/30 lg:hidden"
          aria-label={t('nav.closeMenu')}
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside
        id="app-menu"
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-surface transition-transform duration-panel motion-reduce:transition-none lg:translate-x-0 lg:visible ${
          menuOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-control bg-primary text-label text-surface" aria-hidden="true">G1</span>
            <span className="leading-tight">
              <span className="block text-label text-ink">Gate 1</span>
              <span className="block text-caption text-ink-muted">Powered by Nelium Systems</span>
            </span>
          </Link>
          <button
            type="button"
            className="rounded-control p-1.5 text-ink-secondary hover:bg-canvas hover:text-ink lg:hidden"
            aria-label={t('nav.closeMenu')}
            onClick={() => setMenuOpen(false)}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label={t('nav.main')} className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <div key={group.name} className="mb-5">
              <p className="mb-1 px-3 text-caption text-ink-muted">{group.name}</p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = location.pathname === item.path;

                  return (
                    <li key={item.path}>
                      <Link to={item.path} className={linkClass(active)} aria-current={active ? 'page' : undefined}>
                        <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                        {item.name}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <div className="border-t border-line pt-4">
            <Link
              to={helpPage.path}
              className={linkClass(location.pathname === helpPage.path)}
              aria-current={location.pathname === helpPage.path ? 'page' : undefined}
            >
              <helpPage.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              {helpPage.name}
            </Link>
          </div>
        </nav>

        <div className="shrink-0 border-t border-line p-3">
          <Link to="/profile" className="flex items-center gap-3 rounded-control p-2 hover:bg-canvas">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-label text-primary" aria-hidden="true">
              {name.charAt(0).toUpperCase() || '?'}
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-label text-ink">{name}</span>
              <span className="block truncate text-caption text-ink-secondary">{rolesNamed(roleNames)}</span>
            </span>
          </Link>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Link to="/notifications" className="flex h-9 items-center justify-center gap-2 rounded-control border border-line-strong text-label text-ink hover:bg-canvas">
              <Bell className="h-4 w-4" aria-hidden="true" />
              {t('nav.notifications')}
            </Link>
            <Button icon={LogOut} onClick={handleLogout}>{t('nav.signOut')}</Button>
          </div>
        </div>
      </aside>

      <div className="lg:pl-64">
        {/* On narrow screens the bar holds what the closed menu holds on wide ones */}
        <header className="flex h-14 items-center justify-between border-b border-line bg-surface px-3 lg:hidden">
          <button
            type="button"
            className="rounded-control p-2 text-ink-secondary hover:bg-canvas hover:text-ink"
            aria-label={t('nav.openMenu')}
            aria-expanded={menuOpen}
            aria-controls="app-menu"
            onClick={() => setMenuOpen(true)}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="flex items-center gap-1">
            <Link
              to="/notifications"
              className="rounded-control p-2 text-ink-secondary hover:bg-canvas hover:text-ink"
              aria-label={t('nav.notifications')}
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
            </Link>
            <Link
              to="/profile"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-soft text-label text-primary"
              aria-label={name}
            >
              {name.charAt(0).toUpperCase() || '?'}
            </Link>
          </div>
        </header>

        {/* Stays in view while the server is gone; nothing pretends to be current (08 section 9) */}
        {connection.reachable === false && (
          <div className="sticky top-0 z-20 bg-canvas px-4 pb-1 pt-4 lg:px-6">
            <Banner
              sticky
              tone={connection.maintenance ? 'primary' : 'warning'}
              title={connection.maintenance ? t('connection.maintenance') : t('connection.unreachable')}
              action={<Button size="sm" onClick={askAgain}>{t('connection.tryAgain')}</Button>}
            >
              {`${staleLine} ${connection.maintenance ? t('connection.maintenanceBody') : t('connection.askedAgain')}`}
            </Banner>
          </div>
        )}

        <main id="content" tabIndex={-1} className="p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

/** The shape of a page while the dashboard finds out who is signed in. Never a spinner on a whole page. */
export function PageSkeleton() {
  return (
    <Loading>
      <div className="flex flex-col gap-4">
        <Skeleton kind="title" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Skeleton kind="card" />
          <Skeleton kind="card" />
          <Skeleton kind="card" />
          <Skeleton kind="card" />
        </div>
        <Skeleton kind="text" />
        <Skeleton kind="text" width="70%" />
      </div>
    </Loading>
  );
}
