import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { settingsService } from '../services/api';
import settings from '../messages/settings';
import { Button, InlineNotice, Loading, Skeleton, Tabs } from '../ui';
import General from './settings/General';
import Mail from './settings/Mail';
import { say } from './settings/shared';

const TABS = [
  { key: 'general', label: say('tabs.general') },
  { key: 'mail', label: say('tabs.mail') },
];

/**
 * Settings (08, section 8.1; 03, the settings routes): the server's own, for an administrator, in
 * two parts chosen by a tab. The page it replaces had a third part, Security, that promised
 * session management and a second factor "in a future update"; nothing was behind it, and the
 * part is gone.
 */
export default function Settings() {
  const [general, setGeneral] = useState(null);
  const [smtp, setSmtp] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('general');

  const read = useCallback(async ({ quiet = false } = {}) => {
    try {
      const [generalAnswer, smtpAnswer] = await Promise.all([settingsService.getGeneral(), settingsService.getSmtp()]);

      setGeneral(generalAnswer);
      setSmtp(smtpAnswer);
      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {failed && (
        <InlineNotice tone="danger" action={<Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => { void read({ quiet: true }); }}>{say('refresh')}</Button>}>{say('loadFailed')}</InlineNotice>
      )}

      {loading && <Loading><Skeleton kind="card" /></Loading>}

      {general && smtp && (
        <>
          <Tabs id="settings" tabs={TABS} value={tab} aria-label={say('tabs.label')} onChange={setTab} />

          {tab === 'general' && (
            <General
              open
              initial={general}
              onSaved={(body) => {
                // Read again: the address in use is the server's to say
                setGeneral({ ...general, ...body });
                void read({ quiet: true });
              }}
            />
          )}
          {tab === 'mail' && (
            <Mail
              open
              initial={smtp}
              onSaved={() => {
                void read({ quiet: true });
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
