import React, { useEffect, useState } from 'react';
import { deviceService } from '../../services/api';
import { Dialog, Field, InlineNotice, TextArea } from '../../ui';
import { decisionRefusal, fieldError, say, statusOf, systemOf } from './shared';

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

/** What is being decided for, said under the title so that it is never in doubt: whose, its system, its folder */
const Computer = ({ device }) => (
  <p className="text-caption text-ink-secondary">
    {device.owner ? say('whose', { name: device.owner.name }) : say('noAccount')}
    {systemOf(device) ? ` · ${systemOf(device)}` : ''}
    {device.working_root ? ` · ${device.working_root}` : ''}
  </p>
);

/**
 * Letting a computer in, or back in after a withdrawal (03, devices for the administrator): from its
 * next call the server answers it. The server records who let it in.
 */
export function LetInDialog({ device, onClose, onDone, onGone }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setError(null);
  }, [device]);

  const back = device?.enrollment_state === 'revoked';
  const wordsOf = (path, params) => say(`letInDialog.${path}`, params);

  const letIn = async () => {
    setSending(true);
    setError(null);

    try {
      await deviceService.approve(device.agent_id);
      onDone(device.device_name, back);
    } catch (caught) {
      setError(caught);

      // A computer that is gone from the list is taken off it
      if (statusOf(caught) === 404) onGone?.();
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(device)}
      title={device ? (back ? wordsOf('titleBack', { name: device.device_name }) : wordsOf('title', { name: device.device_name })) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: back ? wordsOf('confirmBack') : wordsOf('confirm'), variant: 'primary', busy: sending, busyLabel: wordsOf('busy'), onClick: letIn },
      ]}
    >
      {device && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Computer device={device} />
            <p className="text-body text-ink-secondary">{say(device.owner ? (back ? 'letInDialog.leadBack' : 'letInDialog.lead') : 'letInDialog.leadNoOwner', { owner: device.owner?.name ?? '' })}</p>
          </div>

          <p className="text-caption text-ink-secondary">{wordsOf('recorded')}</p>

          {error && <InlineNotice role="alert" tone="danger">{decisionRefusal(error, wordsOf('refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

/**
 * Withdrawing a computer, whether it was waiting or let in (03: revoke): from its next call the
 * server refuses it everywhere. A reason is kept with the record; nobody is told by it.
 */
export function WithdrawDialog({ device, onClose, onDone, onGone }) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setReason('');
    setError(null);
  }, [device]);

  const waiting = device?.enrollment_state === 'pending';
  const wordsOf = (path, params) => say(`withdrawDialog.${path}`, params);

  const withdraw = async () => {
    setSending(true);
    setError(null);

    try {
      await deviceService.revoke(device.agent_id, { reason: reason.trim() || null });
      onDone(device.device_name);
    } catch (caught) {
      setError(caught);

      if (statusOf(caught) === 404) onGone?.();
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={Boolean(device)}
      title={device ? wordsOf('title', { name: device.device_name }) : ''}
      onClose={close(sending, setError, onClose)}
      actions={[
        { label: say('cancel'), variant: 'quiet', onClick: cancel(setError, onClose) },
        { label: wordsOf('confirm'), variant: 'danger', busy: sending, busyLabel: wordsOf('busy'), onClick: withdraw },
      ]}
    >
      {device && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Computer device={device} />
            <p className="text-body text-ink-secondary">{wordsOf(waiting ? 'leadWaiting' : 'lead')}</p>
          </div>

          <Field id="withdraw-reason" label={wordsOf('reason')} help={wordsOf('reasonHelp')} error={fieldError(error, 'reason')} forceError={error != null}>
            {(input) => <TextArea {...input} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>

          <p className="text-caption text-ink-secondary">{wordsOf('recorded')}</p>

          {error && !fieldError(error, 'reason') && <InlineNotice role="alert" tone="danger">{decisionRefusal(error, wordsOf('refused'))}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}
