import React, { useCallback, useState } from 'react';
import { BarChart3, CalendarDays, Download } from 'lucide-react';
import { exportService, reportsService } from '../../services/api';
import { Button, DataTable, EmptyState, InlineNotice, Loading, Progress, Skeleton, useToast } from '../../ui';
import { saveBlob, stampOf } from '../../services/oversight';
import { Numbers, numbers } from '../Numbers';
import { useAnswer } from '../useAnswer';
import { DOWNLOADS, say } from './shared';

const Heading = ({ icon: Icon, children, lead }) => (
  <div className="flex flex-col gap-1">
    <h2 className="flex items-center gap-2 text-title text-ink"><Icon className="h-5 w-5 text-primary" aria-hidden="true" />{children}</h2>
    <p className="max-w-3xl text-body text-ink-secondary">{lead}</p>
  </div>
);

const Unread = ({ failed, loading, what }) => (
  <>
    {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
    {loading && <Loading><Skeleton kind="card" /></Loading>}
  </>
);

/** The day in numbers: what the day brought */
export function DayInNumbers({ meetingId, day }) {
  const load = useCallback(() => reportsService.dailySummary({ event_id: meetingId, date: day }), [meetingId, day]);
  const { answer, loading, failed } = useAnswer(load);
  const copies = answer?.copy_stats ?? {};
  const media = answer?.media_stats ?? {};
  const backups = answer?.backup_stats ?? {};
  const issues = answer?.issue_stats ?? {};
  const editors = answer?.editor_performance ?? [];

  const columns = [
    { key: 'who', header: say('dayReport.editors.columns.who'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'copies', header: say('dayReport.editors.columns.copies'), align: 'end', render: (row) => <span className="tabular text-ink">{row.sessions_completed ?? 0}</span> },
    { key: 'files', header: say('dayReport.editors.columns.files'), align: 'end', render: (row) => <span className="tabular text-ink">{row.files_copied ?? 0}</span> },
    { key: 'clips', header: say('dayReport.editors.columns.clips'), align: 'end', render: (row) => <span className="tabular text-ink">{row.media_synced ?? 0}</span> },
    { key: 'errors', header: say('dayReport.editors.columns.errors'), align: 'end', render: (row) => <span className={`tabular ${row.errors > 0 ? 'text-warning' : 'text-ink'}`}>{row.errors ?? 0}</span> },
  ];

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={CalendarDays} lead={say('dayReport.lead')}>{say('dayReport.heading')}</Heading>
      <Unread failed={failed} loading={loading} />

      {answer && (
        <>
          <Numbers label={say('dayReport.counts.label')} items={numbers([
            [say('dayReport.counts.copies'), copies.sessions],
            [say('dayReport.counts.finished'), copies.completed_sessions],
            [say('dayReport.counts.clips'), media.total],
            [say('dayReport.counts.withErrors'), (media.errors ?? 0) + (media.warnings ?? 0), 0, 'warning'],
          ])} />
          <p className="text-body text-ink-secondary">
            {say('dayReport.line.size', { size: media.total_size })}
            {' · '}
            {say('dayReport.line.second', { n: backups.total ?? 0, v: backups.verified ?? 0 })}
            {' · '}
            {say('dayReport.line.issues', { n: issues.reported ?? 0, c: issues.critical ?? 0, r: issues.resolved ?? 0 })}
          </p>
          <div className="flex flex-col gap-3">
            <h3 className="text-label font-semibold text-ink">{say('dayReport.editors.heading')}</h3>
            <p className="text-caption text-ink-secondary">{say('dayReport.editors.lead')}</p>
            <DataTable columns={columns} rows={editors} rowKey={(row) => row.name} caption={say('dayReport.editors.heading')} pageSize={50} empty={<EmptyState title={say('dayReport.editors.none')} />} />
          </div>
        </>
      )}
    </section>
  );
}

const countColumns = (whoKey, whoWord) => [
  { key: whoKey, header: whoWord, render: (row) => <span className="font-medium text-ink">{row[whoKey]}</span> },
  { key: 'clips', header: say('meetingReport.byGroup.columns.clips'), align: 'end', render: (row) => <span className="tabular text-ink">{row.media_count}</span> },
];

/** The meeting in numbers: the whole meeting so far */
export function MeetingInNumbers({ meetingId }) {
  const load = useCallback(() => reportsService.eventReport(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const summary = answer?.summary ?? {};
  const quality = answer?.quality ?? {};

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={BarChart3} lead={say('meetingReport.lead')}>{say('meetingReport.heading')}</Heading>
      <Unread failed={failed} loading={loading} />

      {answer && (
        <>
          <Numbers label={say('meetingReport.counts.label')} items={numbers([
            [say('meetingReport.counts.clips'), summary.total_media],
            [say('meetingReport.counts.onDisks'), summary.backed_up_media],
            [say('meetingReport.counts.copies'), summary.total_sessions],
            [say('meetingReport.counts.issues'), summary.total_issues, 0, 'warning'],
          ])} />
          <section aria-label={say('meetingReport.coverageLabel')} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
            <Progress value={summary.backed_up_media ?? 0} max={summary.total_media ?? 0} tone="success" label={say('meetingReport.coverage', { percent: `${summary.backup_coverage ?? 0}%` })} />
            <p className="text-caption text-ink-secondary">
              {say('meetingReport.quality', { v: quality.valid ?? 0, w: quality.warnings ?? 0, e: quality.errors ?? 0 })}
              {' · '}
              {say('meetingReport.onDisks', { n: summary.verified_backups ?? 0 })}
            </p>
          </section>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="flex flex-col gap-3">
              <h3 className="text-label font-semibold text-ink">{say('meetingReport.byGroup.heading')}</h3>
              <DataTable columns={countColumns('group_code', say('meetingReport.byGroup.columns.group'))} rows={answer.by_group ?? []} rowKey={(row) => row.group_code} caption={say('meetingReport.byGroup.heading')} pageSize={50} empty={<EmptyState title={say('meetingReport.byGroup.none')} />} />
            </div>
            <div className="flex flex-col gap-3">
              <h3 className="text-label font-semibold text-ink">{say('meetingReport.byEditor.heading')}</h3>
              <DataTable columns={countColumns('name', say('meetingReport.byEditor.columns.who'))} rows={answer.by_editor ?? []} rowKey={(row) => row.name} caption={say('meetingReport.byEditor.heading')} pageSize={50} empty={<EmptyState title={say('meetingReport.byEditor.none')} />} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/** The downloads the server says this person may take; each made when asked for and saved */
export function Downloads({ meetingId, ids, code }) {
  const toast = useToast();
  const [busy, setBusy] = useState(null);

  const take = async (id) => {
    const name = say(`downloads.items.${id}.name`);
    const get = {
      clips: exportService.exportMedia, issues: exportService.exportIssues, cases: exportService.exportHealingCases,
      record: exportService.exportAuditLogs, editors: exportService.editorPerformance, backups: exportService.backupReport,
    }[id];

    setBusy(id);

    try {
      const file = await get({ event_id: meetingId });

      saveBlob(file, `${DOWNLOADS[id].slug}-${code}-${stampOf()}.csv`);
      toast.show(say('downloads.taken', { name }));
    } catch {
      toast.show(say('downloads.takeFailed', { name }));
    } finally {
      setBusy(null);
    }
  };

  const rows = ids.map((id) => ({ id, name: say(`downloads.items.${id}.name`), holds: say(`downloads.items.${id}.holds`), format: say('downloads.format') }));
  const columns = [
    { key: 'name', header: say('downloads.columns.name'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'holds', header: say('downloads.columns.holds'), render: (row) => <span className="block w-full max-w-2xl whitespace-normal text-ink-secondary">{row.holds}</span> },
    { key: 'format', header: say('downloads.columns.format'), render: (row) => <span className="text-ink-secondary">{row.format}</span> },
    { key: 'take', header: '', render: (row) => <Button variant="secondary" icon={Download} busy={busy === row.id} onClick={() => { void take(row.id); }}>{say('downloads.take', { name: row.name })}</Button> },
  ];

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={Download} lead={say('downloads.lead')}>{say('downloads.heading')}</Heading>
      <DataTable columns={columns} rows={rows} rowKey={(row) => row.id} caption={say('downloads.heading')} pageSize={50} empty={<EmptyState title={say('downloads.none')} />} />
    </section>
  );
}
