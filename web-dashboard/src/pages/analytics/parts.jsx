import React, { useCallback } from 'react';
import { AlertTriangle, CalendarDays, Target, User, Users } from 'lucide-react';
import { dashboardService } from '../../services/api';
import { DataTable, EmptyState, InlineNotice, Loading, Progress, Skeleton, StatusPill, absoluteTime, calendarDay } from '../../ui';
import { Numbers, numbers } from '../Numbers';
import { useAnswer } from '../useAnswer';
import { say } from './shared';

const Heading = ({ icon: Icon, children, lead }) => (
  <div className="flex flex-col gap-1">
    <h2 className="flex items-center gap-2 text-title text-ink"><Icon className="h-5 w-5 text-primary" aria-hidden="true" />{children}</h2>
    <p className="max-w-3xl text-body text-ink-secondary">{lead}</p>
  </div>
);

const Unread = ({ failed, loading }) => (
  <>
    {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
    {loading && <Loading><Skeleton kind="card" /></Loading>}
  </>
);

const STANDING_TONE = { quiet: 'neutral', stalled: 'danger', understaffed: 'warning', optimal: 'success', overstaffed: 'neutral' };

const cell = (row, key, className = 'text-ink') => <span className={`tabular ${className}`}>{row[key] ?? 0}</span>;

/** One list of bars by day, the largest day full */
const Bars = ({ days, field, label }) => {
  const most = Math.max(1, ...days.map((one) => Number(one[field]) || 0));

  return (
    <section aria-label={label} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h3 className="text-label font-semibold text-ink">{label}</h3>
      {days.length === 0 ? <p className="text-body text-ink-secondary">{say('untold')}</p> : (
        <ul className="flex flex-col gap-1">
          {days.map((one) => (
            <li key={one.date} className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-3">
              <span className="text-caption tabular text-ink-secondary">{calendarDay(one.date)}</span>
              <span className="h-2 overflow-hidden rounded-pill bg-canvas" role="presentation"><span className="block h-full rounded-pill bg-primary" style={{ width: `${Math.round(((Number(one[field]) || 0) / most) * 100)}%` }} /></span>
              <span className="text-right tabular text-caption text-ink">{one[field]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/** The last seven days: clips brought in and second copies made, day by day */
export function ByDay({ meetingId }) {
  const load = useCallback(() => dashboardService.getComparative(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const days = answer?.by_day ?? [];
  const editors = answer?.editors ?? [];
  const sum = (key) => editors.reduce((total, one) => total + (Number(one[key]) || 0), 0);

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={CalendarDays} lead={say('day.lead')}>{say('day.heading')}</Heading>
      <Unread failed={failed} loading={loading} />

      {answer && (
        <>
          <Numbers label={say('day.counts.label')} items={numbers([
            [say('day.counts.today'), sum('files_today')],
            [say('day.counts.yesterday'), sum('files_yesterday')],
            [say('day.counts.week'), sum('files_this_week')],
            [say('day.counts.disks'), days.length ? days[days.length - 1].backups : 0],
          ])} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Bars days={days} field="files" label={say('day.clips.heading')} />
            <Bars days={days} field="backups" label={say('day.copies.heading')} />
          </div>
        </>
      )}
    </section>
  );
}

/** Each group's clips and its share on disks */
export function Groups({ meetingId }) {
  const load = useCallback(() => dashboardService.getComparative(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);

  const columns = [
    { key: 'group', header: say('groups.columns.group'), render: (row) => <span className="flex flex-col"><span className="font-medium text-ink">{row.name}</span><span className="text-caption text-ink-secondary">{row.group_code}</span></span> },
    { key: 'members', header: say('groups.columns.members'), align: 'end', render: (row) => cell(row, 'member_count') },
    { key: 'today', header: say('groups.columns.today'), align: 'end', render: (row) => cell(row, 'files_today') },
    { key: 'yesterday', header: say('groups.columns.yesterday'), align: 'end', render: (row) => cell(row, 'files_yesterday') },
    { key: 'week', header: say('groups.columns.week'), align: 'end', render: (row) => cell(row, 'files_this_week') },
    { key: 'disks', header: say('groups.columns.disks'), render: (row) => <Progress value={row.backup_percentage ?? 0} max={100} show="percent" className="w-40" tone="success" /> },
  ];

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={Users} lead={say('groups.lead')}>{say('groups.heading')}</Heading>
      <Unread failed={failed} loading={loading} />
      {answer && <DataTable columns={columns} rows={answer.groups ?? []} rowKey={(row) => String(row.id)} caption={say('groups.heading')} pageSize={50} empty={<EmptyState title={say('groups.none')} />} />}
    </section>
  );
}

/** Each editor's clips, by name */
export function Editors({ meetingId }) {
  const load = useCallback(() => dashboardService.getComparative(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);

  const columns = [
    { key: 'who', header: say('editors.columns.who'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'today', header: say('editors.columns.today'), align: 'end', render: (row) => cell(row, 'files_today') },
    { key: 'yesterday', header: say('editors.columns.yesterday'), align: 'end', render: (row) => cell(row, 'files_yesterday') },
    { key: 'week', header: say('editors.columns.week'), align: 'end', render: (row) => cell(row, 'files_this_week') },
  ];

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={User} lead={say('editors.lead')}>{say('editors.heading')}</Heading>
      <Unread failed={failed} loading={loading} />
      {answer && <DataTable columns={columns} rows={answer.editors ?? []} rowKey={(row) => String(row.id)} caption={say('editors.heading')} pageSize={100} empty={<EmptyState title={say('editors.none')} />} />}
    </section>
  );
}

/** What went wrong over the last days, in three lists */
export function Incidents({ meetingId }) {
  const load = useCallback(() => dashboardService.getIncidents(meetingId, 7), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const summary = answer?.summary ?? {};
  const none = <EmptyState title={say('incidents.none')} />;

  const when = (row) => <span className="whitespace-nowrap tabular text-ink-secondary">{absoluteTime(row.created_at)}</span>;
  const deletions = [
    { key: 'who', header: say('incidents.deletions.columns.who'), render: (row) => <span className="font-medium text-ink">{row.user ?? say('untold')}</span> },
    { key: 'file', header: say('incidents.deletions.columns.file'), render: (row) => <span className="font-mono text-ink">{row.file ?? say('untold')}</span> },
    { key: 'when', header: say('incidents.deletions.columns.when'), render: when },
  ];
  const early = [
    { key: 'who', header: say('incidents.early.columns.who'), render: (row) => <span className="font-medium text-ink">{row.user ?? say('untold')}</span> },
    { key: 'card', header: say('incidents.early.columns.card'), render: (row) => <span className="font-mono text-ink">{row.card ?? say('untold')}</span> },
    { key: 'pending', header: say('incidents.early.columns.pending'), align: 'end', render: (row) => cell(row, 'files_pending') },
    { key: 'when', header: say('incidents.early.columns.when'), render: when },
  ];
  const naming = [
    { key: 'code', header: say('incidents.naming.columns.code'), render: (row) => <span className="font-mono text-ink">{row.issue_id}</span> },
    { key: 'who', header: say('incidents.naming.columns.who'), render: (row) => <span className="font-medium text-ink">{row.user ?? say('untold')}</span> },
    { key: 'file', header: say('incidents.naming.columns.file'), render: (row) => <span className="font-mono text-ink">{row.file ?? say('untold')}</span> },
    { key: 'standing', header: say('incidents.naming.columns.standing'), render: (row) => <StatusPill tone={row.status === 'resolved' || row.status === 'closed' ? 'success' : row.status === 'escalated' ? 'danger' : 'warning'} icon={null}>{say(`incidents.standing.${row.status}`)}</StatusPill> },
    { key: 'when', header: say('incidents.naming.columns.when'), render: when },
  ];
  const List = ({ id, heading, lead, columns, rows, rowKey }) => (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 id={id} className="text-label font-semibold text-ink">{heading}</h3>
        <p className="text-caption text-ink-secondary">{lead}</p>
      </div>
      <DataTable columns={columns} rows={rows} rowKey={rowKey} caption={heading} pageSize={50} empty={none} />
    </div>
  );

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={AlertTriangle} lead={say('incidents.lead')}>{say('incidents.heading')}</Heading>
      <Unread failed={failed} loading={loading} />

      {answer && (
        <>
          <Numbers label={say('incidents.counts.label')} items={numbers([
            [say('incidents.counts.deletions'), summary.deletions, 0, 'danger'],
            [say('incidents.counts.early'), summary.early_removals, 0, 'warning'],
            [say('incidents.counts.naming'), summary.filename_issues],
            [say('incidents.counts.all'), summary.total],
          ])} />
          <List id="incidents-deletions" heading={say('incidents.deletions.heading')} lead={say('incidents.deletions.lead')} columns={deletions} rows={answer.deletions ?? []} rowKey={(row) => `d${row.id}`} />
          <List id="incidents-early" heading={say('incidents.early.heading')} lead={say('incidents.early.lead')} columns={early} rows={answer.early_removals ?? []} rowKey={(row) => `e${row.id}`} />
          <List id="incidents-naming" heading={say('incidents.naming.heading')} lead={say('incidents.naming.lead')} columns={naming} rows={answer.filename_issues ?? []} rowKey={(row) => `n${row.id}`} />
        </>
      )}
    </section>
  );
}

/** The work waiting, the pace and who is at their computer */
export function Planning({ meetingId }) {
  const load = useCallback(() => dashboardService.getPredictive(meetingId), [meetingId]);
  const { answer, loading, failed } = useAnswer(load);
  const waiting = answer?.pending_work ?? {};
  const rate = answer?.processing_rate ?? {};
  const eta = answer?.eta ?? {};
  const res = answer?.resources ?? {};
  const standing = res.status ?? 'quiet';

  const columns = [
    { key: 'who', header: say('planning.workload.columns.who'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
    { key: 'presence', header: say('planning.workload.columns.presence'), render: (row) => <StatusPill tone={row.is_online ? 'success' : 'neutral'} icon={null}>{say(row.is_online ? 'planning.presence.online' : 'planning.presence.offline')}</StatusPill> },
    { key: 'pending', header: say('planning.workload.columns.pending'), align: 'end', render: (row) => <span className={`tabular ${row.pending_files > 50 ? 'text-danger' : 'text-ink'}`}>{row.pending_files ?? 0}</span> },
    { key: 'standing', header: say('planning.workload.columns.standing'), render: (row) => <StatusPill tone={row.status === 'overloaded' ? 'danger' : row.status === 'busy' ? 'primary' : row.status === 'available' ? 'success' : 'neutral'} icon={null}>{say(`planning.editorStanding.${row.status}`)}</StatusPill> },
  ];

  return (
    <section className="flex flex-col gap-6">
      <Heading icon={Target} lead={say('planning.lead')}>{say('planning.heading')}</Heading>
      <Unread failed={failed} loading={loading} />

      {answer && (
        <>
          <Numbers label={say('planning.counts.label')} items={numbers([
            [say('planning.counts.copies'), waiting.copies, 0, 'warning'],
            [say('planning.counts.disks'), waiting.backups, 0, 'warning'],
            [say('planning.counts.readBack'), waiting.verification],
            [say('planning.counts.pace'), rate.files_per_hour, 1],
          ])} />

          <section aria-label={say('planning.heading')} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={STANDING_TONE[standing] ?? 'neutral'} icon={null}>{say(`planning.standing.${standing}`)}</StatusPill>
              <p className="text-body text-ink">{say(`planning.standingText.${standing}`)}</p>
            </div>
            <p className="text-body text-ink-secondary">{say('planning.pace', { n: rate.files_last_4h ?? 0 })}</p>
            <div className="flex flex-col gap-1 text-body text-ink-secondary">
              <h3 className="text-label font-semibold text-ink">{say('planning.eta.heading')}</h3>
              {rate.files_per_hour > 0 ? (
                <>
                  <p>{eta.copies_formatted ? say('planning.eta.copies', { when: eta.copies_formatted }) : say('planning.eta.copiesNone')}</p>
                  <p>{eta.backups_formatted ? say('planning.eta.disks', { when: eta.backups_formatted }) : say('planning.eta.disksNone')}</p>
                </>
              ) : <p>{say('planning.eta.noPace')}</p>}
            </div>
            <div className="flex flex-col gap-1 text-body text-ink-secondary">
              <h3 className="text-label font-semibold text-ink">{say('planning.people.heading')}</h3>
              <p>{say('planning.people.atWork', { n: res.online_editors ?? 0 })}</p>
              {res.recommended_editors != null && <p>{say('planning.people.recommended', { n: res.recommended_editors })}</p>}
              {res.workload_per_editor != null && <p>{say('planning.people.workload', { n: res.workload_per_editor })}</p>}
            </div>
          </section>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="text-label font-semibold text-ink">{say('planning.workload.heading')}</h3>
              <p className="text-caption text-ink-secondary">{say('planning.workload.lead')}</p>
            </div>
            <DataTable columns={columns} rows={answer.editor_workload ?? []} rowKey={(row) => String(row.id)} caption={say('planning.workload.heading')} pageSize={100} empty={<EmptyState title={say('planning.workload.none')} />} />
          </div>
        </>
      )}
    </section>
  );
}
