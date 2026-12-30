import React, { useEffect, useState } from 'react';
import { cameraService } from '../../services/api';
import { Dialog, Field, InlineNotice, Select, TextArea, TextInput } from '../../ui';
import { STANDINGS, fieldError, numberOf, refusalOf, say } from './shared';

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
 * A camera added or changed (03, the cameras routes): its code, from which the server reads the
 * camera's number, and its group, which decides the meeting. The code and the number are the
 * meeting's own: the same ones are free again in the next meeting, and taken twice in none.
 */
export function CameraDialog({ open, camera, meeting, groups, groupsFailed, onClose, onSaved }) {
  const [code, setCode] = useState('');
  const [group, setGroup] = useState('');
  const [model, setModel] = useState('');
  const [serial, setSerial] = useState('');
  const [standing, setStanding] = useState('active');
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState({});
  // The fields changed since the last refusal: what was wrong there may be right now, so it is not said again until the server is asked
  const [fixed, setFixed] = useState({});

  useEffect(() => {
    if (!open) return;

    setCode(camera?.camera_id ?? '');
    setGroup(camera?.group_id ? String(camera.group_id) : '');
    setModel(camera?.model ?? '');
    setSerial(camera?.serial_number ?? '');
    setStanding(camera?.status ?? 'active');
    setNotes(camera?.notes ?? '');
    setError(null);
    setOwn({});
    setFixed({});
  }, [open, camera]);

  // A field changed: its own refusal and the server's are put away for it
  const changedField = (field, setter) => (event) => {
    setter(event.target.value);
    setFixed((now) => ({ ...now, [field]: true }));
  };

  const wrongAt = (field) => (fixed[field] ? null : own[field] ?? fieldError(error, field));
  const wrongSomewhere = Object.keys(own).some((field) => !fixed[field]) || ['camera_id', 'group_id', 'model', 'serial_number', 'status', 'notes'].some((field) => !fixed[field] && fieldError(error, field));

  const save = async () => {
    setError(null);

    const wrong = {};

    if (code.trim() === '') wrong.camera_id = say('form.needCode');
    else if (numberOf(code) === null) wrong.camera_id = say('form.needNumber');
    if (group === '') wrong.group_id = say('form.needGroup');

    setFixed({});
    setOwn(wrong);

    if (Object.keys(wrong).length > 0) return;

    setSending(true);

    const body = { camera_id: code.trim(), group_id: Number(group), model: model.trim() || null, serial_number: serial.trim() || null, status: standing, notes: notes.trim() || null };

    try {
      if (camera) {
        await cameraService.update(camera.id, body);
        onSaved(body.camera_id);
      } else {
        await cameraService.create(body);
        onSaved(body.camera_id);
      }
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const number = numberOf(code);

  return (
    <Dialog
      open={open}
      width="max-w-lg"
      title={camera ? say('form.editTitle', { code: camera.camera_id }) : say('form.addTitle')}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say(camera ? 'form.saveEdit' : 'form.save'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: save },
      ]}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-secondary">{say('form.lead')}</p>
          {!camera && meeting && <InlineNotice tone="primary">{say('form.forMeeting', { name: meeting.name })}</InlineNotice>}

          <Field id="camera-code" label={say('form.code')} required help={number === null ? say('form.codeHelp') : say('number', { n: number })} error={wrongAt('camera_id')} forceError={wrongAt('camera_id') != null}>
            {(input) => <TextInput {...input} value={code} autoComplete="off" placeholder="CAM-003" onChange={changedField('camera_id', setCode)} />}
          </Field>
          <Field id="camera-group" label={say('form.group')} required help={groupsFailed ? say('groupsFailed') : say('form.groupHelp')} error={wrongAt('group_id')} forceError={wrongAt('group_id') != null}>
            {(input) => <Select {...input} value={group} options={[{ value: '', label: say('form.chooseGroup') }, ...(groups ?? []).map((one) => ({ value: String(one.id), label: one.group_code ? `${one.group_code} · ${one.name}` : one.name }))]} disabled={groupsFailed || groups === null || groups.length === 0} onChange={changedField('group_id', setGroup)} />}
          </Field>
          {!groupsFailed && groups !== null && groups.length === 0 && <InlineNotice tone="primary">{say('form.noGroups')}</InlineNotice>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="camera-model" label={say('form.model')} help={say('form.modelHelp')} error={wrongAt('model')} forceError={wrongAt('model') != null}>
              {(input) => <TextInput {...input} value={model} autoComplete="off" onChange={changedField('model', setModel)} />}
            </Field>
            <Field id="camera-serial" label={say('form.serial')} error={wrongAt('serial_number')} forceError={wrongAt('serial_number') != null}>
              {(input) => <TextInput {...input} value={serial} autoComplete="off" onChange={changedField('serial_number', setSerial)} />}
            </Field>
          </div>
          <Field id="camera-standing" label={say('form.standing')} help={say('form.standingHelp')} error={wrongAt('status')} forceError={wrongAt('status') != null}>
            {(input) => <Select {...input} value={standing} options={STANDINGS.map((one) => ({ value: one, label: say(`standing.${one}`) }))} onChange={changedField('status', setStanding)} />}
          </Field>
          <Field id="camera-notes" label={say('form.notes')} help={say('form.notesHelp')} error={wrongAt('notes')} forceError={wrongAt('notes') != null}>
            {(input) => <TextArea {...input} rows={3} value={notes} onChange={changedField('notes', setNotes)} />}
          </Field>

          {error && !wrongSomewhere && <InlineNotice tone="danger">{refusalOf(error, say('form.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Removing a camera, asked for first */
export function RemoveDialog({ camera, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const remove = async () => {
    setSending(true);
    setError(null);

    try {
      await cameraService.delete(camera.id);
      onDone(camera.camera_id);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(camera)}
      title={camera ? say('remove.title', { code: camera.camera_id }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('remove.confirm'), variant: 'danger', busy: sending, busyLabel: say('form.saving'), onClick: remove },
      ]}
    >
      {camera && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('remove.text')}</p>
          {error && <InlineNotice tone="danger">{refusalOf(error, say('remove.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
