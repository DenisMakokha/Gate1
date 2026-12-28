import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Download, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { words } from '../../messages';
import closeoutWords from '../../messages/closeout';
import { REFRESH_MS, closeoutService, mayKeep, rowsOfGroup } from '../../services/closeout';
import { oversightService } from '../../services/oversight';
import { Banner, Button, EmptyState, InlineNotice, Loading, Skeleton, Timestamp, useToast } from '../../ui';
import { CloseDialog, EditorTable, ExemptDialog, GroupSelect, Headline, KeepDialog } from './parts';

const say = words(closeoutWords);

/** The groups of the board's rows, as one list, in the server's order */
const groupsOfBoard = (rows) => {
  const seen = new Map();

  for (const row of rows) (row.group_ids ?? []).forEach((id, at) => { if (!seen.has(id)) seen.set(id, { id, name: row.groups?.[at] ?? `Group ${id}` }); });

  return [...seen.values()];
};

/**
 * The close-out of the meeting (docs/upgrade/05-oversight.md, section 6): who has not finished,
 * and whether the meeting may close. Read again every ten seconds while it is on screen; the
 * time it was true is shown. Nothing is uploaded by this page: it starts the close-out, signs
 * the editors who are ready, exempts an editor with a reason, keeps clips without a name
 * (an administrator, with a reason for each), and closes the meeting.
 */
export default function Closeout() {
  const { activeEvent, user, loading: signingIn } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const eventId = activeEvent?.id ?? null;

  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [groupId, setGroupId] = useState(null);
  const [busy, setBusy] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exempt, setExempt] = useState(null);
  const [reason, setReason] = useState('');
  const [exemptRefused, setExemptRefused] = useState('');
  const [closing, setClosing] = useState(false);
  const [closeRefused, setCloseRefused] = useState('');
  // Keeping clips without a name (05, section 6): the editor, their clips still to name, the choice, the reason, and what the server answered
  const [keep, setKeep] = useState(null);
  const [keepClips, setKeepClips] = useState([]);
  const [keepClipsLoading, setKeepClipsLoading] = useState(false);
  const [keepClipsFailed, setKeepClipsFailed] = useState(false);
  const [keepChosen, setKeepChosen] = useState(new Set());
  const [keepReason, setKeepReason] = useState('');
  const [keepRefused, setKeepRefused] = useState('');
  const [keepOutcome, setKeepOutcome] = useState(null);
  const reading = useRef(false);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (eventId == null || reading.current) return;

    reading.current = true;

    try {
      setBoard(await closeoutService.board(eventId));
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

  // Read at once, then again every ten seconds while the page is on screen; a tab in the background asks nothing
  useEffect(() => {
    if (eventId == null) {
      setLoading(false);

      return undefined;
    }

    void read();

    const again = () => {
      if (document.visibilityState === 'hidden') return;

      void read({ quiet: true });
    };
    const timer = setInterval(again, REFRESH_MS);

    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read, eventId]);

  // What the server says when it refuses a step, in its own key
  const refusal = (error) => {
    const key = `refused.${error?.error}`;
    const count = error?.count ?? error?.message?.match(/\d+/)?.[0];

    return say(key, { count }) === key ? (error?.message ?? say('refused.reason')) : say(key, { count });
  };

  /** One step: the server answers with the board as it stands after it. */
  const act = async (name, work, done) => {
    setBusy(name);

    try {
      const answer = await work();

      if (answer?.event) setBoard(answer);
      setFailed(false);
      if (done) toast.show(done(answer), { tone: 'success' });
    } catch (error) {
      toast.show(refusal(error), { tone: 'warning' });
      throw error;
    } finally {
      setBusy(null);
    }
  };

  const rows = rowsOfGroup(board?.editors, groupId);
  const groups = groupsOfBoard(board?.editors ?? []);
  const readyInScope = rows.filter((row) => row.may_sign).length;
  const administrator = Boolean(user?.roles?.includes('admin'));
  const shown = rows.map((row) => ({ ...row, may_keep: mayKeep(row, board, administrator) }));
  const keepingAllowed = Boolean(board?.event?.untagged_allowed);

  const start = () => act('start', () => closeoutService.start(eventId), () => say('done.started')).catch(() => undefined);

  const bulkSign = () => act('bulk', () => closeoutService.bulkSign(eventId, groupId), (answer) => (answer.signed === 1 ? say('done.signedOne', { name: rows.find((row) => row.may_sign)?.name ?? '' }) : say('done.signedMany', { count: answer.signed }))).catch(() => undefined);

  const sign = (row) => act(`sign:${row.user_id}`, () => closeoutService.signOff(row.signoff.id), () => say('done.signedOne', { name: row.name })).catch(() => undefined);

  const openExempt = (row) => {
    setReason('');
    setExemptRefused('');
    setExempt(row);
  };

  const sendExempt = async () => {
    try {
      await act('exempt', () => closeoutService.exempt(exempt.signoff.id, reason.trim()), () => say('done.exempted', { name: exempt.name }));
      setExempt(null);
    } catch (error) {
      setExemptRefused(refusal(error));
    }
  };

  const confirmClose = async () => {
    try {
      await act('finish', () => closeoutService.finish(eventId), () => say('done.closed', { name: activeEvent?.name ?? '' }));
      setClosing(false);
    } catch (error) {
      setCloseRefused(refusal(error));
    }
  };

  const openKeep = (row) => {
    setKeepClips([]);
    setKeepClipsLoading(false);
    setKeepClipsFailed(false);
    setKeepChosen(new Set());
    setKeepReason('');
    setKeepRefused('');
    setKeepOutcome(null);
    setKeep(row);
  };

  const closeKeep = () => {
    setKeep(null);
    setKeepOutcome(null);
  };

  // The editor's clips still to name, read when the dialog opens on a meeting that allows keeping them (and again once it is turned on)
  useEffect(() => {
    if (!keep || !keepingAllowed) return undefined;
    let live = true;

    setKeepClips([]);
    setKeepClipsLoading(true);
    setKeepClipsFailed(false);
    oversightService.clips(eventId, keep.user_id, 'undecided')
      .then((answer) => { if (live) setKeepClips(answer.clips ?? []); })
      .catch(() => { if (live) setKeepClipsFailed(true); })
      .finally(() => { if (live) setKeepClipsLoading(false); });

    return () => { live = false; };
  }, [eventId, keep, keepingAllowed]);

  /** The meeting's one switch, turned on for this close-out; the board's event is what the server says of it then. */
  const turnOnKeeping = async () => {
    setBusy('turn-on');

    try {
      const answer = await closeoutService.allowKeeping(eventId, true);

      setBoard((standing) => ({ ...standing, event: answer.event }));
      setKeepRefused('');
      toast.show(say('keep.turnedOn'), { tone: 'success' });
    } catch (error) {
      setKeepRefused(refusal(error));
    } finally {
      setBusy(null);
    }
  };

  const sendKeep = async () => {
    setBusy('send');

    try {
      const answer = await closeoutService.keep(eventId, [...keepChosen], keepReason.trim());
      const queued = answer.queued ?? [];
      const refused = answer.refused ?? [];

      setBoard(answer);
      setKeepRefused('');
      setKeepOutcome({ queued, refused });
      if (queued.length > 0) toast.show(queued.length === 1 ? say('keep.queuedOne') : say('keep.queuedMany', { count: queued.length }), { tone: 'success' });
    } catch (error) {
      setKeepRefused(refusal(error));
    } finally {
      setBusy(null);
    }
  };

  const exportRecord = async () => {
    setExporting(true);

    try {
      await closeoutService.exportCsv(eventId, board?.event?.code);
      toast.show(say('exported'), { tone: 'success' });
    } catch {
      toast.show(say('loadFailed'), { tone: 'warning' });
    } finally {
      setExporting(false);
    }
  };

  // The shapes of the board, while the sign-in itself is still being read
  const shapes = (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <h1 className="text-display text-ink">{say('title')}</h1>
      <Loading>
        <div className="flex flex-col gap-4">
          <Skeleton kind="card" />
          <Skeleton kind="card" className="h-72" />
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
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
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
              <Timestamp value={board.updated_at} live />
            </span>
          )}
          <Button variant="quiet" icon={RefreshCw} onClick={() => read({ quiet: true })}>{say('refresh')}</Button>
          {board && board.event.closeout_state !== 'not_started' && (
            <Button variant="secondary" icon={Download} busy={exporting} busyLabel={say('exporting')} onClick={exportRecord}>{say('export')}</Button>
          )}
        </div>
      </header>

      {loading && shapes.props.children[1]}

      {failed && !board && (
        <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={() => read()}>{say('retry')}</Button>} />
      )}

      {stale && board && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

      {board && (
        <div className="flex flex-col gap-6" aria-busy={busy !== null || undefined}>
          <Headline board={board} readyInScope={readyInScope} busy={busy} onStart={start} onBulkSign={bulkSign} onClose={() => { setCloseRefused(''); setClosing(true); }} />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <GroupSelect groups={groups} chosen={groupId} onChoose={setGroupId} />
          </div>

          <EditorTable rows={shown} onSign={sign} onExempt={openExempt} onKeep={openKeep} />
        </div>
      )}

      <ExemptDialog row={exempt} reason={reason} refused={exemptRefused} sending={busy === 'exempt'} onReason={setReason} onSend={sendExempt} onClose={() => setExempt(null)} />
      <KeepDialog
        row={keep}
        allowed={keepingAllowed}
        clips={keepClips}
        loading={keepClipsLoading}
        failed={keepClipsFailed}
        chosen={keepChosen}
        reason={keepReason}
        refused={keepRefused}
        outcome={keepOutcome}
        busy={busy === 'send' || busy === 'turn-on' ? busy : null}
        onChoose={(ids) => setKeepChosen(new Set(ids))}
        onToggle={(mediaId) => setKeepChosen((standing) => { const next = new Set(standing); if (next.has(mediaId)) next.delete(mediaId); else next.add(mediaId); return next; })}
        onReason={setKeepReason}
        onTurnOn={turnOnKeeping}
        onSend={sendKeep}
        onClose={closeKeep}
      />
      <CloseDialog open={closing} name={activeEvent?.name ?? ''} refused={closeRefused} sending={busy === 'finish'} onConfirm={confirmClose} onClose={() => setClosing(false)} />
    </div>
  );
}
