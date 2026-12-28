import React, { useId } from 'react';
import { PhoneOff } from 'lucide-react';
import { words } from '../../messages';
import oversightWords from '../../messages/oversight';
import { failedOf, fillHours, groupUrgency, queuedOf, urgencyOf } from '../../services/oversight';
import { Button, Count, DataTable, EmptyState, Field, Progress, StatusPill, Timestamp, cx, formatCount, percent } from '../../ui';

const say = words(oversightWords);

const cellNumber = 'tabular';
const alertTone = {
  deleted_locally: 'danger',
  card_overdue: 'warning',
  sync_stuck: 'warning',
  sync_failed: 'warning',
  copy_failed: 'warning',
  low_disk: 'warning',
  offline_with_undecided: 'primary',
  no_encryption: 'primary',
  hard_disk: 'primary',
};

/** The hour a bucket starts, in the viewer's time: "14:00" */
const hourLabel = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** One line per hour of the day: the clips loaded, and of them the ones named. */
function Hourly({ hourly }) {
  const buckets = fillHours(hourly).slice(-12);
  const most = Math.max(1, ...buckets.map((bucket) => bucket.loaded));

  if (buckets.length === 0) return <p className="text-caption text-ink-secondary">{say('headline.hourlyEmpty')}</p>;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-label text-ink">{say('headline.hourly')}</p>
      <ul className="grid grid-flow-col grid-cols-1 grid-rows-[repeat(6,minmax(0,auto))] gap-x-8 gap-y-1 md:grid-cols-2" aria-label={say('headline.hourlyLegend')}>
        {buckets.map((bucket) => {
          const loaded = Math.round((bucket.loaded / most) * 100);
          const named = bucket.loaded > 0 ? Math.round((bucket.renamed / bucket.loaded) * loaded) : 0;

          return (
            <li key={bucket.at} className="grid grid-cols-[3.25rem_1fr_auto] items-center gap-3 text-caption">
              <span className="tabular text-ink-secondary">{hourLabel(bucket.at)}</span>
              <span className="flex h-3 overflow-hidden rounded-pill bg-line" aria-hidden="true">
                <span className="h-full bg-primary" style={{ width: `${loaded}%` }} />
                <span className="h-full bg-success" style={{ width: `${named}%` }} />
              </span>
              <span className="tabular text-ink">{`${formatCount(bucket.loaded)} · ${formatCount(bucket.renamed)}`}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The meeting headline (05, section 3.1): the five numbers everyone fixes what they can see, and the lines under them. */
export function Headline({ overview, nasKnown = true, backup = null, onOpenBackup = undefined }) {
  const id = useId();
  const h = overview.headline;
  const nas = overview.nas;

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h2 id={`${id}-title`} className="text-label text-ink-secondary">{say('rightNow')}</h2>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
        <Count label={say('headline.loaded')} value={h.loaded} />
        <Count label={say('headline.renamed')} value={h.renamed} />
        <Count label={say('headline.undecided')} value={h.undecided} className={h.undecided > 0 ? '[&>span:first-of-type]:text-warning' : undefined} />
        <Count label={say('headline.onNas')} value={h.on_nas} />
        <Count label={say('headline.needsAction')} value={h.needs_action} className={h.needs_action > 0 ? '[&>span:first-of-type]:text-danger' : undefined} />
      </div>

      <p className="flex flex-wrap gap-x-6 gap-y-1 text-body text-ink-secondary">
        <span>
          {say('headline.cards', { count: formatCount(overview.cards_in_hand) })}
          {overview.cards_overdue > 0 && <span className={cx('ml-2 rounded-pill px-2 py-0.5 text-caption font-semibold', 'bg-danger-soft text-danger')}>{say('headline.cardsOverdue', { count: overview.cards_overdue })}</span>}
        </span>
        <span>{say('headline.editors', { online: overview.editors_online, total: overview.editors_expected })}</span>
        <span>
          {nas?.free_share != null
            ? <>{say('headline.nasFree', { share: percent(nas.free_share) })}{nas.hours_left != null && ` ${say('headline.nasHours', { hours: nas.hours_left })}`}</>
            : say('headline.nasUnknown')}
        </span>
        {/* The second copy (07, 6.3e): the meeting's share, who is overdue and the next round, with the way to the team's page for those who may open it */}
        {backup?.team && (
          <span className="flex flex-wrap items-center gap-2">
            <span>{say('headline.backup', { on: formatCount(backup.team.on_disk), total: formatCount(backup.team.clips), percent: backup.team.percent })}</span>
            {backup.team.overdue > 0 && <span className="rounded-pill bg-warning-soft px-2 py-0.5 text-caption font-semibold text-warning">{say(backup.team.overdue === 1 ? 'headline.backupOverdue' : 'headline.backupOverdueMany', { count: formatCount(backup.team.overdue) })}</span>}
            {backup.team.next_round && <span className="text-ink-muted">{say('headline.nextRound', { hour: backup.team.next_round })}</span>}
            {onOpenBackup && <Button variant="quiet" size="sm" className="h-7 px-2" onClick={onOpenBackup}>{say('headline.openBackup')}</Button>}
          </span>
        )}
      </p>

      <Hourly hourly={overview.hourly} />
    </section>
  );
}

/** One row per group, the groups with the most to act on first (05, section 3.2). Choosing one narrows the editor board. */
export function GroupBoard({ groups, chosen, onChoose, big = false, backupOf = null }) {
  const columns = [
    {
      key: 'name',
      header: say('groups.name'),
      render: (group) => (
        <Button variant={chosen === group.group_id ? 'primary' : 'quiet'} size="sm" className="font-semibold" onClick={() => onChoose(group.group_id)} aria-pressed={chosen === group.group_id}>
          {group.name}
        </Button>
      ),
    },
    { key: 'editors', header: say('groups.editors'), render: (group) => <span className={cx('tabular', group.editors_online > 0 ? 'text-success' : 'text-ink-secondary')}>{say('groups.editorsOnline', { online: group.editors_online, total: group.editors_total })}</span> },
    {
      key: 'cards',
      header: say('groups.cards'),
      render: (group) => (
        <span className="tabular">
          {formatCount(group.cards_in_hand)}
          {group.cards_overdue > 0 && <span className="ml-1 rounded-pill bg-danger-soft px-2 py-0.5 text-caption font-semibold text-danger">{say('groups.cardsOverdue', { count: group.cards_overdue })}</span>}
        </span>
      ),
    },
    { key: 'loaded', header: say('groups.loaded'), align: 'end', render: (group) => <span className={cellNumber}>{formatCount(group.loaded)}</span> },
    { key: 'renamed', header: say('groups.renamed'), align: 'end', render: (group) => <span className={cellNumber}>{formatCount(group.renamed)}</span> },
    { key: 'undecided', header: say('groups.undecided'), align: 'end', render: (group) => <span className={cx(cellNumber, group.undecided > 0 && 'font-semibold text-warning')}>{formatCount(group.undecided)}</span> },
    { key: 'on_nas', header: say('groups.onNas'), align: 'end', render: (group) => <span className={cellNumber}>{formatCount(group.on_nas)}</span> },
    // The share on a backup disk of the group's editors, once the summary has come
    backupOf && {
      key: 'backup',
      header: say('groups.backup'),
      align: 'end',
      compact: true,
      render: (group) => {
        const share = backupOf(group.group_id);

        return share.clips > 0
          ? <span className={cx(cellNumber, 'whitespace-nowrap')}>{formatCount(share.on_disk)} <span className="text-ink-secondary">· {share.percent}%</span></span>
          : <span className="text-caption text-ink-muted">—</span>;
      },
    },
    { key: 'failed', header: say('groups.failed'), align: 'end', render: (group) => <span className={cx(cellNumber, group.failed > 0 && 'font-semibold text-danger')}>{formatCount(group.failed)}</span> },
    {
      key: 'decided',
      header: say('groups.decided'),
      render: (group) => (
        <div className="min-w-32">
          {group.decided_share == null
            ? <span className="text-caption text-ink-muted">—</span>
            : <Progress value={Math.round(group.decided_share * 100)} max={100} show="percent" tone={groupUrgency(group) === 'danger' ? 'primary' : 'success'} />}
        </div>
      ),
    },
  ];

  // On a wall, the few numbers a room can read; at a desk, the whole board
  // On a wall, the few numbers a room can read; at a desk, the whole board. A column that is not
  // there yet (the summary has not come) is left out before it is looked into
  const present = columns.filter(Boolean);
  const shown = big ? present.filter((column) => ['name', 'editors', 'cards', 'undecided', 'failed'].includes(column.key)) : present;

  return (
    <section className="flex flex-col gap-3" aria-label={say('groups.title')}>
      <div className="flex flex-col gap-1">
        <h2 className="text-title text-ink">{say('groups.title')}</h2>
        {!big && <p className="text-body text-ink-secondary">{say('groups.lead')}</p>}
      </div>
      {groups.length === 0
        ? <EmptyState title={say('groups.empty')} />
        : (
          <div className={cx(big && '[&_td]:text-body [&_td]:py-3')}>
            <DataTable caption={say('groups.title')} columns={shown} rows={groups} rowKey={(group) => group.group_id} pageSize={100}
              toolbar={chosen != null && (
                <div className="flex items-center gap-2">
                  <StatusPill tone="primary">{groups.find((group) => group.group_id === chosen)?.name}</StatusPill>
                  <Button variant="quiet" size="sm" onClick={() => onChoose(null)}>{say('headline.clear')}</Button>
                </div>
              )}
            />
          </div>
        )}
    </section>
  );
}

/** A number that opens the list behind it; a plain zero otherwise. */
function ListNumber({ count, status, onOpen, label }) {
  if (!count) return <span className={cx(cellNumber, 'text-ink-muted')}>0</span>;

  return (
    <Button variant="quiet" size="sm" className={cx(cellNumber, 'px-2')} aria-label={label} onClick={() => onOpen(status)}>
      {formatCount(count)}
    </Button>
  );
}

/**
 * The disk as two lines: "SSD · 380 GB", then its lock, "lock on" or, in red, "lock off". The lock has
 * its own line so that one computer without one does not make the column wider for every row.
 */
export function DiskLine({ disk }) {
  if (!disk) return <span className="text-caption text-ink-muted">{say('disk.unknown')}</span>;

  const type = disk.type === 'ssd' ? say('disk.ssd') : disk.type === 'hdd' ? say('disk.hdd') : say('disk.other');
  const free = disk.free_mb != null ? `${Math.round(disk.free_mb / 1024)} GB` : null;

  return (
    <span className="flex flex-col text-caption text-ink">
      <span className={cx('whitespace-nowrap', disk.type === 'hdd' && 'text-warning')}>
        {type}
        {free && ` · ${free}`}
      </span>
      {disk.encryption != null && <span className={cx('whitespace-nowrap', disk.encryption ? 'text-ink-secondary' : 'font-semibold text-danger')}>{disk.encryption ? say('disk.lockOn') : say('disk.lockOff')}</span>}
    </span>
  );
}

/** The editor board (05, section 3.3): who needs help first, every number a list behind it, a nudge at the end of the row. */
export function EditorBoard({ rows, sort, onSort, groupId, groups, onGroup, query, onQuery, onOpen, onNudge, backup = null }) {
  const id = useId();
  const columns = [
    {
      key: 'name',
      header: say('editors.name'),
      sortable: true,
      render: (row) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', row.presence === 'online' ? 'bg-success' : row.presence === 'stale' ? 'bg-warning' : 'bg-ink-muted')} aria-hidden="true" />
            <span className={cx('font-semibold', row.presence === 'online' ? 'text-ink' : 'text-ink-secondary')}>{row.name}</span>
            {row.agent_id && <span className="font-mono text-caption text-ink-muted">{row.agent_id}</span>}
          </div>
          <span className="flex flex-wrap items-center gap-x-2 text-caption text-ink-secondary">
            <span>
              {say(`presence.${row.presence}`)}
              {row.presence !== 'online' && row.last_seen_at && <> · {say('lastSeen')} <Timestamp value={row.last_seen_at} /></>}
            </span>
            <Button variant="quiet" size="sm" className="h-7 px-2" onClick={() => onNudge(row)} aria-label={say('list.nudge', { name: row.name })}>
              {say('editors.nudge')}
            </Button>
          </span>
          {row.alerts.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label={say('alertsLabel')}>
              {row.alerts.map((alert) => (
                <li key={alert}>
                  {alert === 'deleted_locally'
                    ? (
                      <button
                        type="button"
                        onClick={() => onOpen(row, 'deleted')}
                        aria-label={say('list.deleted_locally', { count: row.counts.deleted_locally })}
                        className="rounded-pill bg-danger-soft text-danger px-2 py-0.5 text-caption font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        {say(`alerts.${alert}`)}
                      </button>
                    )
                    : <StatusPill tone={alert === 'card_overdue' && row.card?.minutes > 40 ? 'danger' : alertTone[alert] || 'neutral'}>{say(`alerts.${alert}`)}</StatusPill>}
                </li>
              ))}
            </ul>
          )}
        </div>
      ),
    },
    {
      key: 'card',
      header: say('editors.card'),
      width: 'w-48',
      compact: true,
      sortable: true,
      render: (row) => (row.card
        ? (
          <span className="whitespace-nowrap tabular">
            {say('card', row.card)}
            {row.card.overdue && (
              <span
                title={say('cardIsOverdue')}
                aria-label={say('cardIsOverdue')}
                className={cx('ml-2 inline-grid h-5 w-5 place-items-center rounded-full text-caption font-bold', row.card.minutes > 40 ? 'bg-danger text-surface' : 'bg-warning text-surface')}
              >
                !
              </span>
            )}
          </span>
        )
        : <span className="whitespace-nowrap text-caption text-ink-muted">{say('editors.cardNone')}</span>),
    },
    { key: 'loaded', header: say('editors.loaded'), align: 'end', width: 'w-24', compact: true, sortable: true, render: (row) => <span className={cx(cellNumber, 'whitespace-nowrap')}>{formatCount(row.counts.loaded)}</span> },
    { key: 'renamed', header: say('editors.renamed'), align: 'end', width: 'w-24', compact: true, sortable: true, render: (row) => <span className={cx(cellNumber, 'whitespace-nowrap')}>{formatCount(row.counts.renamed)}</span> },
    {
      key: 'undecided',
      header: say('editors.undecided'),
      align: 'end',
      width: 'w-24',
      compact: true,
      sortable: true,
      render: (row) => <ListNumber count={row.counts.undecided} onOpen={(status) => onOpen(row, status)} label={say('list.undecided', { count: row.counts.undecided })} status="undecided" />,
    },
    {
      key: 'queued',
      header: say('editors.queued'),
      align: 'end',
      width: 'w-24',
      compact: true,
      sortable: true,
      render: (row) => <ListNumber count={queuedOf(row.counts)} onOpen={(status) => onOpen(row, status)} label={say('list.unsynced', { count: queuedOf(row.counts) })} status="queued" />,
    },
    { key: 'on_nas', header: say('editors.onNas'), align: 'end', width: 'w-24', compact: true, sortable: true, render: (row) => <span className={cx(cellNumber, 'whitespace-nowrap')}>{formatCount(row.counts.on_nas)}</span> },
    // The share of the editor's renamed clips on a backup disk (07, 6.3e), once the summary has come: the number, and a bar under it
    backup && {
      key: 'backup',
      header: say('editors.backup'),
      align: 'end',
      width: 'w-28',
      compact: true,
      sortable: true,
      render: (row) => (row.backup && row.backup.clips > 0
        ? (
          // Stretched, so that the bar under the number has the cell's whole width to fill
          <span className="flex flex-col gap-0.5">
            <span className={cx(cellNumber, 'whitespace-nowrap text-right')}>{formatCount(row.backup.on_disk)} <span className="text-ink-secondary">· {row.backup.percent}%</span></span>
            <Progress value={row.backup.on_disk} max={row.backup.clips} show="none" tone={row.backup.percent === 100 ? 'success' : 'primary'} label={say('editors.backup')} className="[&>div:first-of-type]:sr-only [&>div:last-of-type]:h-1.5" />
          </span>
        )
        : <span className="text-caption text-ink-muted">—</span>),
    },
    {
      key: 'failed',
      header: say('editors.failed'),
      align: 'end',
      width: 'w-24',
      compact: true,
      sortable: true,
      render: (row) => <ListNumber count={failedOf(row.counts)} onOpen={(status) => onOpen(row, status)} label={say('list.failed', { count: failedOf(row.counts) })} status="failed" />,
    },
    { key: 'disk', header: say('editors.disk'), width: 'w-44', compact: true, render: (row) => <DiskLine disk={row.disk} /> },
  ];

  const found = rows.length === 0 && query;

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('editors.title')}</h2>
        <p className="text-body text-ink-secondary">{say('editors.lead')}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field id={`${id}-search`} label={say('editors.search')} className="w-72 max-w-full">
          {(input) => (
            <input
              id={input.id}
              type="search"
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              aria-invalid={input.invalid || undefined}
              aria-describedby={input['aria-describedby']}
              className={cx('h-[var(--control-height)] w-full rounded-control border border-line-strong bg-surface px-3 text-body text-ink', 'focus:outline-none focus-visible:outline-2 focus-visible:outline-primary')}
            />
          )}
        </Field>
        {groupId != null && (
          <div className="flex items-center gap-2 pb-2.5">
            <StatusPill tone="primary">{groups.find((group) => group.group_id === groupId)?.name}</StatusPill>
            <Button variant="quiet" size="sm" onClick={() => onGroup(null)}>{say('headline.clear')}</Button>
          </div>
        )}
      </div>

      {found
        ? <EmptyState title={say('editors.emptySearch', { query })} />
        : (
          <DataTable
            caption={say('editors.title')}
            columns={columns.filter(Boolean)}
            rows={rows}
            rowKey={(row) => row.user_id}
            sort={sort}
            onSort={onSort}
            pageSize={50}
            empty={<EmptyState title={say('editors.empty')} />}
          />
        )}
    </section>
  );
}

/** What to do now (05, section 3.5): most urgent first, each with its button. */
export function Exceptions({ exceptions, onAct }) {
  const id = useId();

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-title text-ink">{say('exceptions.title')}</h2>
        <p className="text-body text-ink-secondary">{say('exceptions.lead')}</p>
      </div>
      {exceptions.length === 0
        ? <EmptyState icon={PhoneOff} title={say('exceptions.none')} />
        : (
          <ul className="flex flex-col gap-2">
            {exceptions.map((item, index) => (
              <li key={`${item.type}-${item.editor?.id ?? 'server'}-${index}`} className={cx('flex flex-wrap items-center gap-3 rounded-card border px-4 py-3', item.severity === 'critical' ? 'border-danger bg-danger-soft' : item.severity === 'warning' ? 'border-line bg-surface' : 'border-line bg-canvas')}>
                <div className="min-w-0 flex-1">
                  <p className="text-body text-ink">{item.message}</p>
                  <p className="text-caption text-ink-secondary">{item.editor ? `${item.editor.name}${item.editor.agent_id ? ` · ${item.editor.agent_id}` : ''}` : say('title')}</p>
                </div>
                <StatusPill tone={item.severity === 'critical' ? 'danger' : item.severity === 'warning' ? 'warning' : 'primary'}>{say(`exceptions.severity.${item.severity}`)}</StatusPill>
                <Button variant={item.severity === 'critical' ? 'primary' : 'secondary'} size="sm" onClick={() => onAct(item)}>
                  {say(`exceptions.actions.${item.action}`)}
                </Button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

