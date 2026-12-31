import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { settingsService } from '../services/api';
import settings from '../messages/settings';
import { Button, InlineNotice, Loading, Skeleton, Tabs } from '../ui';
import TagForm from './TagForm';
import General from './settings/General';
import Mail from './settings/Mail';
import Part from './settings/Part';
import { say } from './settings/shared';

const TABS = ['general', 'devices', 'previews', 'oversight', 'broadcast', 'backup', 'keeping', 'tagForm', 'mail'].map((key) => ({ key, label: say(`tabs.${key}`) }));

/** The settings of each part made from the registry (App\Support\Settings), in the order shown; the tag form is its own page within this one */
const PARTS = {
  devices: ['upload.slots', 'upload.chunk_mb', 'upload.per_editor_mb_s', 'upload.parallel_per_editor', 'ingest.extensions', 'ingest.sidecars', 'oversight.stale_after_seconds', 'devices.auto_approve', 'clear_card.enabled'],
  previews: ['proxy.enabled', 'proxy.height', 'proxy.preset'],
  oversight: ['cards.return_target_minutes', 'escalation.sla_minutes', 'oversight.renotify_minutes', 'oversight.close_warning_time'],
  broadcast: ['broadcast.visible_fields', 'closeout.block_close'],
  backup: ['backup.round_times', 'backup.every_hours', 'backup.verify_every_days'],
  keeping: ['cleanup.enabled', 'cleanup.trash_after_days', 'cleanup.purge_after_days', 'cleanup.unkept', 'retention.archive_after_days'],
};

/**
 * Settings (08, section 8.1; 03, the settings routes): the server's own, for an administrator, in
 * parts chosen by a tab: General and Mail in their own words, and since 31 December 2026 every
 * other setting the server keeps, each part made from what the registry says its settings are
 * (until then a third of the settings could be set from a page and the rest nowhere). The page it
 * replaces had a part, Security, that promised session management and a second factor "in a future
 * update"; nothing was behind it, and the part is gone.
 */
export default function Settings() {
  const [general, setGeneral] = useState(null);
  const [smtp, setSmtp] = useState(null);
  const [all, setAll] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('general');

  const read = useCallback(async ({ quiet = false } = {}) => {
    try {
      const [generalAnswer, smtpAnswer, every] = await Promise.all([settingsService.getGeneral(), settingsService.getSmtp(), settingsService.getAll()]);

      setGeneral(generalAnswer);
      setSmtp(smtpAnswer);
      setAll(every);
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

  // A part's settings as the registry answered them; held steady between reads, so that typing is not undone by a redraw
  const byKey = useMemo(() => new Map((all ?? []).map((row) => [row.key, row])), [all]);
  const rowsOf = (part) => PARTS[part].map((key) => byKey.get(key)).filter(Boolean);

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
          <Tabs id="settings" tabs={TABS} value={tab} aria-label={say('tabs.label')} onChange={setTab} className="flex-wrap" />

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

          {PARTS[tab] && <Part key={tab} part={tab} rows={rowsOf(tab)} onSaved={() => void read({ quiet: true })} />}
          {tab === 'tagForm' && <TagForm embedded />}
        </>
      )}
    </div>
  );
}
