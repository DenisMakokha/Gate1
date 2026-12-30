import React, { useEffect, useState } from 'react';
import { shiftService } from '../../services/api';
import { Dialog, Field, InlineNotice, Select, TextArea, TextInput } from '../../ui';
import { dayOf, fieldError, hoursOf, minutesOf, refusalOf, say } from './shared';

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

/** Why a decision was refused, in words: the shift has begun, or the server's own sentence */
const refusalOfShift = (error, fallback) => (error?.status === 422 && error.error ? say('begun') : refusalOf(error, fallback));

const groupOptions = (groups, leaderOnly) => [
  ...(leaderOnly ? [] : [{ value: '', label: say('form.groupNone') }]),
  ...(groups ?? []).map((one) => ({ value: String(one.id), label: `${one.group_code ? `${one.group_code} · ` : ''}${one.name}` })),
];

/**
 * A shift made or changed (03, the shifts routes): who is on, the group they work with that day,
 * the day and the hours. What is wrong is said before the server is asked; what the server
 * refuses, a person already on at those hours, is said at the field as the server says it.
 */
export function ShiftDialog({ open, shift, day, meeting, people, peopleFailed, groups, groupsFailed, leaderOnly, onClose, onSaved }) {
  const [person, setPerson] = useState('');
  const [group, setGroup] = useState('');
  const [date, setDate] = useState('');
  const [start, setStart] = useState('08:00');
  const [end, setEnd] = useState('16:00');
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState({});
  const [fixed, setFixed] = useState({});

  useEffect(() => {
    if (!open) return;

    setPerson(shift?.user_id ? String(shift.user_id) : '');
    setGroup(shift?.group_id ? String(shift.group_id) : '');
    setDate(shift?.shift_date ?? day);
    setStart(shift?.start_time ?? '08:00');
    setEnd(shift?.end_time ?? '16:00');
    setNotes(shift?.notes ?? '');
    setError(null);
    setOwn({});
    setFixed({});
  }, [open, shift, day]);

  const changedField = (field, setter) => (event) => {
    setter(event.target.value);
    setFixed((now) => ({ ...now, [field]: true }));
  };

  const wrongAt = (field) => (fixed[field] ? null : own[field] ?? fieldError(error, field));
  const has = (field) => wrongAt(field) != null;

  const save = async () => {
    setError(null);

    const wrong = {};

    if (person === '') wrong.user_id = say('form.needPerson');
    if (leaderOnly && group === '') wrong.group_id = say('form.needGroup');
    if (minutesOf(start) === null || minutesOf(end) === null || minutesOf(end) <= minutesOf(start)) wrong.end_time = say('form.needHours');

    setFixed({});
    setOwn(wrong);

    if (Object.keys(wrong).length > 0) return;

    setSending(true);

    const body = { event_id: meeting.id, user_id: Number(person), group_id: group === '' ? null : Number(group), shift_date: date, start_time: start, end_time: end, notes: notes.trim() || null };
    const name = (people ?? []).find((one) => String(one.id) === person)?.name ?? shift?.user_name ?? '';

    try {
      if (shift) {
        await shiftService.update(shift.id, body);
        onSaved(name, body, true);
      } else {
        await shiftService.create(body);
        onSaved(name, body, false);
      }
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const fields = ['user_id', 'group_id', 'shift_date', 'start_time', 'end_time', 'notes'];
  const wrongSomewhere = Object.keys(own).some((field) => !fixed[field]) || fields.some((field) => !fixed[field] && fieldError(error, field));

  return (
    <Dialog
      open={open}
      width="max-w-lg"
      title={shift ? say('form.editTitle', { name: shift.user_name }) : say('form.addTitle')}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say(shift ? 'form.saveEdit' : 'form.save'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: save },
      ]}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-secondary">{say('form.lead')}</p>

          <Field id="shift-person" label={say('form.person')} required help={peopleFailed ? say('peopleFailed') : say('form.personHelp')} error={wrongAt('user_id')} forceError={has('user_id')}>
            {(input) => <Select {...input} value={person} options={[{ value: '', label: say('form.choosePerson') }, ...(people ?? []).map((one) => ({ value: String(one.id), label: one.name }))]} disabled={peopleFailed || people === null} onChange={changedField('user_id', setPerson)} />}
          </Field>
          <Field id="shift-group" label={say('form.group')} required={leaderOnly} help={groupsFailed ? say('groupsFailed') : say(leaderOnly ? 'form.groupHelpLeader' : 'form.groupHelp')} error={wrongAt('group_id')} forceError={has('group_id')}>
            {(input) => <Select {...input} value={group} options={groupOptions(groups, leaderOnly)} disabled={groupsFailed || groups === null} onChange={changedField('group_id', setGroup)} />}
          </Field>
          <Field id="shift-date" label={say('form.date')} required error={wrongAt('shift_date')} forceError={has('shift_date')}>
            {(input) => <TextInput {...input} type="date" value={date} onChange={changedField('shift_date', setDate)} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="shift-start" label={say('form.start')} required error={wrongAt('start_time')} forceError={has('start_time')}>
              {(input) => <TextInput {...input} type="time" value={start} onChange={changedField('start_time', setStart)} />}
            </Field>
            <Field id="shift-end" label={say('form.end')} required help={say('form.hoursHelp')} error={wrongAt('end_time')} forceError={has('end_time')}>
              {(input) => <TextInput {...input} type="time" value={end} onChange={changedField('end_time', setEnd)} />}
            </Field>
          </div>
          <Field id="shift-notes" label={say('form.notes')} help={say('form.notesHelp')} error={wrongAt('notes')} forceError={has('notes')}>
            {(input) => <TextArea {...input} rows={3} value={notes} onChange={changedField('notes', setNotes)} />}
          </Field>

          {error && !wrongSomewhere && <InlineNotice tone="danger">{refusalOfShift(error, say('form.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Removing a shift, asked for first */
export function RemoveDialog({ shift, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setError(null);
  }, [shift]);

  const remove = async () => {
    setSending(true);
    setError(null);

    try {
      await shiftService.delete(shift.id);
      onDone(shift.user_name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(shift)}
      title={shift ? say('remove.title', { name: shift.user_name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('remove.confirm'), variant: 'danger', busy: sending, busyLabel: say('form.saving'), onClick: remove },
      ]}
    >
      {shift && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink">{shift.user_name} · {dayOf(shift.shift_date)} · {hoursOf(shift)}</p>
          <p className="text-body text-ink-secondary">{say('remove.text')}</p>
          {error && <InlineNotice tone="danger">{refusalOfShift(error, say('remove.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Marking a person left, asked for first: their shift ends here and stays on record */
export function MarkLeftDialog({ shift, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setError(null);
  }, [shift]);

  const mark = async () => {
    setSending(true);
    setError(null);

    try {
      await shiftService.checkOut(shift.id);
      onDone(shift.user_name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(shift)}
      title={shift ? say('left.title', { name: shift.user_name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('left.confirm'), variant: 'primary', busy: sending, busyLabel: say('left.busy'), onClick: mark },
      ]}
    >
      {shift && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('left.text')}</p>
          {error && <InlineNotice tone="danger">{refusalOf(error, say('leftRefused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
