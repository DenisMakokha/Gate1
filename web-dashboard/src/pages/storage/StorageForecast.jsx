import React, { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { storageForecastService } from '../../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Progress, Select, Skeleton, StatusPill, absoluteTime, cx, formatBytes, formatCount, t } from '../../ui';
import storage from '../../messages/storage';
import search from '../../messages/search';
import backup from '../../messages/backup';
import { words } from '../../messages';
import { Bars } from '../Bars';
import { useAnswer } from '../useAnswer';
import { useMeetings } from '../search/useClips';
import { diskTone } from '../backup/parts';

const say = words(storage);
const saySearch = words(search);
const sayBackup = words(backup);
const REFRESH_MS = 30000;

/** A size as the kit says it, in terabytes from a thousand gigabytes: a meeting's footage is counted in those */
const sizeOf = (bytes) => (bytes >= 1000 * 1024 ** 3 ? `${(bytes / 1024 ** 4).toFixed(1)} TB` : formatBytes(bytes));

/** Hours in words: one decimal under ten, whole above, and an hour when it is one */
const hoursInWords = (hours) => (hours === 1 ? null : formatCount(hours, hours < 10 ? 1 : 0));

/** A number as the pages say a big one: a label, the value and a line under it */
function Fact({ label, value, note, tone }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-label text-ink-secondary">{label}</span>
      <span className={cx('text-display tabular', tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-ink')}>{value}</span>
      <span className="text-caption text-ink-secondary">{note}</span>
    </div>
  );
}

/** The facts of the meeting: what was brought in, at what pace it is copied, the room on the server and on the disks, and what is left to copy */
function Facts({ answer }) {
  const { brought_in: brought, pace, server, to_copy: toCopy, room, disks } = answer;
  const inService = disks.filter((one) => one.state === 'in_service').length;
  const lost = disks.filter((one) => one.state === 'lost').length;
  const retired = disks.filter((one) => one.state === 'retired').length;
  const unmarked = disks.filter((one) => one.state === 'unmarked').length;
  const check = disks.filter((one) => one.state === 'needs_check').length;
  const othersInWords = [
    lost > 0 && say('fact.inServiceLost', { lost }),
    retired > 0 && say('fact.inServiceRetired', { retired }),
    unmarked > 0 && say('fact.inServiceUnmarked', { unmarked }),
    check > 0 && say('fact.inServiceCheck', { check }),
  ].filter(Boolean).join(' · ') || say('fact.inServiceNone');

  let paceNote = say('fact.paceNone');

  if (pace.bytes_per_hour > 0) {
    paceNote = pace.over_hours >= 1
      ? say(pace.over_hours === 1 ? 'fact.paceHour' : 'fact.paceHours', { hours: formatCount(pace.over_hours, 1) })
      : say(pace.over_hours * 60 === 1 ? 'fact.paceMinute' : 'fact.paceMinutes', { minutes: formatCount(Math.max(1, Math.round(pace.over_hours * 60))) });
  }

  let roomNote = say('fact.roomEnough');
  let roomTone;

  if (toCopy.bytes > 0 && !room.enough) {
    roomNote = room.disks_needed == null ? say('fact.roomShortUnsized') : say(room.disks_needed === 1 ? 'fact.roomShortOne' : 'fact.roomShortMany', { count: formatCount(room.disks_needed) });
    roomTone = 'danger';
  }

  return (
    <section aria-label={say('numbers')} className="rounded-card border border-line bg-surface p-5 lg:p-6">
      {/* Three by two until the widest screens: six in a row wraps a size in bytes on a screen of 1280 */}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 2xl:grid-cols-6">
        <Fact label={say('fact.broughtIn')} value={sizeOf(brought.bytes)} note={say(brought.clips === 1 ? 'fact.broughtInNoteOne' : 'fact.broughtInNoteMany', { clips: formatCount(brought.clips) })} />
        <Fact label={say('fact.pace')} value={pace.bytes_per_hour > 0 ? sizeOf(pace.bytes_per_hour) : '—'} note={paceNote} />
        <Fact
          label={say('fact.server')}
          value={server.free_bytes == null ? '—' : sizeOf(server.free_bytes)}
          note={server.free_bytes == null ? say('fact.serverUnknown') : say('fact.serverOf', { size: sizeOf(server.total_bytes) })}
          tone={server.free_share != null && server.free_share < 0.1 ? 'warning' : undefined}
        />
        <Fact
          label={say('fact.toCopy')}
          value={toCopy.clips === 0 ? '—' : sizeOf(toCopy.bytes)}
          note={toCopy.clips === 0 ? say('fact.toCopyNone') : say(toCopy.clips === 1 ? 'fact.toCopyNoteOne' : 'fact.toCopyNoteMany', { clips: formatCount(toCopy.clips) })}
        />
        <Fact label={say('fact.room')} value={sizeOf(room.free_bytes)} note={roomNote} tone={roomTone} />
        <Fact label={say('fact.inService')} value={formatCount(inService)} note={othersInWords} />
      </dl>
    </section>
  );
}

/** The server's room and the disks', each as a bar, and whether the disks in service can hold what is left to copy */
function Room({ answer }) {
  const { server, room, to_copy: toCopy, disks } = answer;
  const inService = disks.filter((one) => one.state === 'in_service');
  const sized = inService.filter((one) => one.capacity_bytes > 0);
  const capacity = sized.reduce((sum, one) => sum + one.capacity_bytes, 0);
  const free = sized.reduce((sum, one) => sum + (one.free_bytes ?? 0), 0);

  let left = say('room.leftNone');

  if (toCopy.clips > 0) {
    left = say(toCopy.clips === 1 ? 'room.leftOne' : 'room.leftMany', { size: sizeOf(toCopy.bytes), clips: formatCount(toCopy.clips) });
  }

  let standing = null;

  if (toCopy.clips > 0) {
    if (room.enough) {
      standing = <InlineNotice tone="success" role="status">{say('room.enough')}</InlineNotice>;
    } else if (room.disks_needed == null) {
      standing = <InlineNotice tone="danger" role="alert">{say('room.shortUnsized')}</InlineNotice>;
    } else {
      standing = <InlineNotice tone="danger" role="alert">{say(room.disks_needed === 1 ? 'room.shortOne' : 'room.shortMany', { count: formatCount(room.disks_needed) })}</InlineNotice>;
    }
  }

  return (
    <section aria-labelledby="storage-room-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
      <h2 id="storage-room-title" className="text-title text-ink">{say('room.title')}</h2>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-label font-semibold text-ink">{say('room.server')}</h3>
          {server.free_bytes == null ? (
            <p className="text-body text-ink-secondary">{say('room.serverUnknown')}</p>
          ) : (
            <>
              <Progress value={server.total_bytes - server.free_bytes} max={server.total_bytes} show="none" tone={server.free_share < 0.05 ? 'danger' : server.free_share < 0.1 ? 'warning' : 'neutral'} label={say('room.serverBar')} of={t('kit.of', { value: sizeOf(server.total_bytes - server.free_bytes), max: sizeOf(server.total_bytes) })} className="[&>div:last-of-type]:h-3" />
              <p className="text-body text-ink">{say('room.serverFree', { free: sizeOf(server.free_bytes), size: sizeOf(server.total_bytes) })}</p>
              <p className="text-caption text-ink-secondary">
                {server.hours_left == null ? say('room.serverNoRate') : say(server.hours_left === 1 ? 'room.serverHour' : 'room.serverHours', { hours: hoursInWords(server.hours_left) })}
              </p>
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-label font-semibold text-ink">{say('room.disks')}</h3>
          {inService.length === 0 ? (
            <p className="text-body text-ink-secondary">{say('room.disksNone')}</p>
          ) : (
            <>
              <Progress value={capacity - free} max={capacity} show="none" tone={capacity > 0 && free / capacity < 0.1 ? 'warning' : 'neutral'} label={say('room.disksBar')} of={t('kit.of', { value: sizeOf(capacity - free), max: sizeOf(capacity) })} className="[&>div:last-of-type]:h-3" />
              <p className="text-body text-ink">{say(inService.length === 1 ? 'room.disksFreeOne' : 'room.disksFreeMany', { free: sizeOf(room.free_bytes), size: sizeOf(capacity), count: formatCount(inService.length) })}</p>
              <p className="text-caption text-ink-secondary">{left}</p>
            </>
          )}
        </div>
      </div>

      {standing}
    </section>
  );
}

const barInTable = '[&>div:last-of-type]:h-1.5';
const number = 'tabular';

/** Each disk: its standing, what is on it, its room, and when it is full at its own pace */
function diskColumns() {
  return [
    {
      key: 'disk',
      header: say('disks.label'),
      width: 'w-56',
      render: (disk) => (
        <div className="flex min-w-40 flex-col gap-1">
          <span className="font-semibold text-ink">{disk.label}</span>
          <span className="flex items-center gap-1.5">
            <StatusPill tone={diskTone[disk.state] ?? 'neutral'} icon={null}>{sayBackup(`states.${disk.state}`)}</StatusPill>
            <span className="whitespace-nowrap text-caption text-ink-secondary">{sayBackup(`purposes.${disk.purpose}`)}</span>
          </span>
        </div>
      ),
    },
    {
      key: 'clips',
      header: say('disks.clips'),
      align: 'end',
      width: 'w-28',
      render: (disk) => (
        <span className={cx(number, 'flex flex-col items-end text-ink')}>
          <span>{formatCount(disk.clips)}</span>
          <span className="text-caption text-ink-secondary">{sizeOf(disk.bytes)}</span>
        </span>
      ),
    },
    {
      key: 'room',
      header: say('disks.room'),
      width: 'w-40',
      render: (disk) => {
        const size = disk.capacity_bytes;
        const free = disk.free_bytes;

        return (
          <div className="flex flex-col gap-1">
            <span className={cx(number, 'text-ink')}>{size > 0 && free != null ? sayBackup('roomOf', { used: sizeOf(size - free), size: sizeOf(size) }) : sayBackup('roomUnknown')}</span>
            {size > 0 && <Progress value={size - (free ?? size)} max={size} show="none" tone={free != null && free < size * 0.1 ? 'warning' : 'neutral'} label={say('disks.room')} of={free != null ? sayBackup('roomOf', { used: sizeOf(size - free), size: sizeOf(size) }) : sayBackup('roomUnknown')} className={barInTable} />}
            {free != null && <span className="text-caption text-ink-secondary">{sayBackup('free', { size: sizeOf(free) })}</span>}
          </div>
        );
      },
    },
    {
      key: 'fullIn',
      header: say('disks.fullIn'),
      width: 'w-44',
      render: (disk) => {
        if (disk.state !== 'in_service') {
          return <span className="text-caption text-ink-secondary">{say('disks.notWritten')}</span>;
        }

        if (disk.free_bytes === 0) {
          return <span className="text-ink">{say('disks.full')}</span>;
        }

        if (disk.hours_left == null) {
          return <span className="text-caption text-ink-secondary">{say('disks.noPace')}</span>;
        }

        return (
          <span className="flex flex-col">
            <span className={cx(number, 'text-ink')}>{say(disk.hours_left === 1 ? 'disks.aboutHour' : 'disks.aboutHours', { hours: hoursInWords(disk.hours_left) })}</span>
            <span className="text-caption text-ink-secondary">{say('disks.atItsPace')}</span>
          </span>
        );
      },
    },
  ];
}

/** A group's or an editor's row: what was brought in, and how much of it is on a disk */
function whoColumns({ who, editors }) {
  const columns = [
    {
      key: 'who',
      header: who,
      width: 'w-56',
      render: (row) => (editors
        ? <div className="flex flex-col"><span className="font-semibold text-ink">{row.group_code ?? say('byGroup.noGroup')}</span>{row.name && <span className="text-caption text-ink-secondary">{row.name}</span>}</div>
        : <span className="font-semibold text-ink">{row.name}</span>),
    },
  ];

  if (editors) {
    columns.push({ key: 'editors', header: say('byGroup.editors'), align: 'end', width: 'w-24', compact: true, render: (row) => <span className={cx(number, 'text-ink')}>{formatCount(row.editors)}</span> });
  }

  columns.push(
    { key: 'clips', header: say(editors ? 'byGroup.clips' : 'byEditor.clips'), align: 'end', width: 'w-28', render: (row) => <span className={cx(number, 'flex flex-col items-end text-ink')}><span>{formatCount(row.clips)}</span><span className="text-caption text-ink-secondary">{sizeOf(row.bytes)}</span></span> },
    {
      key: 'onDisk',
      header: say(editors ? 'byGroup.onDisk' : 'byEditor.onDisk'),
      width: 'w-48',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <span className={cx(number, 'text-ink')}>{say(row.on_disk === 1 ? 'onDiskOne' : 'onDiskMany', { on: formatCount(row.on_disk), clips: formatCount(row.clips) })}</span>
          <Progress value={row.on_disk_bytes} max={row.bytes} show="none" tone={row.clips > 0 && row.on_disk === row.clips ? 'success' : 'primary'} label={say('byGroup.onDisk')} of={t('kit.of', { value: sizeOf(row.on_disk_bytes), max: sizeOf(row.bytes) })} className={barInTable} />
          <span className="text-caption text-ink-secondary">{sizeOf(row.on_disk_bytes)}</span>
        </div>
      ),
    },
  );

  return columns;
}

/**
 * The Storage forecast (08, section 11): what the meeting brought in and at what pace it is copied,
 * the room on the server and on each disk and how long each lasts, whether the disks in service
 * can hold what is still to copy, and whose footage it is by group and by editor, never to rank.
 * The address carries the meeting; it reads itself again every half minute.
 *
 * The page it replaces read a route that had been a server error since the registry of Phase 6
 * replaced the columns it counted, so it showed nothing; it said the footage ranked by editor; and
 * the server refused the coordinator the menu sent there.
 */
export default function StorageForecast() {
  const [params, setParams] = useSearchParams();
  const { meetings, meetingsKnown, meetingsFailed, readMeetings, chosen, meetingOptions, chooseMeeting } = useMeetings({ runsTheMeeting: false, params, setParams });

  // Nothing is asked until the meeting is known
  const eventId = chosen?.id;
  const load = useCallback(() => (eventId !== undefined ? storageForecastService.report(eventId) : new Promise(() => {})), [eventId]);
  const { answer, loading, failed, read } = useAnswer(load);

  // Read again every half minute, and whenever the page is come back to: footage comes in and is copied all day
  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      void read({ quiet: true });
    };

    const timer = setInterval(again, REFRESH_MS);
    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read]);

  const disks = useMemo(() => diskColumns(), []);
  const groups = useMemo(() => whoColumns({ who: say('byGroup.group'), editors: true }), []);
  const editors = useMemo(() => whoColumns({ who: say('byEditor.editor'), editors: false }), []);
  const readAgain = () => { void read(); void readMeetings(); };

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger" action={<Button variant="quiet" onClick={() => void readMeetings()}>{saySearch('retry')}</Button>}>{saySearch('meetingsFailed')}</InlineNotice>}

      {meetingsKnown && meetings.length === 0 && <EmptyState title={saySearch('noMeeting.title')}>{saySearch('noMeeting.text')}</EmptyState>}

      {meetings.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
            <Field id="storage-meeting" label={saySearch('meeting.label')} className="w-56">
              {(input) => <Select {...input} value={String(chosen?.id)} options={meetingOptions} onChange={(e) => chooseMeeting(e.target.value)} />}
            </Field>
          </div>

          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{saySearch('retry')}</Button>}>{say('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <>
              <Facts answer={answer} />
              <Room answer={answer} />

              <section aria-labelledby="storage-disks-title" className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                  <h2 id="storage-disks-title" className="text-title text-ink">{say('disks.title')}</h2>
                  <p className="max-w-3xl text-caption text-ink-secondary">{say('disks.lead')}</p>
                </div>
                <DataTable columns={disks} rows={answer.disks} rowKey={(row) => String(row.id)} caption={say('disks.title')} pageSize={50} empty={<EmptyState title={say('noDisks')} />} />
              </section>

              <div className="grid gap-6 xl:grid-cols-2">
                <Bars days={answer.brought_in.by_day} field="bytes" format={sizeOf} label={say('byDay.title')} empty={say('byDay.empty')} />
                <section aria-labelledby="storage-groups-title" className="flex flex-col gap-3">
                  <div className="flex flex-col gap-0.5">
                    <h2 id="storage-groups-title" className="text-title text-ink">{say('byGroup.title')}</h2>
                    <p className="max-w-3xl text-caption text-ink-secondary">{say('byGroup.lead')}</p>
                  </div>
                  <DataTable columns={groups} rows={answer.by_group} rowKey={(row) => String(row.group_id ?? 'none')} caption={say('byGroup.title')} pageSize={50} empty={<EmptyState title={say('noOne')} />} />
                </section>
              </div>

              <section aria-labelledby="storage-editors-title" className="flex flex-col gap-3">
                <div className="flex flex-col gap-0.5">
                  <h2 id="storage-editors-title" className="text-title text-ink">{say('byEditor.title')}</h2>
                  <p className="max-w-3xl text-caption text-ink-secondary">{say('byEditor.lead')}</p>
                </div>
                <DataTable columns={editors} rows={answer.by_editor} rowKey={(row) => String(row.editor_id)} caption={say('byEditor.title')} pageSize={50} empty={<EmptyState title={say('noOne')} />} />
              </section>

              {/* The button stays on the left: the kit's toasts sit at the bottom right and must not cover a control */}
              <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="text-caption text-ink-secondary">{say('trueAt', { when: absoluteTime(answer.generated_at) })}</p>
                  <Button variant="quiet" size="sm" onClick={readAgain}>{say('readAgain')}</Button>
                </div>
                <p className="text-caption text-ink-secondary">{say('live')}</p>
              </footer>
            </>
          )}
        </>
      )}
    </div>
  );
}
