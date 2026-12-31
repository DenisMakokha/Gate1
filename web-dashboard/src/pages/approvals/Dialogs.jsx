import React, { useEffect, useState } from 'react';
import { registrationService } from '../../services/api';
import { Dialog, Field, InlineNotice, Select, TextArea } from '../../ui';
import { decisionRefusal, fieldError, say } from './shared';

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

/** Who is being decided for, said under the title so that it is never in doubt */
const Person = ({ person }) => (
  <p className="text-caption text-ink-secondary">{person.email}{person.phone ? ` · ${person.phone}` : ''}</p>
);

/**
 * Approving a person who asked for an account (03, the accounts waiting): the group they join
 * as an editor, and a note kept on their account. The server mails them.
 */
export function ApproveDialog({ person, groups, groupsFailed, activeEventId, onClose, onDone }) {
  const [group, setGroup] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState(false);

  useEffect(() => {
    setGroup('');
    setNote('');
    setError(null);
    setOwn(false);
  }, [person]);

  const approve = async () => {
    setError(null);

    if (group === '') {
      setOwn(true);

      return;
    }

    setSending(true);

    try {
      const answer = await registrationService.approve(person.id, { group_id: Number(group), notes: note.trim() || null });

      const joined = (groups ?? []).find((one) => String(one.id) === group);

      // What the server said of the letter: the page says "mailed" only of a letter that left
      onDone(person.name, joined?.name ?? '', answer?.mailed !== false);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const none = !groupsFailed && groups !== null && groups.length === 0;

  return (
    <Dialog
      open={Boolean(person)}
      title={person ? say('approve.title', { name: person.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('approve.confirm'), variant: 'primary', busy: sending, busyLabel: say('approve.busy'), disabled: none, onClick: approve },
      ]}
    >
      {person && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Person person={person} />
            <p className="text-body text-ink-secondary">{say('approve.lead')}</p>
          </div>

          <Field id="approve-group" label={say('approve.group')} required help={groupsFailed ? say('groupsFailed') : say('approve.groupHelp')} error={own ? say('approve.needGroup') : fieldError(error, 'group_id')} forceError={own || fieldError(error, 'group_id') != null}>
            {(input) => <Select {...input} value={group} options={[{ value: '', label: say('approve.chooseGroup') }, ...(groups ?? []).map((one) => ({ value: String(one.id), label: one.label }))]} disabled={groupsFailed || groups === null || none} onChange={(e) => { setGroup(e.target.value); setOwn(false); }} />}
          </Field>
          {none && <InlineNotice tone="primary">{say('approve.noGroups')}</InlineNotice>}
          <Field id="approve-note" label={say('approve.note')} help={say('approve.noteHelp')} error={fieldError(error, 'notes')} forceError={error != null}>
            {(input) => <TextArea {...input} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>

          {error && !fieldError(error, 'group_id') && !fieldError(error, 'notes') && <InlineNotice tone="danger">{decisionRefusal(error, say('approve.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Refusing a person who asked for an account, asked for first: the reason is mailed to them */
export function RefuseDialog({ person, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setReason('');
    setError(null);
  }, [person]);

  const refuse = async () => {
    setSending(true);
    setError(null);

    try {
      const answer = await registrationService.reject(person.id, { reason: reason.trim() || null });
      onDone(person.name, answer?.mailed !== false);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(person)}
      title={person ? say('refuse.title', { name: person.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('refuse.confirm'), variant: 'danger', busy: sending, busyLabel: say('refuse.busy'), onClick: refuse },
      ]}
    >
      {person && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Person person={person} />
            <p className="text-body text-ink-secondary">{say('refuse.lead')}</p>
          </div>

          <Field id="refuse-reason" label={say('refuse.reason')} help={say('refuse.reasonHelp')} error={fieldError(error, 'reason')} forceError={error != null}>
            {(input) => <TextArea {...input} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>

          {error && !fieldError(error, 'reason') && <InlineNotice tone="danger">{decisionRefusal(error, say('refuse.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
