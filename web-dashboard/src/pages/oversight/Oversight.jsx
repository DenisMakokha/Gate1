import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Download, MonitorUp, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { words } from '../../messages';
import oversightWords from '../../messages/oversight';
import { backupByEditor, backupOfGroup, backupService } from '../../services/backup';
import { LIST_STATUS, REFRESH_MS, oversightService, searchEditors, sortEditors, toggleSort } from '../../services/oversight';
import { Banner, Button, EmptyState, InlineNotice, Loading, Skeleton, Timestamp, useToast, cx } from '../../ui';
import { EditorBoard, Exceptions, GroupBoard, Headline } from './parts';
import { CallDialog, ClipListDialog, DeviceDialog, NudgeDialog } from './dialogs';

const say = words(oversightWords);

/** What the page knows of an editor who is not on the board at the moment, so a button still works. */
const editorFrom = (who) => ({ user_id: who.id, name: who.name, agent_id: who.agent_id ?? null, phone: who.phone ?? null, last_seen_at: null, card: null, counts: {}, disk: null, alerts: [] });

/**
 * Oversight (docs/upgrade/05-oversight.md, section 3): the meeting as the server counts it, for
 * whoever looks after it. Read again every ten seconds while it is on screen; the time it was
 * true is shown, so nobody argues about a stale screen. A presentation mode keeps the totals
 * and leaves the names out, for a wall.
 */
export default function Oversight() {
  const { activeEvent, user, loading: signingIn } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const eventId = activeEvent?.id ?? null;

  const [board, setBoard] = useState(null);
  const [editors, setEditors] = useState([]);
  const [editorsFailed, setEditorsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [groupId, setGroupId] = useState(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState({ key: null, dir: 'asc' });
  const [presenting, setPresenting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [list, setList] = useState(null);
  const [clips, setClips] = useState([]);
  const [clipsLoading, setClipsLoading] = useState(false);
  const [clipsFailed, setClipsFailed] = useState(false);
  const [nudge, setNudge] = useState(null);
  const [sending, setSending] = useState(false);
  const [nudgeRefused, setNudgeRefused] = useState(false);
  const [call, setCall] = useState(null);
  const [device, setDevice] = useState(null);
  // The second copy as the server sums it up for this person (07, 6.3e): absent until it comes, and a read that fails leaves what is shown
  const [backup, setBackup] = useState(null);
  const reading = useRef(false);

  const readBoard = useCallback(async ({ quiet = false } = {}) => {
    if (eventId == null || reading.current) return;

    reading.current = true;

    try {
      const [overview, groups, exceptions] = await Promise.all([oversightService.overview(eventId), oversightService.groups(eventId), oversightService.exceptions(eventId)]);

      setBoard({ overview, groups: groups.groups ?? [], exceptions: exceptions.exceptions ?? [] });
      setFailed(false);
      setStale(false);
    } catch {
      if (quiet) setStale(true);
      else setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, [eventId]);

  const readEditors = useCallback(async (chosen) => {
    if (eventId == null) return;

    try {
      const answer = await oversightService.editors(eventId, chosen);

      setEditors(answer.editors ?? []);
      setEditorsFailed(false);
    } catch {
      setEditorsFailed(true);
    }
  }, [eventId]);

  const readBackup = useCallback(async () => {
    if (eventId == null) return;

    try {
      const answer = await backupService.summary(eventId);

      setBackup(answer?.team ? answer : null);
    } catch {
      // The board stands as it is; the numbers come with the next read
    }
  }, [eventId]);

  // The meeting and the editors of the chosen group are read at once, then again every ten
  // seconds while the page is on screen (05, section 4); a page in a background tab asks nothing
  useEffect(() => {
    if (eventId == null) {
      setLoading(false);

      return undefined;
    }

    void readBoard();
    void readEditors(groupId);
    void readBackup();

    const again = () => {
      if (document.visibilityState === 'hidden') return;

      void readBoard({ quiet: true });
      void readEditors(groupId);
      void readBackup();
    };
    const timer = setInterval(again, REFRESH_MS);

    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [readBoard, readEditors, readBackup, eventId, groupId]);

  const openList = (editor, key) => setList({ editor, status: LIST_STATUS[key] });

  // The clips of a list, read when it opens
  useEffect(() => {
    if (!list) return undefined;
    let live = true;

    setClips([]);
    setClipsLoading(true);
    setClipsFailed(false);
    oversightService.clips(eventId, list.editor.user_id, list.status)
      .then((answer) => { if (live) setClips(answer.clips ?? []); })
      .catch(() => { if (live) setClipsFailed(true); })
      .finally(() => { if (live) setClipsLoading(false); });

    return () => { live = false; };
  }, [eventId, list]);

  const editorOnBoard = (id) => editors.find((row) => row.user_id === id);

  const sendNudge = async (message) => {
    if (!nudge) return;

    setSending(true);
    setNudgeRefused(false);

    try {
      await oversightService.nudge(eventId, nudge.user_id, message);
      toast.show(say('nudge.sent', { name: nudge.name }));
      setNudge(null);
    } catch {
      setNudgeRefused(true);
    } finally {
      setSending(false);
    }
  };

  const act = (item) => {
    const editor = item.editor ? (editorOnBoard(item.editor.id) ?? editorFrom(item.editor)) : null;

    switch (item.action) {
      case 'nudge': setNudge(editor); break;
      case 'view': openList(editor, item.type === 'deleted_locally' ? 'deleted' : 'failed'); break;
      case 'call': setCall({ name: editor.name, phone: item.phone ?? editor.phone ?? null }); break;
      case 'view_device': setDevice(editor); break;
      case 'open_storage': navigate('/storage-forecast'); break;
      case 'view_queue': navigate('/media'); break;
      default: break;
    }
  };

  const exportBoard = async () => {
    setExporting(true);

    try {
      await oversightService.exportCsv(eventId, activeEvent?.code);
      toast.show(say('exported'));
    } catch {
      toast.show(say('exportFailed'), { tone: 'warning' });
    } finally {
      setExporting(false);
    }
  };

  // Each editor with their share on a disk, the summary's line found by id
  const shown = useMemo(() => {
    const mine = backupByEditor(backup);

    // Each editor with their share on a disk before the sort, since the column sorts by it
    return sortEditors(searchEditors(editors, query).map((row) => ({ ...row, backup: mine.get(row.user_id) ?? null })), sort);
  }, [editors, query, sort, backup]);

  // The Backup page is the team's, the coordinator's and an administrator's (05, section 7)
  const mayOpenBackup = Boolean(user?.roles?.some((role) => ['admin', 'team-lead'].includes(role)));

  // The shapes of the board, while the sign-in itself is still being read
  const shapes = (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <h1 className="text-display text-ink">{say('title')}</h1>
      <Loading>
        <div className="flex flex-col gap-4">
          <Skeleton kind="card" />
          <Skeleton kind="card" />
          <Skeleton kind="card" />
        </div>
      </Loading>
    </div>
  );

  if (signingIn) return shapes;

  if (eventId == null) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <EmptyState icon={CalendarClock} title={say('noMeeting')} action={<Button variant="primary" onClick={() => navigate('/events')}>{say('openEvents')}</Button>} />
      </div>
    );
  }

  return (
    <div className={cx('mx-auto flex w-full flex-col gap-6', presenting ? 'max-w-none p-2 lg:p-4' : 'max-w-[1400px]')}>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-display text-ink">{say('title')}</h1>
          <p className="text-body text-ink-secondary">{say('lead', { name: activeEvent.name })}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {board && (
            <span className="text-caption text-ink-secondary">
              {say('updated')}
              {' '}
              <Timestamp value={board.overview.updated_at} live />
            </span>
          )}
          <Button variant="quiet" icon={RefreshCw} onClick={() => { void readBoard({ quiet: true }); void readEditors(groupId); }}>
            {say('refresh')}
          </Button>
          <Button variant="secondary" icon={Download} busy={exporting} busyLabel={say('exporting')} onClick={exportBoard}>
            {say('export')}
          </Button>
          <Button variant={presenting ? 'primary' : 'secondary'} icon={MonitorUp} aria-pressed={presenting} onClick={() => setPresenting((now) => !now)}>
            {presenting ? say('stopPresenting') : say('present')}
          </Button>
        </div>
      </header>

      {presenting && <p className="text-caption text-ink-secondary">{say('presenting')}</p>}

      {loading && shapes.props.children[1]}

      {failed && !board && (
        <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={() => { void readBoard(); void readEditors(groupId); }}>{say('retry')}</Button>} />
      )}

      {stale && board && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

      {board && (
        <div className={cx('flex flex-col gap-6', presenting && '[zoom:1.3]')}>
          <Headline overview={board.overview} backup={backup} onOpenBackup={mayOpenBackup ? () => navigate('/backup') : undefined} />
          <GroupBoard groups={board.groups} chosen={groupId} onChoose={setGroupId} big={presenting} backupOf={backup ? (groupIdOf) => backupOfGroup(backup, groupIdOf) : null} />

          {!presenting && (
            <>
              {editorsFailed && <InlineNotice tone="warning">{say('loadFailed')}</InlineNotice>}
              <EditorBoard
                rows={shown}
                sort={sort}
                onSort={(key) => setSort((current) => toggleSort(current, key))}
                groupId={groupId}
                groups={board.groups}
                onGroup={setGroupId}
                query={query}
                onQuery={setQuery}
                onOpen={openList}
                onNudge={setNudge}
                backup={backup}
              />
              <Exceptions exceptions={board.exceptions} onAct={act} />
            </>
          )}
        </div>
      )}

      <ClipListDialog list={list} clips={clips} loading={clipsLoading} failed={clipsFailed} onClose={() => setList(null)} onNudge={setNudge} />
      <NudgeDialog editor={nudge} sending={sending} refused={nudgeRefused} onClose={() => setNudge(null)} onSend={sendNudge} />
      <CallDialog person={call} onClose={() => setCall(null)} />
      <DeviceDialog row={device} onClose={() => setDevice(null)} />
    </div>
  );
}
