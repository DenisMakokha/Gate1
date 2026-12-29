import React, { useEffect, useState } from 'react';
import { settingsService } from '../../services/api';
import { Button, Checkbox, Field, InlineNotice, TextInput, useToast } from '../../ui';
import { fieldError, refusalOf, say } from './shared';

/**
 * The general settings (03, the settings routes): the name in the server's mails, the dashboard's
 * address, and how an account begins. Saved together; what the server refuses is said at the field.
 */
export default function General({ open, initial, onSaved }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [selfRegistration, setSelfRegistration] = useState(true);
  const [approval, setApproval] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;

    setName(initial?.app_name ?? '');
    setUrl(initial?.app_url ?? '');
    setSelfRegistration(initial?.allow_self_registration ?? true);
    setApproval(initial?.require_approval ?? true);
    setError(null);
  }, [open, initial]);

  const save = async () => {
    setError(null);
    setSending(true);

    const body = { app_name: name.trim(), app_url: url.trim(), require_approval: approval, allow_self_registration: selfRegistration };

    try {
      await settingsService.updateGeneral(body);
      toast.show(say('general.saved'));
      onSaved(body);
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const inUse = initial?.app_url_in_use ?? '';

  return (
    <section aria-labelledby="settings-general" className="flex flex-col gap-6 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 id="settings-general" className="text-title text-ink">{say('general.heading')}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say('general.lead')}</p>
      </div>

      <div className="flex flex-col gap-4">
        <Field id="settings-name" label={say('general.appName')} help={say('general.appNameHelp')} error={fieldError(error, 'app_name')} forceError={error != null}>
          {(input) => <TextInput {...input} value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field id="settings-url" label={say('general.appUrl')} help={inUse ? say('general.appUrlHelp', { url: inUse }) : undefined} error={fieldError(error, 'app_url')} forceError={error != null}>
          {(input) => <TextInput {...input} type="url" value={url} placeholder={inUse ? say('general.appUrlPlaceholder', { url: inUse }) : undefined} autoComplete="off" onChange={(e) => setUrl(e.target.value)} />}
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <Checkbox checked={selfRegistration} onChange={(e) => setSelfRegistration(e.target.checked)} label={say('general.selfRegistration')} />
        <p className="-mt-1 pl-6 text-caption text-ink-secondary">{say('general.selfRegistrationHelp')}</p>
        <Checkbox checked={approval} onChange={(e) => setApproval(e.target.checked)} label={say('general.approval')} />
        <p className="-mt-1 pl-6 text-caption text-ink-secondary">{say('general.approvalHelp')}</p>
      </div>

      {error && !fieldError(error, 'app_name') && !fieldError(error, 'app_url') && <InlineNotice tone="danger">{refusalOf(error, say('general.refused'))}</InlineNotice>}

      <span className="flex justify-end">
        <Button variant="primary" busy={sending} busyLabel={say('general.saving')} onClick={save}>{say('general.save')}</Button>
      </span>
    </section>
  );
}
