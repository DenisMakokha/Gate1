import React from 'react';
import { SearchX, ShieldOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../ui';
import { t, rolesInWords } from '../messages';

/**
 * A page that says what happened and what to do, in the frame, so the person knows where they
 * are (08 section 8.3): not allowed, not found.
 */
export function StatusPage({ icon: Icon, title, children, action }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center rounded-card border border-line bg-surface px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-canvas">
        <Icon className="h-6 w-6 text-ink-muted" aria-hidden="true" />
      </div>
      <h1 className="text-title text-ink">{title}</h1>
      {children && <p className="mt-2 max-w-md text-body text-ink-secondary">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

function BackToHome() {
  const navigate = useNavigate();

  return <Button variant="primary" onClick={() => navigate('/')}>{t('status.backHome')}</Button>;
}

/** A person landed on a page their account does not include. It says whose page it is, and the way back. */
export function NotAllowed({ roles }) {
  return (
    <StatusPage icon={ShieldOff} title={t('status.notAllowed', { roles: rolesInWords(roles) })} action={<BackToHome />}>
      {t('status.notAllowedBody')}
    </StatusPage>
  );
}

/** The address is not one of the dashboard's. The way back is offered, not forced. */
export function NotFound() {
  return (
    <StatusPage icon={SearchX} title={t('status.notFound')} action={<BackToHome />}>
      {t('status.notFoundBody')}
    </StatusPage>
  );
}
