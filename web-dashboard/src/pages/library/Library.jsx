import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { mediaService } from '../../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, Tabs, TextInput, absoluteTime } from '../../ui';
import library from '../../messages/library';
import search from '../../messages/search';
import { words } from '../../messages';
import { Numbers, numbers } from '../Numbers';
import { useAnswer } from '../useAnswer';
import { clipColumns } from '../search/cells';
import { ClipDialog } from '../search/ClipDialog';
import { askOf, keyOf, turnPage, useMeetings, useOpenedClip } from '../search/useClips';

const say = words(library);
const saySearch = words(search);
const PER_PAGE = 50;
const REFRESH_MS = 30000;

/** Each standing as the server is asked for it (MediaController::search) */
const STANDING = {
  all: {}, named: { named: '1' }, to_name: { named: '0' }, on_server: { on_server: '1' }, backed_up: { backed_up: '1' },
  open_issue: { issue: 'open' }, flagged: { flagged: '1' }, removed: { removed: '1' },
};
/** Each standing's word, as the words name it (the server's names are the snake case of these) */
const WORD = { all: 'all', named: 'named', to_name: 'toName', on_server: 'onServer', backed_up: 'backedUp', open_issue: 'openIssue', flagged: 'flagged', removed: 'removed' };
const HEADERS = { clip: saySearch('columns.clip'), person: saySearch('columns.person'), where: saySearch('columns.where'), broughtIn: saySearch('columns.broughtIn'), standing: saySearch('columns.standing'), action: saySearch('columns.action') };

/**
 * The Media library (08, section 11): the meeting's clips by where they stand. The numbers count
 * each standing, whole, as the server counts them; a tab shows each list; a clip opened is the
 * clip of Search and playback, watched, reported, flagged or taken out the same way. The address
 * carries the meeting, the standing and the page.
 *
 * The page it replaces was a second search over the same route under another name, with a status
 * of the first agent's making (indexed, synced, backed up) that this server never writes, and it
 * read the old answer whole: after 30 December 2026's rebuilding of the search it showed nothing.
 */
export default function Library() {
  const { isAdmin, isTeamLead } = useAuth();
  const runsTheMeeting = isAdmin() || isTeamLead();
  const [params, setParams] = useSearchParams();

  const { meetings, meetingsKnown, meetingsFailed, readMeetings, every, chosen, meetingOptions, chooseMeeting } = useMeetings({ runsTheMeeting, params, setParams });

  // The draft is what is typed; the address is what is asked
  const typedQ = params.get('q') ?? '';
  const [draft, setDraft] = useState(typedQ);

  useEffect(() => {
    setDraft(typedQ);
  }, [typedQ]);

  const standing = STANDING[params.get('standing')] ? params.get('standing') : 'all';

  // Nothing is asked until the meeting is known; the ask changes with the address's search alone, never with the clip opened
  const eventId = every ? null : chosen?.id ?? undefined;
  const key = keyOf(params, ['q', 'standing', 'page', 'event']);
  const asked = useMemo(() => (eventId !== undefined
    ? { ...askOf(params, { q: 'q', page: 'page' }, { eventId, perPage: PER_PAGE }), ...STANDING[standing] }
    : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    , [key, eventId]);
  const load = useCallback(() => (asked ? mediaService.search(asked) : new Promise(() => {})), [asked]);
  const { answer, loading, failed, read } = useAnswer(load);

  // Read again every half minute, and whenever the page is come back to: the library changes as clips come in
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

  const { clip, setClip, clipFailed, openClip, closeClip } = useOpenedClip(params, setParams);

  const find = (event) => {
    event.preventDefault();
    setParams((prev) => {
      const next = new URLSearchParams(prev);

      if (draft.trim()) next.set('q', draft.trim());
      else next.delete('q');
      next.delete('page');

      return next;
    });
  };

  const clear = () => setParams((prev) => {
    const next = new URLSearchParams(prev);

    next.delete('q');
    next.delete('page');

    return next;
  });

  const choose = (one) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (one === 'all') next.delete('standing');
    else next.set('standing', one);
    next.delete('page');

    return next;
  });

  const rows = answer?.clips ?? [];
  const page = Number(answer?.page ?? 1);
  const counts = answer?.counts;
  const countItems = counts ? numbers([
    [say('count.all'), counts.all],
    [say('count.named'), counts.named],
    [say('count.onServer'), counts.on_server],
    [say('count.backedUp'), counts.backed_up],
    [say('count.openIssue'), counts.open_issue, undefined, counts.open_issue > 0 ? 'warning' : undefined],
    [say('count.flagged'), counts.flagged],
    [say('count.toName'), counts.to_name, undefined, counts.to_name > 0 ? 'warning' : undefined],
    [say('count.removed'), counts.removed],
  ]) : [];
  const columns = clipColumns({ headers: HEADERS, open: openClip });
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
            <Field id="library-meeting" label={saySearch('meeting.label')} className="w-56">
              {(input) => <Select {...input} value={every ? 'every' : String(chosen?.id)} options={meetingOptions} onChange={(e) => chooseMeeting(e.target.value)} />}
            </Field>
            <form onSubmit={find} className="flex min-w-64 flex-1 items-end gap-2" role="search" aria-label={say('title')}>
              <Field id="library-q" label={say('find.label')} className="flex-1">
                {(input) => <TextInput {...input} type="search" value={draft} placeholder={say('find.placeholder')} onChange={(e) => setDraft(e.target.value)} />}
              </Field>
              <Button type="submit" variant="secondary">{saySearch('card.search')}</Button>
              {typedQ && <Button type="button" variant="quiet" onClick={clear}>{say('clear')}</Button>}
            </form>
          </div>

          {counts && (
            <Numbers label={say('numbers')} items={countItems} />
          )}

          <Tabs
            id="library-standing"
            aria-label={say('tabs.label')}
            value={standing}
            onChange={choose}
            tabs={Object.keys(STANDING).map((one) => ({ key: one, label: say(`tabs.${WORD[one]}`), count: counts ? counts[one] : undefined }))}
          />

          {standing === 'removed' && <InlineNotice tone="primary">{say('removedNote')}</InlineNotice>}
          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{saySearch('retry')}</Button>}>{saySearch('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <>
              <DataTable columns={columns} rows={rows} rowKey={(row) => row.media_id} caption={say('title')} pageSize={PER_PAGE} empty={<EmptyState title={say('empty')} />} />

              {/* The button stays on the left: the kit's toasts sit at the bottom right and must not cover a control */}
              <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <p className="text-caption text-ink-secondary">{say('trueAt', { when: absoluteTime(answer.generated_at) })}</p>
                  <Button variant="quiet" size="sm" onClick={readAgain}>{say('readAgain')}</Button>
                </div>
                <p className="text-caption text-ink-secondary">{say('live')}</p>
              </footer>

              {answer.pages > 1 && (
                <footer className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-caption text-ink-secondary">{say('page', { page, pages: answer.pages })}</p>
                  <span className="flex gap-2">
                    <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => turnPage(setParams, page - 1)}>{say('previous')}</Button>
                    <Button variant="secondary" size="sm" disabled={page >= answer.pages} onClick={() => turnPage(setParams, page + 1)}>{say('next')}</Button>
                  </span>
                </footer>
              )}
            </>
          )}
        </>
      )}

      {clipFailed && (
        <InlineNotice tone="warning" role="alert" action={<Button variant="quiet" onClick={closeClip}>{saySearch('clip.close')}</Button>}>{saySearch('clipNone')}</InlineNotice>
      )}

      {/* Keyed by the clip: another clip opens the dialog afresh, with nothing to reset after the first render */}
      <ClipDialog key={clip?.media_id} clip={clip} mayDownload={runsTheMeeting} onClip={setClip} onClose={closeClip} />
    </div>
  );
}
