import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, HardDrive, TrendingUp } from 'lucide-react';
import { backupService, dashboardService } from '../../services/api';
import { absoluteTime, Count, DataTable, EmptyState, InlineNotice, Loading, Progress, Skeleton, StatusPill } from '../../ui';
import { say } from './shared';

/**
 * One read of the server, kept while the part is shown: the answer, whether it is under way,
 * whether it failed, and the way to read again.
 */
export function useAnswer(load) {
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const read = useCallback(async ({ quiet = false } = {}) => {
    try {
      const found = await load();

      if (alive.current) {
        setAnswer(found);
        setFailed(false);
      }
    } catch {
      if (alive.current && !quiet) setFailed(true);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    setAnswer(null);
    void read();

    return () => { alive.current = false; };
  }, [read]);

  return { answer, loading, failed, read };
}

/** A number that is not zero is said in a colour, as the other pages say theirs */
const TONE = { warning: '[&>span:first-of-type]:text-warning', danger: '[&>span:first-of-type]:text-danger' };

/** Each number as [label, value, decimals an average keeps, the colour of one that is not zero] */
const numbers = (items) => items.map(([label, value, decimals, tone]) => ({ label, value, decimals, tone }));

const Numbers = ({ label, items }) => (
  <section aria-label={label} className="rounded-card border border-line bg-surface p-5 lg:p-6">
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
      {items.map((item) => (
        <Count key={item.label} label={item.label} value={item.value ?? 0} decimals={item.decimals ?? 0} className={item.tone && item.value > 0 ? TONE[item.tone] : undefined} />
      ))}
    </div>
  </section>
);

const Heading = ({ icon: Icon, children, lead }) => (
  <div className="flex flex-col gap-1">
    <h2 className="flex items-center gap-2 text-title text-ink"><Icon className="h-5 w-5 text-primary" aria-hidden="true" />{children}</h2>
    <p className="max-w-3xl text-body text-ink-secondary">{lead}</p>
  </div>
);

const SEVERITY_TONE = { critical: 'danger', warning: 'warning', info: 'neutral' };
const CARD_TONE = { cleared: 'success', clear_ready: 'primary', copying: 'primary', quarantined: 'danger', lost: 'danger', removed: 'danger' };

/** What a card's standing is called; one the words do not know is said as the server names it */
const cardWord = (status) => { const word = say(`cards.standing.${status}`); return word.includes('.') ? status : word; };

/** What an alert is about, in the page's words; a kind the words do not know is said as the server titles it */
const kindWord = (row) => { const word = say(`attention.kinds.${row.type}`); return word.includes('.') ? row.title : word; };

/** The queue: what needs a person now, read again every half minute while the part is shown */
export function Attention({ meetingId }) {
  const load = useCallback(() => dashboardService.getAlerts(meetingId), [meetingId]);
  const { answer, loading, failed, read } = useAnswer(load);

  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void read({ quiet: true }); }, 30000);

    return () => clearInterval(timer);
  }, [read]);

  const alerts = answer?.alerts ?? [];

  const columns = [
    { key: 'what', header: say('attention.columns.what'), render: (row) => (
      <span className="flex w-96 flex-col gap-0.5">
        <span className="font-medium text-ink">{kindWord(row)}</span>
        <span className="whitespace-normal text-ink-secondary">{row.message}</span>
      </span>
    ) },
    { key: 'severity', header: '', render: (row) => <StatusPill tone={SEVERITY_TONE[row.severity] ?? 'neutral'} icon={null}>{say(`attention.severity.${row.severity}`)}</StatusPill> },
    { key: 'who', header: say('attention.columns.who'), render: (row) => <span className="whitespace-nowrap text-ink">{row.user || say('untold')}</span> },
    { key: 'when', header: say('attention.columns.when'), render: (row) => <span className="whitespace-nowrap tabular text-ink-secondary">{absoluteTime(row.created_at)}</span> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Heading icon={Bell} lead={say('attention.lead')}>{say('attention.heading')}</Heading>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
      {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <Numbers label={say('attention.counts.label')} items={numbers([[say('attention.counts.total'), answer.summary?.total], [say('attention.counts.critical'), answer.summary?.critical, 0, 'danger'], [say('attention.counts.warning'), answer.summary?.warning, 0, 'warning'], [say('attention.counts.info'), answer.summary?.info]])} />
          <DataTable columns={columns} rows={alerts} rowKey={(row) => `${row.type}-${row.created_at}-${row.user ?? ''}`} caption={say('attention.heading')} pageSize={50} empty={<EmptyState icon={Bell} title={say('attention.empty.title')}>{say('attention.empty.text')}</EmptyState>} />
          {alerts.length > 0 && alerts.length < (answer.summary?.total ?? 0) && <p className="text-caption text-ink-secondary">{say('attention.more', { shown: alerts.length, n: answer.summary.total })}</p>}
        </>
      )}
    </div>
  );
}

/** The cards of the meeting, with how each stands */
export function Cards({ meetingId }) {
  const load = useCallback(() => dashboardService.getSdCardLifecycle(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const cards = answer?.cards ?? [];
  // The cards the server says to look at: taken out early too often to be trusted
  const worn = new Set((answer?.problematic_cards ?? []).map((one) => one.id));

  const columns = [
    { key: 'card', header: say('cards.columns.card'), render: (row) => <span className="font-mono font-medium text-ink">{row.sd_label}</span> },
    { key: 'camera', header: say('cards.columns.camera'), align: 'end', render: (row) => <span className="tabular text-ink">{row.camera_number}</span> },
    { key: 'standing', header: say('cards.columns.standing'), render: (row) => (
      <span className="flex flex-col items-start gap-0.5">
        <StatusPill tone={CARD_TONE[row.card_status] ?? 'neutral'} icon={null}>{cardWord(row.card_status)}</StatusPill>
        {worn.has(row.id) && <span className="text-caption text-warning">{say('cards.lookAt', { n: row.early_removals, total: row.total_sessions })}</span>}
      </span>
    ) },
    { key: 'seen', header: say('cards.columns.seen'), render: (row) => <span className="whitespace-nowrap tabular text-ink-secondary">{row.last_seen_at ? absoluteTime(row.last_seen_at) : say('untold')}</span> },
    { key: 'editor', header: say('cards.columns.editor'), render: (row) => <span className="whitespace-nowrap text-ink">{row.last_editor || say('untold')}</span> },
    { key: 'sessions', header: say('cards.columns.sessions'), align: 'end', render: (row) => <span className="tabular text-ink">{row.total_sessions ?? 0}</span> },
    { key: 'files', header: say('cards.columns.files'), align: 'end', render: (row) => <span className="tabular text-ink">{row.total_files_processed ?? 0}</span> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Heading icon={HardDrive} lead={say('cards.lead')}>{say('cards.heading')}</Heading>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
      {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <Numbers label={say('cards.counts.label')} items={numbers([[say('cards.counts.total'), answer.summary?.total_cards], [say('cards.counts.inUse'), answer.summary?.in_use], [say('cards.counts.problematic'), answer.summary?.problematic, 0, 'warning']])} />
          <DataTable columns={columns} rows={cards} rowKey={(row) => String(row.id)} caption={say('cards.heading')} pageSize={100} empty={<EmptyState icon={HardDrive} title={say('cards.none.title')}>{say('cards.none.text')}</EmptyState>} />
        </>
      )}
    </div>
  );
}

/** The share of the meeting's clips on disks; the disks themselves only when the server answers them */
export function Share({ meetingId }) {
  const load = useCallback(() => backupService.getCoverage(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const disks = Array.isArray(answer?.disks) ? answer.disks : null;

  const columns = [
    { key: 'name', header: say('backup.disks.columns.name'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'purpose', header: say('backup.disks.columns.purpose'), render: (row) => <span className="text-ink-secondary">{row.purpose ? say(`backup.purpose.${row.purpose}`) : say('untold')}</span> },
    { key: 'use', header: say('backup.disks.columns.use'), render: (row) => <Progress value={row.usage_percentage ?? 0} max={100} show="percent" className="w-40" /> },
    { key: 'copies', header: say('backup.disks.columns.copies'), align: 'end', render: (row) => <span className="tabular text-ink">{row.backups_count ?? 0}</span> },
    { key: 'verified', header: say('backup.disks.columns.verified'), align: 'end', render: (row) => <span className="tabular text-ink">{row.verified_backups ?? 0}</span> },
    { key: 'status', header: say('backup.disks.columns.status'), render: (row) => <StatusPill tone={row.status === 'active' ? 'success' : 'neutral'} icon={null}>{say(`backup.diskStatus.${row.status}`)}</StatusPill> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Heading icon={HardDrive} lead={say('backup.lead')}>{say('backup.heading')}</Heading>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
      {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <Numbers label={say('backup.counts.label')} items={numbers([[say('backup.counts.total'), answer.total_media], [say('backup.counts.verified'), answer.verified], [say('backup.counts.pending'), answer.pending, 0, 'warning'], [say('backup.counts.unverified'), answer.unverified]])} />
          <section aria-label={say('backup.coverageLabel')} className="rounded-card border border-line bg-surface p-5 lg:p-6">
            <Progress value={answer.verified ?? 0} max={answer.total_media ?? 0} tone="success" label={say('backup.coverage', { percent: `${answer.coverage_percentage ?? 0}%` })} />
          </section>
          {disks === null ? (
            <InlineNotice tone="primary">{say('backup.notYours')}</InlineNotice>
          ) : (
            <div className="flex flex-col gap-3">
              <h3 className="text-label font-semibold text-ink">{say('backup.disks.heading')}</h3>
              <p className="text-caption text-ink-secondary">{say('backup.disks.lead')}</p>
              <DataTable columns={columns} rows={disks} rowKey={(row) => String(row.id)} caption={say('backup.disks.heading')} pageSize={50} empty={<EmptyState title={say('backup.disks.none')} />} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The productivity of the day: clips by the hour, who brings them, and the copies that are slow */
export function Productivity({ meetingId }) {
  const load = useCallback(() => dashboardService.getTimeAnalytics(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const summary = answer?.summary ?? {};
  const editors = answer?.editor_efficiency ?? [];
  const hours = answer?.hourly_breakdown ?? [];
  const most = Math.max(1, ...hours.map((one) => Number(one.files) || 0));

  const editorColumns = [
    { key: 'who', header: say('productivity.editors.columns.who'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'files', header: say('productivity.editors.columns.files'), align: 'end', render: (row) => <span className="tabular text-ink">{row.files_last_8h ?? 0}</span> },
    { key: 'sessions', header: say('productivity.editors.columns.sessions'), align: 'end', render: (row) => <span className="tabular text-ink">{row.sessions_last_8h ?? 0}</span> },
    { key: 'perHour', header: say('productivity.editors.columns.perHour'), align: 'end', render: (row) => <span className="tabular text-ink">{row.files_per_hour ?? 0}</span> },
    { key: 'presence', header: say('productivity.editors.columns.presence'), render: (row) => <StatusPill tone={row.is_online ? 'success' : 'neutral'} icon={null}>{say(row.is_online ? 'productivity.presence.online' : 'productivity.presence.offline')}</StatusPill> },
  ];

  const slowColumns = [
    { key: 'who', header: say('productivity.bottlenecks.columns.who'), render: (row) => <span className="font-medium text-ink">{row.editor}</span> },
    { key: 'camera', header: say('productivity.bottlenecks.columns.camera'), align: 'end', render: (row) => <span className="tabular text-ink">{row.camera}</span> },
    { key: 'progress', header: say('productivity.bottlenecks.columns.progress'), render: (row) => <span className="tabular text-ink-secondary">{row.files_copied} / {row.files_detected}</span> },
    { key: 'minutes', header: say('productivity.bottlenecks.columns.minutes'), align: 'end', render: (row) => <span className="tabular text-ink-secondary">{say('productivity.minutes', { n: row.duration_minutes })}</span> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Heading icon={TrendingUp} lead={say('productivity.lead')}>{say('productivity.heading')}</Heading>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
      {loading && answer === null && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <Numbers label={say('productivity.counts.label')} items={numbers([[say('productivity.counts.perHour'), summary.files_per_hour_24h, 1], [say('productivity.counts.total'), summary.total_files_24h], [say('productivity.counts.session'), summary.avg_session_minutes, 1], [say('productivity.counts.files'), summary.avg_files_per_session, 1]])} />

          <section aria-labelledby="ops-hours" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
            <div className="flex flex-col gap-1">
              <h3 id="ops-hours" className="text-label font-semibold text-ink">{say('productivity.hours.heading')}</h3>
              <p className="text-caption text-ink-secondary">{say('productivity.hours.lead')}</p>
            </div>
            <ul className="flex flex-col gap-1">
              {hours.map((one) => (
                <li key={one.hour} className="grid grid-cols-[3.5rem_1fr_2.5rem] items-center gap-3">
                  <span className="font-mono text-caption tabular text-ink-secondary">{one.hour}</span>
                  <span className="h-2 overflow-hidden rounded-pill bg-canvas" role="presentation"><span className="block h-full rounded-pill bg-primary" style={{ width: `${Math.round((Number(one.files) || 0) / most * 100)}%` }} /></span>
                  <span className="text-right tabular text-caption text-ink">{one.files}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="ops-editors" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 id="ops-editors" className="text-label font-semibold text-ink">{say('productivity.editors.heading')}</h3>
              <p className="text-caption text-ink-secondary">{say('productivity.editors.lead')}</p>
            </div>
            <DataTable columns={editorColumns} rows={editors} rowKey={(row) => String(row.id)} caption={say('productivity.editors.heading')} pageSize={50} />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section aria-labelledby="ops-peaks" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
              <div className="flex flex-col gap-1">
                <h3 id="ops-peaks" className="text-label font-semibold text-ink">{say('productivity.peaks.heading')}</h3>
                <p className="text-caption text-ink-secondary">{say('productivity.peaks.lead')}</p>
              </div>
              <ul className="flex flex-wrap gap-2">
                {(answer.peak_hours ?? []).map((one) => (
                  <li key={one.hour} className="inline-flex items-baseline gap-2 rounded-control bg-canvas px-3 py-1.5"><span className="font-mono text-caption text-ink">{one.hour}</span><span className="text-caption tabular text-ink-secondary">{one.avg_files}</span></li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="ops-slow" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
              <div className="flex flex-col gap-1">
                <h3 id="ops-slow" className="text-label font-semibold text-ink">{say('productivity.bottlenecks.heading')}</h3>
                <p className="text-caption text-ink-secondary">{say('productivity.bottlenecks.lead')}</p>
              </div>
              {(answer.bottlenecks ?? []).length === 0 ? (
                <p className="text-body text-ink-secondary">{say('productivity.bottlenecks.none')}</p>
              ) : (
                <DataTable columns={slowColumns} rows={answer.bottlenecks ?? []} rowKey={(row) => row.session_id} caption={say('productivity.bottlenecks.heading')} pageSize={10} />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
