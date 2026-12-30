import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { eventService, mediaService } from '../../services/api';
import { Button, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, TextInput, absoluteTime, calendarDay, relativeTime } from '../../ui';
import search from '../../messages/search';
import { useAnswer } from '../useAnswer';
import { ClipDialog } from './ClipDialog';
import { say } from './shared';

const PER_PAGE = 50;
/** What a search is made of, as the address carries it: the first four on the card, the rest behind *More filters* */
const FIELDS = ['q', 'condition', 'region', 'issue', 'age', 'camera', 'card', 'editor', 'group', 'type', 'from', 'to'];
const MORE = FIELDS.slice(4);
/** The address's names for what the server asks (MediaController::search) */
const ASKED = { q: 'q', condition: 'condition', region: 'region', issue: 'issue', age: 'age', camera: 'camera_number', card: 'card', editor: 'editor', group: 'group', type: 'issue_type', from: 'date_from', to: 'date_to', page: 'page' };
const joined = (parts) => parts.filter((one) => one != null && one !== '').join(' · ') || '—';

/** What the server is asked, from the search part of the address (never from `clip`, which is the clip opened) */
const askOf = (params, eventId) => {
  const out = { per_page: PER_PAGE };

  if (eventId != null) out.event_id = eventId;

  for (const [key, name] of Object.entries(ASKED)) {
    if (params.get(key)) out[name] = params.get(key);
  }

  return out;
};

/** The search part of the address as one string, so that the ask changes only when the search does */
const keyOf = (params) => [...FIELDS, 'page', 'event'].map((key) => `${key}=${params.get(key) ?? ''}`).join('&');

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

  const loadMeetings = useCallback(() => eventService.getAll({ per_page: 50 }), []);
  const { answer: meetingsAnswer, failed: meetingsFailed, read: readMeetings } = useAnswer(loadMeetings);
  const meetings = meetingsAnswer?.data ?? [];

  // The meeting searched: the one named in the address, else the one in progress, else the newest; whoever runs the meeting may ask for every meeting's
  const every = runsTheMeeting && params.get('event') === 'every';
  const chosen = meetings.find((one) => String(one.id) === params.get('event')) ?? (every ? null : meetings.find((one) => one.status === 'active') ?? meetings[0] ?? null);
  const meetingOptions = [...(runsTheMeeting ? [{ value: 'every', label: say('meeting.every') }] : []), ...meetings.map((one) => ({ value: String(one.id), label: `${one.name} · ${calendarDay(one.start_date)}` }))];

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
  const key = keyOf(params);
  const asked = useMemo(() => (eventId !== undefined ? askOf(params, eventId) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    , [key, eventId]);
  const load = useCallback(() => (asked ? mediaService.search(asked) : new Promise(() => {})), [asked]);
  const { answer, loading, failed, read } = useAnswer(load);

  // The clip opened, read by its code for its facts as they stand
  const code = params.get('clip');
  const loadClip = useCallback(() => (code ? mediaService.getOne(code) : new Promise(() => {})), [code]);
  const { answer: clipAnswer, failed: clipFailed } = useAnswer(loadClip);
  const [clip, setClip] = useState(null);

  useEffect(() => {
    setClip(clipAnswer?.clip ?? null);
  }, [clipAnswer]);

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

  const chooseMeeting = (value) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (value === String(chosen?.id)) next.delete('event');
    else next.set('event', value);
    next.delete('page');

    return next;
  });

  const turn = (to) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (to > 1) next.set('page', String(to));
    else next.delete('page');

    return next;
  });

  const openClip = (row) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.set('clip', row.media_id);

    return next;
  });

  const closeClip = () => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('clip');

    return next;
  });

  const rows = answer?.clips ?? [];
  const page = Number(answer?.page ?? 1);
  const set = (key, value) => setDraft((now) => ({ ...now, [key]: value }));
  const text = (key, label, placeholder, props = {}) => (
    <Field id={`search-${key}`} label={label} className={key === 'q' ? 'min-w-48 flex-1' : 'min-w-36 flex-1'}>
      {(input) => <TextInput {...input} {...props} value={draft[key]} placeholder={placeholder} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );

  const pills = (row) => (
    <span className="flex flex-wrap gap-1.5">
      {row.watching !== 'ready' && <StatusPill tone={row.watching === 'removed' ? 'danger' : 'neutral'}>{say(`watching.${row.watching}`)}</StatusPill>}
      {row.issues.open > 0 && <StatusPill tone="warning">{say(row.issues.open === 1 ? 'standingPill.issuesOne' : 'standingPill.issues', { count: row.issues.open })}</StatusPill>}
      {row.flagged && <StatusPill tone="warning">{say('standingPill.flagged')}</StatusPill>}
      {!row.named && <StatusPill tone="neutral">{say('standingPill.toName')}</StatusPill>}
    </span>
  );

  const columns = [
    {
      key: 'clip', header: say('columns.clip'),
      render: (row) => (
        <>
          <span className="block max-w-[18rem] truncate font-medium text-ink" title={row.file}>{row.file}</span>
          <span className="block text-caption text-ink-secondary">{joined([row.media_id, row.clip_tag])}</span>
          <span className="block whitespace-nowrap text-caption text-ink-secondary">{joined([row.editor?.name, row.group?.group_code])}</span>
        </>
      ),
    },
    {
      key: 'person', header: say('columns.person'),
      render: (row) => (row.person ? (
        <>
          <span className="block whitespace-nowrap text-ink">{row.person.full_name || '—'}</span>
          <span className="block whitespace-nowrap text-caption text-ink-secondary">{joined([row.person.age, row.person.condition, row.person.region])}</span>
        </>
      ) : <span className="text-caption text-ink-secondary">{say('results.person')}</span>),
    },
    { key: 'where', header: say('columns.where'), render: (row) => <span className="whitespace-nowrap text-ink">{joined([row.camera_number, row.card])}</span> },
    { key: 'broughtIn', header: say('columns.broughtIn'), render: (row) => <span className="whitespace-nowrap text-ink" title={absoluteTime(row.brought_in)}>{relativeTime(row.brought_in)}</span> },
    { key: 'standing', header: say('columns.standing'), render: pills },
    { key: 'action', header: say('columns.action'), align: 'end', render: (row) => <Button size="sm" variant="quiet" onClick={() => openClip(row)}>{say('columns.action')}</Button> },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {meetingsFailed && <InlineNotice tone="danger" action={<Button variant="quiet" onClick={() => void readMeetings()}>{say('retry')}</Button>}>{say('meetingsFailed')}</InlineNotice>}

      {meetingsAnswer && meetings.length === 0 && <EmptyState title={say('noMeeting.title')}>{say('noMeeting.text')}</EmptyState>}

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
                    <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => turn(page - 1)}>{say('results.previous')}</Button>
                    <Button variant="secondary" size="sm" disabled={page >= answer.pages} onClick={() => turn(page + 1)}>{say('results.next')}</Button>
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

      <ClipDialog clip={clip} mayDownload={runsTheMeeting} onClip={setClip} onClose={closeClip} />
    </div>
  );
}
