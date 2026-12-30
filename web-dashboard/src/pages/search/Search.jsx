import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { mediaService } from '../../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, TextInput } from '../../ui';
import search from '../../messages/search';
import { useAnswer } from '../useAnswer';
import { clipColumns } from './cells';
import { ClipDialog } from './ClipDialog';
import { askOf, keyOf, turnPage, useMeetings, useOpenedClip } from './useClips';
import { say } from './shared';

const PER_PAGE = 50;
/** What a search is made of, as the address carries it: the first four on the card, the rest behind *More filters* */
const FIELDS = ['q', 'condition', 'region', 'issue', 'age', 'camera', 'card', 'editor', 'group', 'type', 'from', 'to'];
const MORE = FIELDS.slice(4);
/** The address's names for what the server asks (MediaController::search) */
const ASKED = { q: 'q', condition: 'condition', region: 'region', issue: 'issue', age: 'age', camera: 'camera_number', card: 'card', editor: 'editor', group: 'group', type: 'issue_type', from: 'date_from', to: 'date_to', page: 'page' };
const HEADERS = { clip: say('columns.clip'), person: say('columns.person'), where: say('columns.where'), broughtIn: say('columns.broughtIn'), standing: say('columns.standing'), action: say('columns.action') };

/**
 * Search and playback (08, section 11): finding clips by whom they are about, by their code, the
 * camera, the card, the editor or the group, and by what is wrong with them; each opened to be
 * watched, reported, flagged or taken out. The address carries the search, so that it can be kept
 * and shared, and `?clip=` opens one clip: Quality control's rows and a notice come this way.
 *
 * The page it replaces sent a group leader's search into a server error, showed *No Backup* and an
 * offline mark on every row (its answer never carried either), never turned a page (Next read the
 * filters from before), ignored the age asked for, and offered no way to report an issue.
 */
export default function Search() {
  const { isAdmin, isTeamLead } = useAuth();
  const runsTheMeeting = isAdmin() || isTeamLead();
  const [params, setParams] = useSearchParams();

  const { meetings, meetingsKnown, meetingsFailed, readMeetings, every, chosen, meetingOptions, chooseMeeting } = useMeetings({ runsTheMeeting, params, setParams });

  // The draft is what is typed; the address is what is asked, once Search is pressed
  const typed = FIELDS.map((key) => params.get(key) ?? '').join('\u0001');
  const [draft, setDraft] = useState(() => Object.fromEntries(FIELDS.map((key) => [key, params.get(key) ?? ''])));
  const [more, setMore] = useState(() => MORE.some((key) => params.get(key)));

  useEffect(() => {
    setDraft(Object.fromEntries(FIELDS.map((key) => [key, params.get(key) ?? ''])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  // Nothing is asked until the meeting is known; the ask changes with the search, not with the clip opened
  const eventId = every ? null : chosen?.id ?? undefined;
  const key = keyOf(params, [...FIELDS, 'page', 'event']);
  const asked = useMemo(() => (eventId !== undefined ? askOf(params, ASKED, { eventId, perPage: PER_PAGE }) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    , [key, eventId]);
  const load = useCallback(() => (asked ? mediaService.search(asked) : new Promise(() => {})), [asked]);
  const { answer, loading, failed, read } = useAnswer(load);

  const { clip, setClip, clipFailed, openClip, closeClip } = useOpenedClip(params, setParams);

  const searchIt = (event) => {
    event.preventDefault();
    const next = new URLSearchParams();

    for (const key of FIELDS) {
      if (draft[key].trim()) next.set(key, draft[key].trim());
    }

    if (params.get('event')) next.set('event', params.get('event'));
    setParams(next);
  };

  const clear = () => {
    setDraft(Object.fromEntries(FIELDS.map((key) => [key, ''])));
    setMore(false);
    setParams((prev) => {
      const next = new URLSearchParams();

      if (prev.get('event')) next.set('event', prev.get('event'));

      return next;
    });
  };

  const set = (key, value) => setDraft((now) => ({ ...now, [key]: value }));
  const text = (key, label, placeholder, props = {}) => (
    <Field id={`search-${key}`} label={label} className={key === 'q' ? 'min-w-48 flex-1' : 'min-w-36 flex-1'}>
      {(input) => <TextInput {...input} {...props} value={draft[key]} placeholder={placeholder} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );

  const rows = answer?.clips ?? [];
  const page = Number(answer?.page ?? 1);
  const columns = clipColumns({ headers: HEADERS, open: openClip });

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger" action={<Button variant="quiet" onClick={() => void readMeetings()}>{say('retry')}</Button>}>{say('meetingsFailed')}</InlineNotice>}

      {meetingsKnown && meetings.length === 0 && <EmptyState title={say('noMeeting.title')}>{say('noMeeting.text')}</EmptyState>}

      {meetings.length > 0 && (
        <>
          <form onSubmit={searchIt} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4" role="search" aria-label={say('title')}>
            <div className="flex flex-wrap items-end gap-3">
              <Field id="search-meeting" label={say('meeting.label')} className="w-56">
                {(input) => <Select {...input} value={every ? 'every' : String(chosen?.id)} options={meetingOptions} onChange={(e) => chooseMeeting(e.target.value)} />}
              </Field>
              {text('q', say('card.find.label'), say('card.find.placeholder'), { type: 'search' })}
              {text('condition', say('card.condition.label'), say('card.condition.placeholder'))}
              {text('region', say('card.region.label'), say('card.region.placeholder'))}
              <Field id="search-issue" label={say('card.issue.label')} className="min-w-44 max-w-sm flex-1">
                {(input) => (
                  <Select {...input} value={draft.issue} options={[{ value: '', label: say('card.issue.any') }, { value: 'any', label: say('card.issue.withOne') }, { value: 'open', label: say('card.issue.standing') }]} onChange={(e) => set('issue', e.target.value)} />
                )}
              </Field>
            </div>

            {more && (
              <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
                {text('age', say('card.age.label'), say('card.age.placeholder'), { inputMode: 'numeric' })}
                {text('camera', say('card.camera.label'), say('card.camera.placeholder'), { inputMode: 'numeric' })}
                {text('card', say('card.card.label'), say('card.card.placeholder'))}
                {text('editor', say('card.editor.label'), say('card.editor.placeholder'))}
                {text('group', say('card.group.label'), say('card.group.placeholder'))}
                <Field id="search-type" label={say('card.type.label')} className="w-48">
                  {(input) => <Select {...input} value={draft.type} options={[{ value: '', label: say('card.type.any') }, ...Object.entries(search.types).map(([value, label]) => ({ value, label }))]} onChange={(e) => set('type', e.target.value)} />}
                </Field>
                {text('from', say('card.from.label'), '', { type: 'date' })}
                {text('to', say('card.to.label'), '', { type: 'date' })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <Button type="button" variant="quiet" size="sm" aria-expanded={more} onClick={() => setMore((now) => !now)}>{say(more ? 'card.less' : 'card.more')}</Button>
              <span className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="quiet" onClick={clear}>{say('card.clear')}</Button>
                <Button type="submit" variant="primary" busy={loading}>{say('card.search')}</Button>
              </span>
            </div>
          </form>

          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={() => void read()}>{say('retry')}</Button>}>{say('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <>
              <p className="text-body text-ink-secondary">{say(answer.total === 1 ? 'results.countOne' : 'results.count', { count: answer.total })}</p>
              <DataTable columns={columns} rows={rows} rowKey={(row) => row.media_id} caption={say('results.caption')} pageSize={PER_PAGE} empty={<EmptyState title={say('results.empty')} />} />
              {answer.pages > 1 && (
                <footer className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-caption text-ink-secondary">{say('results.page', { page, pages: answer.pages })}</p>
                  <span className="flex gap-2">
                    <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => turnPage(setParams, page - 1)}>{say('results.previous')}</Button>
                    <Button variant="secondary" size="sm" disabled={page >= answer.pages} onClick={() => turnPage(setParams, page + 1)}>{say('results.next')}</Button>
                  </span>
                </footer>
              )}
            </>
          )}
        </>
      )}

      {clipFailed && (
        <InlineNotice tone="warning" role="alert" action={<Button variant="quiet" onClick={closeClip}>{say('clip.close')}</Button>}>{say('clipNone')}</InlineNotice>
      )}

      {/* Keyed by the clip: another clip opens the dialog afresh, with nothing to reset after the first render */}
      <ClipDialog key={clip?.media_id} clip={clip} mayDownload={runsTheMeeting} onClip={setClip} onClose={closeClip} />
    </div>
  );
}
