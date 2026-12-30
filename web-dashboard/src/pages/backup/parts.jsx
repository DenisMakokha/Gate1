import React, { useId, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { words } from '../../messages';
import backupWords from '../../messages/backup';
import { closesAt, sizeOf, toDoOf, usableDisks } from '../../services/backup';
import { Button, Count, DataTable, Dialog, Field, InlineNotice, Loading, Progress, Select, StatusPill, TextArea, TextInput, absoluteTime, calendarDay, cx, formatBytes, formatCount, relativeTime } from '../../ui';

const say = words(backupWords);

const number = 'tabular whitespace-nowrap';
const lineTone = { backing_up: 'primary', pending: 'warning', partial: 'warning', done: 'success', skipped: 'neutral', missed: 'danger' };
export const diskTone = { in_service: 'success', unmarked: 'primary', needs_check: 'warning', lost: 'danger', retired: 'neutral' };
const problemTone = { danger: 'danger', warning: 'warning', info: 'primary' };
/** A bar in a table: thin, and its label said to assistive technology only (the column says it) */
const barInTable = '[&>div:first-of-type]:sr-only [&>div:last-of-type]:h-1.5';

/** The size of what is to go on a disk, or nothing when there is nothing */
const newSize = (clips, bytes) => (clips > 0 ? say(clips === 1 ? 'newClipsOne' : 'newClips', { n: formatCount(clips), size: formatBytes(bytes) }) : say('noNew'));

/** The one thing after another that the team has to see to, worst first */
export function Headline({ report }) {
  const id = useId();
  const { team } = report;
  const toDo = toDoOf(report.problems);
  const hours = report.settings?.every_hours ?? null;
  // Three or more editors overdue, or without a disk, are said in one line with their names, so that a large team stays one screen
  const alike = (kind) => toDo.filter((one) => one.kind === kind);
  const asOne = (kind) => alike(kind).length >= 3 && (kind !== 'overdue' || hours != null);
  const place = (line) => toDo.findIndex((one) => one.kind === line.kind);
  const lines = toDo
    .filter((one) => !asOne(one.kind))
    .concat(['overdue', 'no_disk'].filter(asOne).map((kind) => ({ kind, severity: alike(kind)[0].severity, text: say(`toDoMany.${kind}`, { editors: formatCount(alike(kind).length), hours: hours ?? '', names: namesInWords(alike(kind).map((one) => one.name).filter(Boolean)) }) })))
    .sort((a, b) => place(a) - place(b));

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id={`${id}-title`} className="text-label text-ink-secondary">{say('whereTitle')}</h2>
        <span className="text-caption text-ink-secondary">{say('complete', { done: formatCount(team.complete), editors: formatCount(team.editors) })}</span>
      </div>

      <Progress value={team.on_disk} max={team.clips} show="percent" tone={team.not_yet === 0 ? 'success' : 'primary'} label={say('teamProgress', { on: formatCount(team.on_disk), total: formatCount(team.clips) })} className="[&>div:last-of-type]:h-3" />

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
        <Count label={say('headline.editors')} value={team.editors} />
        <Count label={say('headline.complete')} value={team.complete} />
        <Count label={say('headline.notYet')} value={team.not_yet} className={team.not_yet > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
        <Count label={say('headline.overdue')} value={team.overdue} className={team.overdue > 0 ? '[&>span:first-of-type]:text-danger' : undefined} />
        <Count label={say('headline.disks')} value={team.disks_in_use} />
        <Count label={say('headline.copiedToday')} value={team.copied_today} className={team.failed_today > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
      </div>

      <p className="text-caption text-ink-secondary">
        {team.not_yet_bytes > 0 && say('headline.notYet')}
        {team.not_yet_bytes > 0 && `: ${formatBytes(team.not_yet_bytes)}. `}
        {team.hours_left != null && team.not_yet > 0 ? say('hoursLeft', { hours: team.hours_left < 10 ? team.hours_left.toFixed(1) : Math.round(team.hours_left) }) : ''}
        {team.hours_left != null && team.not_yet > 0 ? ' ' : ''}
        {team.last_backup_at ? say('lastBackup', { when: relativeTime(team.last_backup_at) }) : say('noBackupYet')}
        {team.failed_today > 0 && ` ${say('runFailed', { n: formatCount(team.failed_today) })}`}
      </p>

      <div className="flex flex-col gap-2 rounded-control bg-canvas p-4">
        <p className="text-label text-ink-secondary">{say('toDo')}</p>
        {lines.length === 0
          ? <p className="text-body text-ink">{say('noToDo')}</p>
          : (
            <ul className="flex flex-col gap-1.5">
              {lines.map((problem, at) => (
                <li key={`${problem.kind}-${problem.user_id ?? problem.disk_id ?? problem.run_id ?? at}`} className="flex items-start gap-2">
                  <StatusPill tone={problemTone[problem.severity] ?? 'neutral'} icon={null} className="mt-0.5 shrink-0">{toneLabelOf(problem.severity)}</StatusPill>
                  <span className="text-body text-ink">{problem.text}</span>
                </li>
              ))}
            </ul>
          )}
        {team.not_yet === 0 && lines.length === 0 && <p className="text-caption text-ink-secondary">{say('nothingLeft')}</p>}
      </div>
    </section>
  );
}

/** "Peter Kamau, Sam Otieno and Amina Hassan" */
export function namesInWords(names) {
  if (names.length <= 1) return names[0] || '';

  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const toneLabelOf = (severity) => (severity in backupWords.toDoTones ? say(`toDoTones.${severity}`) : '—');

/** A run as one line: how many went, and how it ended */
export function RunWords({ run }) {
  if (!run) return null;
  const failed = run.failed > 0 ? ` · ${say('runFailed', { n: formatCount(run.failed) })}` : '';

  return (
    <span className="whitespace-nowrap text-caption text-ink-secondary">
      {run.open
        ? say('runOpen', { percent: run.percent ?? 0 })
        : say('runOf', { copied: formatCount(run.copied), planned: formatCount(run.planned) })}
      {failed}
    </span>
  );
}

/**
 * The rounds of the day as the team works through them (02, section 4.9): the one that is open
 * first and open, the others as they went or as they will come.
 */
export function RoundsSheet({ rounds, maySkip, busy, onSkip }) {
  const id = useId();
  const list = rounds?.rounds ?? [];
  const ordered = [...list].sort((a, b) => (a.state === 'open' ? -1 : b.state === 'open' ? 1 : 0));

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('roundsTitle')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('roundsLead')}</p>
      </div>

      {list.length === 0 && <InlineNotice tone="primary">{say('noRounds')}</InlineNotice>}

      <div className="flex flex-col gap-3">
        {ordered.map((round) => {
          const open = round.state === 'open';
          const title = `${say('roundsTitle')} ${round.hour}`;

          return (
            <div key={round.hour} className={cx('flex flex-col gap-3 rounded-card border bg-surface p-4', open ? 'border-primary' : 'border-line')} aria-label={title}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
                  <span className="text-title tabular text-ink">{round.hour}</span>
                  <StatusPill tone={open ? 'primary' : round.state === 'upcoming' ? 'neutral' : 'success'} icon={null}>
                    {round.state === 'upcoming' ? say('round.upcoming', { hour: round.hour }) : round.state === 'closed' ? `${say('round.closed')} · ${say('closedAt', { hour: closesAt(round.hour, rounds.times) })}` : say('round.open')}
                  </StatusPill>
                  {open && <span className="text-caption text-ink-secondary">{` · ${say('openUntil', { hour: closesAt(round.hour, rounds.times) })}`}</span>}
                </h3>
              </div>

              {round.lines.length === 0
                ? <p className="text-caption text-ink-muted">{round.state === 'upcoming' ? say('noLines') : say('noLines')}</p>
                : (
                  <ul className="flex flex-col divide-y divide-line">
                    {round.lines.map((line) => (
                      <li key={line.user_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                        <span className="flex min-w-40 flex-col">
                          <span className="font-semibold text-ink">{line.name}</span>
                          <span className="flex items-center gap-1 text-caption text-ink-secondary">
                            {line.disk
                              ? <><HardDrive className="h-3.5 w-3.5" aria-hidden="true" />{line.disk.label}</>
                              : <span className="text-warning">{say('noDiskToBring')}</span>}
                          </span>
                        </span>
                        <span className={cx(number, 'text-caption text-ink-secondary')}>{newSize(line.new_clips, line.new_bytes)}</span>
                        <StatusPill tone={lineTone[line.state] ?? 'neutral'} icon={null}>{say(`line.${line.state}`)}{line.state === 'skipped' && line.by ? ` · ${say('skippedBy', { name: line.by })}` : ''}{line.reason && line.state === 'skipped' ? ` · ${line.reason}` : ''}</StatusPill>
                        <span className="flex min-w-36 items-center justify-end gap-2">
                          <RunWords run={line.run} />
                          {open && line.state === 'pending' && maySkip && <Button size="sm" variant="quiet" disabled={busy} onClick={() => onSkip(line, round)}>{say('skip')}</Button>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** One row per editor: what is on a disk, what is not yet, which disk to bring, and the way to change it. */
export function EditorsTable({ rows, disks, mayDecide, busy, onChoose, onClips, onSkip }) {
  const id = useId();
  const usable = usableDisks(disks);
  const columns = [
    {
      key: 'name',
      header: say('name'),
      width: 'w-56',
      render: (row) => (
        <div className="flex min-w-40 flex-col gap-0.5">
          <span className="whitespace-nowrap font-semibold text-ink">{row.name}</span>
          {row.groups.length > 0 && <span className="whitespace-nowrap text-caption text-ink-secondary">{row.groups.join(', ')}</span>}
        </div>
      ),
    },
    { key: 'clips', header: say('clips'), align: 'end', width: 'w-20', compact: true, render: (row) => <span className={cx(number, 'text-ink')}>{formatCount(row.clips)}</span> },
    {
      key: 'on_disk',
      header: say('onDisk'),
      width: 'w-44',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <span className={cx(number, 'text-ink')}>{formatCount(row.on_disk)} <span className="text-ink-secondary">· {row.percent}%</span></span>
          <Progress value={row.on_disk} max={row.clips} show="none" tone={row.percent === 100 ? 'success' : 'primary'} label={say('onDisk')} className={barInTable} />
        </div>
      ),
    },
    {
      key: 'new',
      header: say('notOnDisk'),
      width: 'w-36',
      compact: true,
      render: (row) => (row.new_clips > 0
        ? <span className={cx(number, 'text-ink')}>{formatCount(row.new_clips)}{' '}<span className="text-ink-secondary">· {formatBytes(row.new_bytes)}</span></span>
        : <span className="text-caption text-ink-muted">—</span>),
    },
    {
      key: 'disk',
      header: say('diskToBring'),
      width: 'w-40',
      compact: true,
      render: (row) => (row.current_disk
        ? <span className="flex items-center gap-1 whitespace-nowrap text-ink"><HardDrive className="h-4 w-4 text-ink-secondary" aria-hidden="true" />{row.current_disk.label}</span>
        : <span className="text-caption text-warning">{say('noDiskToBring')}</span>),
    },
    { key: 'last', header: say('lastBackupAt'), width: 'w-32', compact: true, render: (row) => <span className="whitespace-nowrap text-caption text-ink-secondary">{row.last_backup_at ? relativeTime(row.last_backup_at) : say('never')}</span> },
    {
      key: 'standing',
      header: say('standing'),
      width: 'w-36',
      compact: true,
      render: (row) => (row.running
        ? <StatusPill tone="primary" icon={null}>{say('backingUpPill', { percent: row.running.percent ?? 0 })}</StatusPill>
        : row.overdue
          ? <StatusPill tone="danger" icon={null}>{say('overduePill')}</StatusPill>
          : row.new_clips > 0
            ? <StatusPill tone="warning" icon={null}>{say('waitingPill')}</StatusPill>
            : <StatusPill tone="success" icon={null}>{say('completeOne')}</StatusPill>),
    },
    {
      key: 'actions',
      header: say('actions'),
      width: 'w-48',
      render: (row) => (
        // The disk is chosen in a dialog, where each one's room can be seen: a row stays one line at every width
        <span className="flex flex-nowrap items-center justify-end gap-1 whitespace-nowrap">
          {row.new_clips > 0 && <Button size="sm" variant="quiet" onClick={() => onClips(row)} aria-label={say('seeClips')} disabled={busy}>{say('seeClips')}</Button>}
          {mayDecide && usable.length > 0 && <Button size="sm" variant="quiet" onClick={() => onChoose(row)} aria-label={say('assignLabel', { name: row.name })} disabled={busy}>{say('choose')}</Button>}
        </span>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('editorsTitle')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('editorsLead')}</p>
      </div>
      <DataTable columns={columns} rows={rows} rowKey={(row) => String(row.user_id)} caption={say('editorsTitle')} empty={say('noLines')} />
    </section>
  );
}

/** A disk as its row begins: its label, its standing and what it is for, where it is kept and by whom. The standing and the keeping are said under the label, where there is room: the table fits without scrolling sideways (08, section 5) */
export function DiskName({ disk }) {
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <span className="flex items-center gap-1.5 whitespace-nowrap font-semibold text-ink"><HardDrive className="h-4 w-4 text-ink-secondary" aria-hidden="true" />{disk.label}</span>
      <span className="flex items-center gap-1.5">
        <StatusPill tone={diskTone[disk.state] ?? 'neutral'} icon={null}>{say(`states.${disk.state}`)}</StatusPill>
        <span className="whitespace-nowrap text-caption text-ink-secondary">{say(`purposes.${disk.purpose}`)}</span>
      </span>
      <span className="break-words text-caption text-ink-secondary">{[disk.location, disk.custodian ? say('keptBy', { name: disk.custodian }) : null].filter(Boolean).join(' · ') || '—'}</span>
    </div>
  );
}

/** What the disk holds of the meeting that counts: clips, and their size */
export function DiskClips({ disk }) {
  return <span className={cx(number, 'flex flex-col items-end text-ink')}><span>{formatCount(disk.clips)}</span><span className="text-caption text-ink-secondary">{formatBytes(disk.bytes)}</span></span>;
}

/** The disk's room as the disk itself said it when last seen, else as the server counts what was put on it */
export function DiskRoom({ disk }) {
  const size = disk.capacity_bytes ?? null;
  const free = disk.free_bytes ?? null;

  return (
    <div className="flex flex-col gap-1">
      <span className={cx(number, 'text-ink')}>{size ? say('roomOf', { used: sizeOf(size - (free ?? size)), size: sizeOf(size) }) : say('roomUnknown')}</span>
      {size && <Progress value={size - (free ?? size)} max={size} show="none" tone={free != null && free < size * 0.1 ? 'warning' : 'neutral'} label={say('room')} of={say('roomOf', { used: sizeOf(size - (free ?? size)), size: sizeOf(size) })} className={barInTable} />}
      {free != null && <span className="text-caption text-ink-secondary">{say('free', { size: sizeOf(free) })}</span>}
    </div>
  );
}

/** When the disk was last written to, and when it was last read back */
export function DiskUsed({ disk }) {
  return (
    <span className="flex flex-col">
      <span className="whitespace-nowrap text-caption text-ink">{disk.last_used_at ? relativeTime(disk.last_used_at) : '—'}</span>
      <span className="whitespace-nowrap text-caption text-ink-secondary">
        {say('readBackShort')}
        {' '}
        {disk.last_verified_at ? calendarDay(disk.last_verified_at) : say('never')}
        {disk.verification_due && disk.state === 'in_service' && <span className="text-warning"> · {say('readBackDue')}</span>}
      </span>
    </span>
  );
}

/** The columns that say a disk as it stands, for every page that lists the team's disks: the label and its standing, what it holds, its room, when it was last used */
export const diskLookColumns = [
  { key: 'label', header: say('disk'), width: 'w-56', render: (disk) => <DiskName disk={disk} /> },
  { key: 'clips', header: say('diskClips'), align: 'end', width: 'w-28', compact: true, render: (disk) => <DiskClips disk={disk} /> },
  { key: 'room', header: say('room'), width: 'w-36', render: (disk) => <DiskRoom disk={disk} /> },
  { key: 'used', header: say('lastUsed'), width: 'w-36', render: (disk) => <DiskUsed disk={disk} /> },
];

/** One row per disk: its standing, whose clips are on it, its room, when it was last used and read back, where it is kept, and what may be done about it. */
export function DisksTable({ disks, mayDecide, busy, action, onEdit, onLost, onFound, onRetire }) {
  const id = useId();
  const columns = [
    diskLookColumns[0],
    {
      key: 'editors',
      header: say('diskEditors'),
      width: 'w-44',
      render: (disk) => (disk.editors.length === 0
        ? <span className="text-caption text-ink-muted">—</span>
        : (
          <ul className="flex flex-col gap-0.5">
            {disk.editors.slice(0, 3).map((on) => (
              <li key={on.user_id} className="text-caption text-ink">
                {on.name}
                {on.current && <span className="block text-primary">{say('current')}</span>}
              </li>
            ))}
            {disk.editors.length > 3 && <li className="text-caption text-ink-muted">{say('moreEditors', { n: disk.editors.length - 3 })}</li>}
          </ul>
        )),
    },
    ...diskLookColumns.slice(1),
    {
      key: 'actions',
      header: say('actions'),
      width: 'w-56',
      render: (disk) => (
        <span className="flex flex-nowrap items-center justify-end gap-1">
          {mayDecide && (
            <>
              {disk.state !== 'retired' && <Button size="sm" variant="quiet" disabled={busy} onClick={() => onEdit(disk)}>{say('edit')}</Button>}
              {['in_service', 'unmarked', 'needs_check'].includes(disk.state) && <Button size="sm" variant="quiet" disabled={busy} onClick={() => onLost(disk)}>{say('lost')}</Button>}
              {disk.state === 'lost' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => onFound(disk)}>{say('found')}</Button>}
              {disk.state !== 'retired' && <Button size="sm" variant="quiet" disabled={busy} onClick={() => onRetire(disk)}>{say('retire')}</Button>}
            </>
          )}
        </span>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 id={`${id}-title`} className="text-title text-ink">{say('disksTitle')}</h2>
          <p className="max-w-3xl text-caption text-ink-secondary">{say('disksLead')}</p>
        </div>
        {action}
      </div>
      <DataTable columns={columns} rows={disks} rowKey={(disk) => String(disk.id)} caption={say('disksTitle')} empty={say('noDisks')} />
    </section>
  );
}

/** Every run at a desk, the newest first */
export function RunsTable({ runs }) {
  const id = useId();
  const columns = [
    { key: 'editor', header: say('runEditor'), width: 'w-44', render: (run) => <span className="whitespace-nowrap font-semibold text-ink">{run.editor ?? '—'}</span> },
    { key: 'disk', header: say('runDisk'), width: 'w-32', render: (run) => <span className="whitespace-nowrap text-ink">{run.disk}</span> },
    { key: 'started', header: say('started'), width: 'w-40', render: (run) => <span className="whitespace-nowrap text-caption text-ink-secondary">{absoluteTime(run.started_at)}</span> },
    {
      key: 'ended',
      header: say('ended'),
      width: 'w-40',
      render: (run) => (run.ended_at
        ? <span className="whitespace-nowrap text-caption text-ink-secondary">{absoluteTime(run.ended_at)}<span className="block">{say('duration')} {durationOf(run)}</span></span>
        : <span className="text-caption text-ink-muted">—</span>),
    },
    { key: 'planned', header: say('runCopied'), align: 'end', width: 'w-24', compact: true, render: (run) => <span className={cx(number, 'text-ink')}>{formatCount(run.copied)}</span> },
    { key: 'failed', header: say('colFailed'), align: 'end', width: 'w-24', compact: true, render: (run) => <span className={cx(number, run.failed > 0 ? 'font-semibold text-danger' : 'text-ink')}>{formatCount(run.failed)}</span> },
    { key: 'skipped', header: say('runSkipped'), align: 'end', width: 'w-24', compact: true, render: (run) => <span className={cx(number, 'text-ink-secondary')}>{formatCount(run.skipped)}</span> },
    { key: 'bytes', header: say('runBytes'), align: 'end', width: 'w-28', compact: true, render: (run) => <span className={cx(number, 'text-ink')}>{formatBytes(run.bytes)}</span> },
    { key: 'end', header: say('runEnd'), width: 'w-36', render: (run) => <StatusPill tone={run.open ? 'primary' : run.end_reason === 'finished' ? 'success' : 'warning'} icon={null}>{say(`ends.${run.open ? 'open' : run.end_reason ?? 'stopped'}`)}{run.open ? ` · ${run.percent ?? 0}%` : ''}</StatusPill> },
  ];

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('runsTitle')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('runsLead')}</p>
      </div>
      <DataTable columns={columns} rows={runs} rowKey={(run) => String(run.id)} caption={say('runsTitle')} empty={say('noRuns')} />
    </section>
  );
}

/** How long a run took, in minutes, or seconds when it was that short */
export function durationOf(run) {
  if (!run.started_at || !run.ended_at) return '';
  const seconds = Math.max(0, Math.round((new Date(run.ended_at) - new Date(run.started_at)) / 1000));

  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

/** The team's own numbers (02, section 3): a backup lead or an administrator sets them. */
export function SettingsCard({ settings, mayDecide, busy, onSave }) {
  const id = useId();
  // Read once from the server's settings; a server that sends none leaves the boxes empty, and never a blank page
  const [times, setTimes] = useState((settings?.round_times ?? []).join(', '));
  const [hours, setHours] = useState(String(settings?.every_hours ?? ''));
  const [days, setDays] = useState(String(settings?.verify_every_days ?? ''));

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('settingsTitle')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('settingsLead')}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Field id={`${id}-times`} label={say('roundTimes')} help={mayDecide ? undefined : say('notYours')}>
          {(input) => <TextInput {...input} value={times} disabled={!mayDecide} placeholder={say('roundTimesPlaceholder')} onChange={(e) => setTimes(e.target.value)} />}
        </Field>
        <Field id={`${id}-hours`} label={say('everyHours')}>
          {(input) => <TextInput {...input} type="number" min="1" value={hours} disabled={!mayDecide} onChange={(e) => setHours(e.target.value)} />}
        </Field>
        <Field id={`${id}-days`} label={say('verifyDays')}>
          {(input) => <TextInput {...input} type="number" min="1" value={days} disabled={!mayDecide} onChange={(e) => setDays(e.target.value)} />}
        </Field>
      </div>

      {mayDecide && (
        <div>
          <Button variant="secondary" busy={busy} busyLabel={say('settingsSaving')} onClick={() => onSave({ round_times: times, every_hours: Number(hours), verify_every_days: Number(days) })}>{say('settingsSave')}</Button>
        </div>
      )}
    </section>
  );
}

/** A disk's label and what it is for: the form of registering one and of changing one. */
export function DiskForm({ initial, sending, refused, onSend, onCancel, sendLabel }) {
  const id = useId();
  const [facts, setFacts] = useState({ label: '', purpose: 'secondary', capacity_tb: '', location: '', custodian: '', note: '', ...initial });

  const set = (key) => (e) => setFacts((standing) => ({ ...standing, [key]: e.target.value }));

  return (
    <div className="flex flex-col gap-3">
      {refused && <p className="text-caption text-danger" role="alert">{refused}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${id}-label`} label={say('label')}>
          {(input) => <TextInput {...input} value={facts.label} placeholder={say('labelPlaceholder')} onChange={set('label')} />}
        </Field>
        <Field id={`${id}-purpose`} label={say('purpose')}>
          {(input) => <Select {...input} value={facts.purpose} onChange={set('purpose')} options={['primary', 'secondary', 'offsite'].map((value) => ({ value, label: say(`purposes.${value}`) }))} />}
        </Field>
        <Field id={`${id}-size`} label={say('capacity')}>
          {(input) => <TextInput {...input} type="number" min="0" step="0.1" value={facts.capacity_tb} placeholder={say('capacityPlaceholder')} onChange={set('capacity_tb')} />}
        </Field>
        <Field id={`${id}-custodian`} label={say('custodianLabel')}>
          {(input) => <TextInput {...input} value={facts.custodian} placeholder={say('custodianPlaceholder')} onChange={set('custodian')} />}
        </Field>
        <Field id={`${id}-location`} label={say('location')} className="sm:col-span-2">
          {(input) => <TextInput {...input} value={facts.location} placeholder={say('locationPlaceholder')} onChange={set('location')} />}
        </Field>
        <Field id={`${id}-note`} label={say('note')} className="sm:col-span-2">
          {(input) => <TextArea {...input} rows={2} value={facts.note} placeholder={say('notePlaceholder')} onChange={set('note')} />}
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="quiet" disabled={sending} onClick={onCancel}>{say('cancel')}</Button>
        <Button variant="primary" busy={sending} disabled={facts.label.trim() === ''} onClick={() => onSend({ ...facts, capacity_bytes: facts.capacity_tb === '' ? null : Math.round(Number(facts.capacity_tb) * 1024 ** 4) })}>{sendLabel}</Button>
      </div>
    </div>
  );
}

/** A dialog with the decision in its title, what happens in its body, and buttons that name the outcome. */
export function DecisionDialog({ open, title, lead, refused, actions, children }) {
  return (
    <Dialog open={open} title={title} actions={actions}>
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{lead}</p>
        {refused && <p className="text-caption text-danger" role="alert">{refused}</p>}
        {children}
      </div>
    </Dialog>
  );
}

/** What is asked when an editor is skipped for a round */
export function SkipDialog({ line, reason, sending, refused, onReason, onSend, onClose }) {
  const id = useId();

  return (
    <DecisionDialog
      open={Boolean(line)}
      title={line ? say('skipTitle', { name: line.name }) : ''}
      lead={say('skipLead')}
      refused={refused}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: onClose },
        { label: say('skipSend'), variant: 'primary', busy: sending, disabled: reason.trim() === '', onClick: onSend },
      ]}
    >
      <Field id={`${id}-reason`} label={say('skipReasonLabel')}>
        {(input) => <TextInput {...input} value={reason} placeholder={say('skipReasonPlaceholder')} onChange={(e) => onReason(e.target.value)} />}
      </Field>
    </DecisionDialog>
  );
}

/** The clips of one editor: those not yet on a disk, or those on one. */
export function ClipsDialog({ row, status, clips, loading, failed, onStatus, onClose }) {
  const notYet = status === 'not_yet';

  return (
    <Dialog open={Boolean(row)} title={row ? say('clipsTitle', { name: row.name }) : ''} width="max-w-2xl" onClose={onClose} actions={[{ label: say('codeDone'), variant: 'primary', onClick: onClose }]}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2" role="tablist" aria-label={say('seeClips')}>
          <Button size="sm" variant={notYet ? 'primary' : 'quiet'} onClick={() => onStatus('not_yet')}>{say('clipsNotYet', { n: formatCount(row?.new_clips ?? 0) })}</Button>
          <Button size="sm" variant={notYet ? 'quiet' : 'primary'} onClick={() => onStatus('on_disk')}>{say('clipsOnDisk', { n: formatCount(row?.on_disk ?? 0) })}</Button>
        </div>
        {loading && <Loading><span className="text-caption text-ink-secondary">{say('clipsLoading')}</span></Loading>}
        {failed && <InlineNotice tone="warning">{say('clipsFailed')}</InlineNotice>}
        {!loading && !failed && clips.length === 0 && <p className="text-caption text-ink-secondary">{say('clipsNone')}</p>}
        {!loading && !failed && clips.length > 0 && (
          <ul className="flex max-h-96 flex-col divide-y divide-line overflow-y-auto">
            {clips.map((clip) => (
              <li key={clip.media_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium text-ink">{clip.filename || clip.clip_tag}</span>
                  <span className="text-caption text-ink-secondary">{clip.clip_tag} · {formatBytes(clip.size_bytes)}{clip.unnamed ? ` · ${say('clipKept')}` : ''}</span>
                </span>
                <span className="text-caption text-ink-secondary">{clip.disks?.length > 0 ? say('clipOn', { disks: clip.disks.map((on) => on.label).join(', ') }) : say('clipCopied', { when: relativeTime(clip.renamed_at) })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
