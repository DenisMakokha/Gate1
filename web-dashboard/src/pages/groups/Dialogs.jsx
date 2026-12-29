import React, { useEffect, useState } from 'react';
import { groupService, userService } from '../../services/api';
import { Dialog, Field, InlineNotice, Select, TextArea, TextInput } from '../../ui';
import { fieldError, refusalOf, say } from './shared';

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

/** The accounts the server holds, for choosing a leader or a member; an administrator's list alone */
export function useAccounts(open) {
  const [accounts, setAccounts] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;

    let live = true;

    setAccounts(null);
    setFailed(false);

    userService.getAll({ per_page: 500 })
      .then((answer) => { if (live) setAccounts(answer?.data ?? []); })
      .catch(() => { if (live) setFailed(true); });

    return () => { live = false; };
  }, [open]);

  return { accounts, failed };
}

/**
 * A group made or changed (03, the groups routes): its name, what it is about, its leader and the
 * phone the leader can be reached on. For the meeting chosen on the page; the server numbers it.
 */
export function GroupDialog({ open, group, meeting, onClose, onSaved }) {
  const { accounts, failed } = useAccounts(open);
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [leader, setLeader] = useState('');
  const [phone, setPhone] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState({});

  useEffect(() => {
    if (!open) return;

    setName(group?.name ?? '');
    setAbout(group?.description ?? '');
    setLeader(group?.leader?.id ? String(group.leader.id) : '');
    setPhone(group?.leader_phone ?? '');
    setError(null);
    setOwn({});
  }, [open, group]);

  const save = async () => {
    setError(null);

    const wrong = {};

    if (name.trim() === '') wrong.name = say('form.needName');

    setOwn(wrong);

    if (Object.keys(wrong).length > 0) return;

    setSending(true);

    const body = { name: name.trim(), description: about.trim(), leader_id: leader ? Number(leader) : null, leader_phone: phone.trim() || null };

    try {
      if (group) {
        await groupService.update(group.id, body);
      } else {
        const made = await groupService.create({ ...body, event_id: meeting.id });

        // A new group is the one shown next
        onSaved(body.name, made?.group?.id);

        return;
      }

      onSaved(body.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const leaders = [
    { value: '', label: say('form.leaderNone') },
    ...(accounts ?? []).map((one) => ({ value: String(one.id), label: one.email ? `${one.name} (${one.email})` : one.name })),
  ];

  return (
    <Dialog
      open={open}
      width="max-w-lg"
      title={group ? say('form.editTitle', { name: group.name }) : say('form.addTitle')}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say(group ? 'form.saveEdit' : 'form.save'), variant: 'primary', busy: sending, busyLabel: say('form.saving'), onClick: save },
      ]}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <p className="text-caption text-ink-secondary">{say('form.lead')}</p>
          {!group && meeting && <InlineNotice tone="primary">{say('form.forMeeting', { name: meeting.name })}</InlineNotice>}

          <Field id="group-name" label={say('form.name')} help={say('form.nameHelp')} error={own.name ?? fieldError(error, 'name')} forceError={error != null || own.name != null}>
            {(input) => <TextInput {...input} value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field id="group-about" label={say('form.about')} help={say('form.aboutHelp')} error={fieldError(error, 'description')} forceError={error != null}>
            {(input) => <TextArea {...input} rows={3} value={about} onChange={(e) => setAbout(e.target.value)} />}
          </Field>
          <Field id="group-leader" label={say('form.leader')} help={failed ? say('form.peopleFailed') : say('form.leaderHelp')} error={fieldError(error, 'leader_id')} forceError={error != null}>
            {(input) => <Select {...input} value={leader} options={leaders} disabled={accounts === null} onChange={(e) => setLeader(e.target.value)} />}
          </Field>
          <Field id="group-phone" label={say('form.phone')} help={say('form.phoneHelp')} error={fieldError(error, 'leader_phone')} forceError={error != null}>
            {(input) => <TextInput {...input} type="tel" value={phone} autoComplete="off" onChange={(e) => setPhone(e.target.value)} />}
          </Field>

          {error && !fieldError(error, 'name') && !fieldError(error, 'description') && !fieldError(error, 'leader_id') && !fieldError(error, 'leader_phone') && <InlineNotice tone="danger">{refusalOf(error, say('form.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Adding a member: a person with an account who is not in the group yet */
export function AddMemberDialog({ group, memberIds, onClose, onDone }) {
  const { accounts, failed } = useAccounts(Boolean(group));
  const [chosen, setChosen] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [own, setOwn] = useState(false);

  useEffect(() => {
    setChosen('');
    setError(null);
    setOwn(false);
  }, [group]);

  const people = (accounts ?? []).filter((one) => !memberIds.includes(one.id));

  const add = async () => {
    setError(null);

    if (chosen === '') {
      setOwn(true);

      return;
    }

    setSending(true);

    try {
      await groupService.addMember(group.id, Number(chosen));

      const person = people.find((one) => String(one.id) === chosen);

      onDone(person?.name ?? '', group.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(group)}
      title={group ? say('add.title', { name: group.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('add.confirm'), variant: 'primary', busy: sending, busyLabel: say('add.adding'), disabled: accounts !== null && people.length === 0, onClick: add },
      ]}
    >
      {group && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('add.lead')}</p>
          {failed && <InlineNotice tone="danger">{say('add.failed')}</InlineNotice>}
          {!failed && accounts !== null && people.length === 0 && <InlineNotice tone="primary">{say('add.none')}</InlineNotice>}
          {!failed && (
            <Field id="member-person" label={say('add.person')} error={own ? say('add.needPerson') : null} forceError={own}>
              {(input) => <Select {...input} value={chosen} options={[{ value: '', label: say('add.choose') }, ...people.map((one) => ({ value: String(one.id), label: one.email ? `${one.name} (${one.email})` : one.name }))]} disabled={accounts === null || people.length === 0} onChange={(e) => { setChosen(e.target.value); setOwn(false); }} />}
            </Field>
          )}
          {error && <InlineNotice tone="danger">{refusalOf(error, say('add.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/** Removing a member, asked for first */
export function RemoveMemberDialog({ member, group, onClose, onDone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const remove = async () => {
    setSending(true);
    setError(null);

    try {
      await groupService.removeMember(group.id, member.id);
      onDone(member.name, group.name);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(member)}
      title={member && group ? say('remove.title', { name: member.name, group: group.name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: say('remove.confirm'), variant: 'danger', busy: sending, busyLabel: say('form.saving'), onClick: remove },
      ]}
    >
      {member && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{say('remove.text')}</p>
          {error && <InlineNotice tone="danger">{refusalOf(error, say('remove.refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
