import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { groupService, healingCaseService } from '../../services/api';
import { Button, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, StatusPill, Tabs, TextArea, TextInput, absoluteTime, calendarDay, cx, relativeTime, useToast } from '../../ui';
import { Fact } from '../Fact';
import { Numbers, numbers } from '../Numbers';
import { ClipPlayer } from '../players/ClipPlayer';
import { useAnswer } from '../useAnswer';
import { keyOf, turnPage, useMeetings } from '../search/useClips';
import { refusalOf, say, saySearch } from './shared';
const STANDING = ['pending', 'verified', 'published', 'all'];
const PER_PAGE = 50;
const REFRESH_MS = 30000;
const FINDINGS = ['confirmed', 'partial', 'not_confirmed'];

const HEADERS = { case: say('columns.case'), person: say('columns.person'), group: say('columns.group'), healed: say('columns.healed'), standing: say('columns.standing'), action: say('columns.action') };
const number = 'tabular';

/** A case's columns: its code, who, the group, the day, the standing, and Open */
function columns({ open }) {
  return [
    {
      key: 'case',
      header: HEADERS.case,
      width: 'w-40',
      render: (one) => (
        <div className="flex flex-col">
          <span className="font-semibold text-ink">{one.case_id}</span>
          <span className="text-caption text-ink-secondary">{say('detail.recorded', { when: relativeTime(one.recorded_at) })}</span>
        </div>
      ),
    },
    {
      key: 'person',
      header: HEADERS.person,
      render: (one) => (
        <div className="flex min-w-40 flex-col">
          <span className="font-semibold text-ink">{one.person.name}</span>
          <span className="text-caption text-ink-secondary">{[one.person.age != null ? say('detail.years', { age: one.person.age }) : null, one.person.condition, one.person.region].filter(Boolean).join(' · ') || '—'}</span>
        </div>
      ),
    },
    {
      key: 'group',
      header: HEADERS.group,
      width: 'w-44',
      render: (one) => (
        one.group
          ? <div className="flex flex-col"><span className="text-ink">{one.group.group_code}</span><span className="text-caption text-ink-secondary">{one.group.name}</span></div>
          : <span className="text-caption text-ink-secondary">{say('noGroup')}</span>
      ),
    },
    { key: 'healed', header: HEADERS.healed, width: 'w-32', render: (one) => <span className={cx(number, 'whitespace-nowrap text-ink')}>{calendarDay(one.healing_date)}</span> },
    { key: 'standing', header: HEADERS.standing, width: 'w-32', render: (one) => <StatusPill tone={{ pending: 'warning', verified: 'primary', published: 'success' }[one.status] ?? 'neutral'}>{say(`standing.${one.status}`)}</StatusPill> },
    { key: 'action', header: HEADERS.action, width: 'w-24', align: 'end', render: (one) => <Button variant="secondary" size="sm" onClick={() => open(one)}>{HEADERS.action}</Button> },
  ];
}

/** Who may do what, as the server's routes say */
function useRoles() {
  const { isAdmin, isTeamLead, isGroupLeader } = useAuth();

  // Testimony is personal data: leaders alone read it, and the administrator alone confirms and
  // publishes (the server lets QA confirm a case too, though it lets them read none: a question for
  // the owner, D-28; the page gives the step to whoever may do both)
  return {
    record: isAdmin() || isTeamLead() || isGroupLeader(),
    review: isAdmin(),
    publish: isAdmin(),
    takeOut: isAdmin() || isGroupLeader(),
  };
}

/** The form of a case: who, what happened, when, the group, and the clips before and after by their codes */
function CaseForm({ id, initial, groups, mayChooseGroup, busy, refusal, onSave, onClose, saveLabel, title, lead }) {
  const [draft, setDraft] = useState(initial);

  const set = (key, value) => setDraft((now) => ({ ...now, [key]: value }));
  const text = (key, label, placeholder, props = {}, className = 'min-w-48 flex-1') => (
    <Field id={`${id}-${key}`} label={label} className={className}>
      {(input) => <TextInput {...input} {...props} value={draft[key]} placeholder={placeholder} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );
  const clean = (value) => (value.trim() === '' ? null : value.trim());

  const submit = (event) => {
    event.preventDefault();

    onSave({
      group_id: draft.group_id === '' ? null : Number(draft.group_id),
      person_name: draft.person_name.trim(),
      age: draft.age.trim() === '' ? null : Number(draft.age),
      condition: clean(draft.condition),
      region: clean(draft.region),
      healing_date: draft.healing_date === '' ? null : draft.healing_date,
      description: clean(draft.description),
      before_clip: clean(draft.before),
      after_clip: clean(draft.after),
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={title}>
      <p className="text-body text-ink-secondary">{lead}</p>

      <div className="flex flex-wrap items-end gap-3">
        {mayChooseGroup && (
          <Field id={`${id}-group`} label={say('form.group')} className="w-56">
            {(input) => (
              <Select {...input} value={draft.group_id} onChange={(e) => set('group_id', e.target.value)} options={[{ value: '', label: say('form.noGroupOption') }, ...groups.map((one) => ({ value: String(one.id), label: `${one.group_code} · ${one.name}` }))]} />
            )}
          </Field>
        )}
        {text('person_name', say('form.name'), '')}
        {text('age', say('form.age'), '', { inputMode: 'numeric' }, 'w-24 flex-none')}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {text('condition', say('form.condition'), '')}
        {text('region', say('form.region'), '')}
        {text('healing_date', say('form.healed'), '', { type: 'date' }, 'w-44 flex-none')}
      </div>
      <Field id={`${id}-description`} label={say('form.what')}>
        {(input) => <TextArea {...input} rows={4} value={draft.description} placeholder={say('form.whatPlaceholder')} onChange={(e) => set('description', e.target.value)} />}
      </Field>
      <div className="flex flex-wrap items-end gap-3">
        {text('before', say('form.before'), 'MED-5C4B3A21')}
        {text('after', say('form.after'), 'MED-5C4B3A21')}
      </div>

      {refusal && <InlineNotice tone="warning" role="alert">{refusal}</InlineNotice>}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="quiet" disabled={busy} onClick={onClose}>{say('form.cancel')}</Button>
        <Button type="submit" variant="primary" busy={busy} disabled={!draft.person_name.trim()}>{saveLabel}</Button>
      </div>
    </form>
  );
}

const emptyForm = { group_id: '', person_name: '', age: '', condition: '', region: '', healing_date: '', description: '', before: '', after: '' };
const formOf = (one) => ({ group_id: one.group ? String(one.group.id) : '', person_name: one.person.name ?? '', age: one.person.age == null ? '' : String(one.person.age), condition: one.person.condition ?? '', region: one.person.region ?? '', healing_date: one.healing_date ?? '', description: one.description ?? '', before: one.before?.media_id ?? '', after: one.after?.media_id ?? '' });

/** One case open: who, what happened, when, the clips to watch, the finding, and the steps the standing and the role allow */
function CaseDialog({ one, roles, groups, onClose, onStep, onTakenOut, onRefresh }) {
  // The dialog is keyed by its case (see the page), so each case starts with its own state: a reset in an effect would
  // land after the first render and could wipe a step taken in between
  const [form, setForm] = useState(null);
  const [finding, setFinding] = useState('confirmed');
  const [notes, setNotes] = useState(one?.verification?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [watching, setWatching] = useState(null);
  const toast = useToast();

  const take = async (doWhat, payload) => {
    setBusy(true);
    setRefusal(null);

    try {
      if (doWhat === 'review') {
        const result = await healingCaseService.review(one.id, { verification_status: finding, verification_notes: notes.trim() || undefined });
        toast.show(say('detail.reviewDone', { case: result.case.case_id, finding: say(`detail.findings.${finding}`) }), { tone: 'success' });
        setForm(null);
        onStep(result.case);
      } else if (doWhat === 'publish') {
        const result = await healingCaseService.publish(one.id);
        toast.show(say('detail.publishDone', { case: result.case.case_id }), { tone: 'success' });
        onStep(result.case);
      } else if (doWhat === 'save') {
        const result = await healingCaseService.update(one.id, payload);
        toast.show(say('form.savedEdit', { case: result.case.case_id }), { tone: 'success' });
        setForm(null);
        onStep(result.case);
      } else {
        await healingCaseService.remove(one.id);
        toast.show(say('detail.takeOutDone', { case: one.case_id }), { tone: 'success' });
        onTakenOut();
      }
    } catch (caught) {
      setRefusal(refusalOf(caught, say('detail.unreachable')));
      // A refusal is often because somebody got there first: the case is read again as it stands
      if (caught?.status != null && caught.status < 500) onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const actions = !one ? [] : form === 'review'
    ? [
      { label: say('detail.back'), variant: 'quiet', disabled: busy, onClick: () => { setForm(null); setRefusal(null); } },
      { label: say('detail.doReview'), variant: 'primary', busy, onClick: () => take('review') },
    ]
    : form === 'edit'
      ? []
      : form === 'takeOut'
        ? [
          { label: say('form.cancel'), variant: 'quiet', disabled: busy, onClick: () => setForm(null) },
          { label: say('detail.doTakeOut'), variant: 'danger', busy, onClick: () => take('takeOut') },
        ]
        : [
          ...(roles.record ? [{ label: say('detail.edit'), variant: 'secondary', onClick: () => setForm('edit') }] : []),
          ...(roles.takeOut && one.status !== 'published' ? [{ label: say('detail.takeOut'), variant: 'quiet', onClick: () => setForm('takeOut') }] : []),
          ...(roles.review && one.status !== 'published' ? [{ label: say('detail.review'), variant: 'secondary', onClick: () => { setNotes(one.verification?.notes ?? ''); setForm('review'); } }] : []),
          ...(roles.publish && one.status === 'verified' ? [{ label: say('detail.publish'), variant: 'primary', busy, onClick: () => take('publish') }] : []),
        ];

  return (
    <Dialog open={Boolean(one)} onClose={onClose} width="max-w-2xl" title={one ? `${one.case_id} · ${one.person.name}` : ''} actions={actions}>
      {one && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={{ pending: 'warning', verified: 'primary', published: 'success' }[one.status] ?? 'neutral'}>{say(`standing.${one.status}`)}</StatusPill>
            {one.status === 'published' && <span className="text-caption text-ink-secondary">{say('detail.publishedWhen', { when: relativeTime(one.published_at) })}</span>}
            {/* Editing stays for whoever records; the sentence says there is no step left beyond it */}
            {form === null && one.status === 'published' && <span className="text-caption text-ink-secondary">{say('detail.nothingToDo')}</span>}
          </div>

          {form === null && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                <Fact label={say('detail.who')}>
                  <span className="block">{one.person.name}</span>
                  <span className="block text-caption text-ink-secondary">{[one.person.age != null ? say('detail.years', { age: one.person.age }) : null, one.person.condition, one.person.region].filter(Boolean).join(' · ')}</span>
                </Fact>
                <Fact label={say('detail.what')}>{one.description || say('detail.nothingWritten')}</Fact>
                <Fact label={say('detail.when')}>{calendarDay(one.healing_date)}</Fact>
                <Fact label={say('detail.group')}>{one.group ? `${one.group.group_code} · ${one.group.name}` : say('noGroup')}</Fact>
                <Fact label={say('detail.meeting')}>{one.event.name}</Fact>
                <Fact label={say('detail.recordedAt')}><span title={absoluteTime(one.recorded_at)}>{relativeTime(one.recorded_at)}</span></Fact>
              </dl>

              {(['before', 'after']).map((which) => (
                <div key={which} className="flex flex-col gap-2">
                  <span className="text-label text-ink-secondary">{say(which === 'before' ? 'detail.before' : 'detail.after')}</span>
                  {one[which] ? (
                    <>
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="break-all text-body text-ink">{one[which].file}</span>
                        <span className="text-caption text-ink-secondary">{one[which].media_id}</span>
                        <Button variant="secondary" size="sm" onClick={() => setWatching(watching === which ? null : which)}>{say(watching === which ? 'detail.hide' : 'detail.watch')}</Button>
                      </span>
                      {watching === which && <ClipPlayer mediaId={one[which].media_id} reason="healing_case" />}
                    </>
                  ) : <span className="text-caption text-ink-secondary">{say('detail.noClip')}</span>}
                </div>
              ))}

              {one.verification && (
                <>
                  <Fact label={say('detail.finding')}>
                    <span className="block">{say(`detail.findings.${one.verification.finding}`)}</span>
                    <span className="block text-caption text-ink-secondary">{say('detail.foundBy', { name: one.verification.by?.name ?? '—', when: relativeTime(one.verification.at) })}</span>
                  </Fact>
                  <Fact label={say('detail.notes')}>{one.verification.notes || say('detail.nothingWritten')}</Fact>
                </>
              )}
            </>
          )}

          {form === 'review' && (
            <>
              <p className="text-body text-ink-secondary">{say('detail.reviewText')}</p>
              <Field id="healing-finding" label={say('detail.reviewFinding')}>
                {(input) => <Select {...input} value={finding} options={FINDINGS.map((value) => ({ value, label: say(`detail.findings.${value}`) }))} onChange={(e) => setFinding(e.target.value)} />}
              </Field>
              <Field id="healing-notes" label={say('detail.reviewNotes')}>
                {(input) => <TextArea {...input} rows={3} value={notes} placeholder={say('detail.reviewNotesPlaceholder')} onChange={(e) => setNotes(e.target.value)} />}
              </Field>
            </>
          )}

          {form === 'takeOut' && <p className="text-body text-ink-secondary">{say('detail.takeOutText')}</p>}

          {refusal && form !== 'edit' && <InlineNotice tone="warning" role="alert">{refusal}</InlineNotice>}
        </div>
      )}

      {form === 'edit' && one && (
        <CaseForm
          id="healing-edit"
          title={say('form.editTitle', { case: one.case_id })}
          lead={say('form.lead')}
          initial={formOf(one)}
          groups={groups}
          mayChooseGroup
          busy={busy}
          refusal={refusal}
          saveLabel={say('form.saveEdit')}
          onSave={(payload) => take('save', payload)}
          onClose={() => { setForm(null); setRefusal(null); }}
        />
      )}
    </Dialog>
  );
}

/**
 * The Healing cases page (08, section 11): a person's testimony, the clips that show it, and the
 * steps from recording to publication. The list is one meeting's cases by standing, the counts whole;
 * the address carries the meeting, the standing, the search, the group, the page and the case opened.
 *
 * The page it replaces showed *Verify* and *Publish* to everyone the server refuses (a leader of a
 * group, a coordinator), read the active meeting alone, asked a search on every keystroke, never
 * turned a page, carried whole clip rows with their paths, and offered no finding, no notes and no
 * way to record the clips. Testimony is personal data: leaders alone read it, as the server's own
 * rule says, and the confirming step is the administrator's, the only one who may read and confirm.
 */
export default function HealingCases() {
  const roles = useRoles();
  const [params, setParams] = useSearchParams();

  const { meetings, meetingsKnown, meetingsFailed, readMeetings, chosen, meetingOptions, chooseMeeting } = useMeetings({ runsTheMeeting: false, params, setParams });

  // Nothing is asked until the meeting is known; the ask changes with the list's part of the address alone
  const eventId = chosen?.id;
  const standing = STANDING.includes(params.get('status')) ? params.get('status') : 'all';
  const typedQ = params.get('q') ?? '';
  const groupId = params.get('group') ?? '';
  const [draft, setDraft] = useState(typedQ);

  useEffect(() => {
    setDraft(typedQ);
  }, [typedQ]);

  const key = keyOf(params, ['status', 'q', 'group', 'page', 'event']);
  const asked = useMemo(() => (eventId !== undefined ? {
    event_id: eventId,
    per_page: PER_PAGE,
    ...(standing !== 'all' ? { status: standing } : {}),
    ...(typedQ ? { q: typedQ } : {}),
    ...(groupId ? { group_id: Number(groupId) } : {}),
    ...(params.get('page') ? { page: Number(params.get('page')) } : {}),
  } : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    , [key, eventId]);
  const load = useCallback(() => (asked ? healingCaseService.list(asked) : new Promise(() => {})), [asked]);
  const { answer, loading, failed, read } = useAnswer(load);

  const loadGroups = useCallback(() => (eventId !== undefined ? groupService.getAll({ event_id: eventId }) : new Promise(() => {})), [eventId]);
  const { answer: groupsAnswer } = useAnswer(loadGroups);
  const groups = useMemo(() => (Array.isArray(groupsAnswer?.data) ? groupsAnswer.data : Array.isArray(groupsAnswer) ? groupsAnswer : []), [groupsAnswer]);

  // Read again every half minute, and whenever the page is come back to: cases are recorded and reviewed all day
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

  // The case opened, named in the address (`?case=`); its facts are read by its id
  const caseId = params.get('case');
  const loadCase = useCallback(() => (caseId ? healingCaseService.getOne(caseId) : new Promise(() => {})), [caseId]);
  const { answer: oneAnswer, failed: oneFailed, read: readOne } = useAnswer(loadCase);
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    setCurrent(oneAnswer?.case ?? null);
  }, [oneAnswer]);

  const openCase = (one) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    next.set('case', String(one.id));

    return next;
  });
  const closeCase = () => setParams((prev) => {
    const next = new URLSearchParams(prev);

    next.delete('case');

    return next;
  });
  const afterStep = (updated) => {
    setCurrent(updated);
    void read({ quiet: true });
  };
  const refreshOne = () => { void readOne({ quiet: true }); };

  // Recording a case: its own dialog, closed without a trace of the address
  const [recording, setRecording] = useState(false);
  const [busyRecord, setBusyRecord] = useState(false);
  const [recordRefusal, setRecordRefusal] = useState(null);
  const toast = useToast();

  const record = async (payload) => {
    setBusyRecord(true);
    setRecordRefusal(null);

    try {
      const result = await healingCaseService.create({ ...payload, event_id: eventId });
      toast.show(say('form.saved', { case: result.case.case_id }), { tone: 'success' });
      setRecording(false);
      void read({ quiet: true });
    } catch (caught) {
      setRecordRefusal(refusalOf(caught, say('detail.unreachable')));
    } finally {
      setBusyRecord(false);
    }
  };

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
    next.delete('group');
    next.delete('page');

    return next;
  });

  const choose = (one) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (one === 'all') next.delete('status');
    else next.set('status', one);
    next.delete('page');

    return next;
  });

  const chooseGroup = (value) => setParams((prev) => {
    const next = new URLSearchParams(prev);

    if (value === '') next.delete('group');
    else next.set('group', value);
    next.delete('page');

    return next;
  });

  const rows = answer?.cases ?? [];
  const page = Number(answer?.page ?? 1);
  const counts = answer?.counts;
  const countItems = counts ? numbers([
    [say('count.all'), counts.all],
    [say('count.pending'), counts.pending, undefined, counts.pending > 0 ? 'warning' : undefined],
    [say('count.verified'), counts.verified],
    [say('count.published'), counts.published],
  ]) : [];
  const table = useMemo(() => columns({ open: openCase }), []);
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
            <Field id="healing-meeting" label={saySearch('meeting.label')} className="w-56">
              {(input) => <Select {...input} value={String(chosen?.id)} options={meetingOptions} onChange={(e) => chooseMeeting(e.target.value)} />}
            </Field>
            <form onSubmit={find} className="flex flex-1 flex-wrap items-end gap-2" role="search" aria-label={say('title')}>
              <Field id="healing-q" label={say('card.find.label')} className="min-w-56 flex-1">
                {(input) => <TextInput {...input} type="search" value={draft} placeholder={say('card.find.placeholder')} onChange={(e) => setDraft(e.target.value)} />}
              </Field>
              <Button type="submit" variant="secondary">{say('card.search')}</Button>
            </form>
            <Field id="healing-group" label={say('card.group.label')} className="w-56">
              {(input) => <Select {...input} value={groupId} onChange={(e) => chooseGroup(e.target.value)} options={[{ value: '', label: say('card.group.any') }, ...groups.map((one) => ({ value: String(one.id), label: `${one.group_code} · ${one.name}` }))]} />}
            </Field>
            {(typedQ || groupId) && <Button type="button" variant="quiet" onClick={clear}>{say('card.clear')}</Button>}
            {roles.record && <div className="ml-auto"><Button variant="primary" onClick={() => { setRecordRefusal(null); setRecording(true); }}>{say('record')}</Button></div>}
          </div>

          {counts && <Numbers label={say('numbers')} items={countItems} />}

          <Tabs
            id="healing-standing"
            aria-label={say('tabs.label')}
            value={standing}
            onChange={choose}
            tabs={STANDING.map((one) => ({ key: one, label: say(`tabs.${one}`), count: counts ? counts[one] : undefined }))}
          />

          {failed && <InlineNotice tone="danger" role="alert" action={<Button variant="secondary" onClick={readAgain}>{saySearch('retry')}</Button>}>{say('loadFailed')}</InlineNotice>}
          {loading && <Loading><Skeleton kind="card" /></Loading>}

          {answer && (
            <>
              <DataTable columns={table} rows={rows} rowKey={(row) => String(row.id)} caption={say('title')} pageSize={PER_PAGE} empty={<EmptyState title={say('results.empty')} />} />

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

      {caseId && oneFailed && (
        <InlineNotice tone="warning" role="alert" action={<Button variant="quiet" onClick={closeCase}>{say('detail.close')}</Button>}>{say('caseNone')}</InlineNotice>
      )}

      {/* Keyed by the case: another case opens the dialog afresh, its form closed and its notes its own, with nothing to reset after the first render */}
      <CaseDialog key={current?.id} one={current} roles={roles} groups={groups} onClose={closeCase} onStep={afterStep} onTakenOut={closeCase} onRefresh={refreshOne} />

      <Dialog
        open={recording}
        onClose={() => { setRecording(false); setRecordRefusal(null); }}
        width="max-w-2xl"
        title={say('form.recordTitle')}
        actions={[]}
      >
        {recording && (
          <CaseForm
            id="healing-record"
            title={say('form.recordTitle')}
            lead={say('form.lead')}
            initial={emptyForm}
            groups={groups}
            mayChooseGroup
            busy={busyRecord}
            refusal={recordRefusal}
            saveLabel={say('form.save')}
            onSave={record}
            onClose={() => { setRecording(false); setRecordRefusal(null); }}
          />
        )}
      </Dialog>
    </div>
  );
}
