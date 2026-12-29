import React, { useEffect, useState } from 'react';
import { eventService } from '../../services/api';
import { Dialog, Field, InlineNotice, TextArea, TextInput } from '../../ui';
import { closeoutOf, dayOf, fieldError, isClosed, refusalOf, say } from './shared';

const close = (sending, setError, onClose) => () => {
  if (!sending) {
    setError(null);
    onClose();
  }
};

const cancel = (setError, onClose) => () => {
  setError(null);
  onClose();
};

/**
 * A meeting made or changed: its name, its days, where and what it is (03, the events routes).
 * The server keeps days, not hours. What is wrong is said here before the server is asked, and
 * what it refuses is said at the field.
 */
export function MeetingDialog({ open, meeting, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [where, setWhere] = useState('');
  const [about, setAbout] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState({});

  useEffect(() => {
    if (!open) return;

    setName(meeting?.name ?? '');
    setFirst(meeting?.start_date ? String(meeting.start_date).slice(0, 10) : '');
    setLast(meeting?.end_date ? String(meeting.end_date).slice(0, 10) : '');
    setWhere(meeting?.location ?? '');
    setAbout(meeting?.description ?? '');
    setError(null);
    setOwn({});
  }, [open, meeting]);

  const save = async () => {
    setError(null);

    const wrong = {};

    if (name.trim() === '') wrong.name = say('form.needName');
    if (first === '') wrong.first = say('form.needFirst');
    if (first !== '' && last !== '' && last < first) wrong.last = say('form.lastBeforeFirst');

    setOwn(wrong);

    if (Object.keys(wrong).length > 0) return;

    setSending(true);

    const body = { name: name.trim(), description: about.trim(), location: where.trim(), start_date: first, end_date: last || null };

    try {
      if (meeting) {
        await eventService.update(meeting.id, body);
      } else {
        await eventService.create(body);
      }

      onSaved(body.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      width="max-w-lg"
      title={meeting ? say('form.editTitle', { name: meeting.name }) : say('form.addTitle')}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say(meeting ? 'form.saveEdit' : 'form.save'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: save },
      ]}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <Field id="meeting-name" label={say('form.name')} error={own.name ?? fieldError(error, 'name')} forceError={error != null || own.name != null}>
            {(input) => <TextInput {...input} value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
          </Field>
          <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
            <Field id="meeting-first" label={say('form.firstDay')} error={own.first ?? fieldError(error, 'start_date')} forceError={error != null || own.first != null}>
              {(input) => <TextInput {...input} type="date" value={first} onChange={(e) => setFirst(e.target.value)} />}
            </Field>
            <Field id="meeting-last" label={say('form.lastDay')} help={say('form.lastDayHelp')} error={own.last ?? fieldError(error, 'end_date')} forceError={error != null || own.last != null}>
              {(input) => <TextInput {...input} type="date" value={last} onChange={(e) => setLast(e.target.value)} />}
            </Field>
          </div>
          <Field id="meeting-where" label={say('form.where')} help={say('form.whereHelp')} error={fieldError(error, 'location')} forceError={error != null}>
            {(input) => <TextInput {...input} value={where} autoComplete="off" onChange={(e) => setWhere(e.target.value)} />}
          </Field>
          <Field id="meeting-about" label={say('form.about')} help={say('form.aboutHelp')} error={fieldError(error, 'description')} forceError={error != null}>
            {(input) => <TextArea {...input} rows={4} value={about} onChange={(e) => setAbout(e.target.value)} />}
          </Field>

          {error && !fieldError(error, 'name') && !fieldError(error, 'start_date') && !fieldError(error, 'end_date') && !fieldError(error, 'location') && !fieldError(error, 'description') && <InlineNotice tone="danger">{refusalOf(error, say('form.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/**
 * Starting a meeting, asked for first. While another is in progress the server refuses and says
 * which: the dialog then says that one and how its close-out stands, and the switch is a second,
 * named decision. An archived meeting is a record and is not started again.
 */
export function StartDialog({ meeting, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [other, setOther] = useState(null);
  const [error, setError] = useState(null);

  const go = async (force = false) => {
    setSending(true);
    setError(null);

    try {
      await eventService.activate(meeting.id, force);
      onDone(meeting.name, other);
    } catch (caught) {
      if (caught?.code === 'ACTIVE_EVENT_EXISTS' && caught.active_event) {
        setOther(caught.active_event);
      } else {
        setError(caught);
      }
    } finally {
      setSending(false);
    }
  };

  // The meeting is let go of once it is started; the dialog closes over what was said
  const text = other && meeting
    ? say('start.switchText', { name: meeting.name, other: other.name })
    : say('start.text');

  return (
    <Dialog
      open={Boolean(meeting)}
      title={meeting ? say('start.title', { name: meeting.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: other ? say('start.switchConfirm', { other: other.name }) : say('start.confirm'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: () => { void go(Boolean(other)); } },
      ]}
    >
      {meeting && (
        <div className="flex flex-col gap-3">
          {/* What is comes first, then what the switch does */}
          {other && (
            <InlineNotice tone={isClosed(other) ? 'primary' : 'warning'}>
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">{say('start.otherHeading')}</span>
                <span>{say('start.otherText', { other: other.name, state: closeoutOf(other) })}</span>
              </span>
            </InlineNotice>
          )}
          <p className="text-body text-ink-secondary">{text}</p>
          {error && <InlineNotice tone="danger">{startRefusal(error)}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** An archived meeting is said in the page's words; anything else in the server's */
const startRefusal = (error) => (error?.code === 'MEETING_ARCHIVED' ? say('start.archived') : refusalOf(error, say('start.refused')));

/** Marking a meeting completed, asked for first; when its close-out is not finished, that is said before the decision */
export function CompleteDialog({ meeting, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const go = async () => {
    setSending(true);
    setError(null);

    try {
      await eventService.complete(meeting.id);
      onDone(meeting.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(meeting)}
      title={meeting ? say('complete.title', { name: meeting.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('complete.confirm'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: go },
      ]}
    >
      {meeting && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('complete.text')}</p>
          {!isClosed(meeting) && <InlineNotice tone="warning">{say('complete.unfinished', { state: closeoutOf(meeting) })}</InlineNotice>}
          {error && <InlineNotice tone="danger">{refusalOf(error, say('complete.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** What is known of a meeting, in one place */
export function DetailDialog({ meeting, onClose }) {
  const facts = meeting ? [
    [say('details.code'), meeting.code],
    [say('details.when'), `${dayOf(meeting.start_date)}${meeting.end_date && String(meeting.end_date).slice(0, 10) !== String(meeting.start_date).slice(0, 10) ? ` – ${dayOf(meeting.end_date)}` : ''}`],
    [say('details.where'), meeting.location || say('untold')],
    [say('closeout.label'), closeoutOf(meeting)],
    [say('details.madeBy'), meeting.creator?.name ?? say('untold')],
    [say('details.clips'), String(meeting.media_count ?? 0)],
    [say('details.groups'), String(meeting.groups_count ?? 0)],
    [say('details.cases'), String(meeting.healing_cases_count ?? 0)],
  ] : [];

  return (
    <Dialog open={Boolean(meeting)} title={meeting ? say('details.aboutTitle', { name: meeting.name }) : ''} onClose={onClose} actions={[{ label: say('details.close'), variant: 'quiet', onClick: onClose }]}>
      {meeting && (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
            {facts.map(([term, fact]) => (
              <React.Fragment key={term}>
                <dt className="text-label text-ink-secondary">{term}</dt>
                <dd className="text-body text-ink">{fact}</dd>
              </React.Fragment>
            ))}
          </dl>
          {meeting.description && (
            <div className="flex flex-col gap-1">
              <p className="text-label text-ink-secondary">{say('details.about')}</p>
              <p className="whitespace-pre-wrap text-body text-ink">{meeting.description}</p>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
