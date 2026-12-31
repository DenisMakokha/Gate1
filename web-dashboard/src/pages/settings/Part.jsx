import React, { useEffect, useState } from 'react';
import { settingsService } from '../../services/api';
import settings from '../../messages/settings';
import { Button, Checkbox, Field, InlineNotice, Select, TextInput, formatCount, useToast } from '../../ui';
import { refusalOf } from '../refusal';
import { say } from './shared';

/** A setting's words, by the key the server keeps it under (messages/settings.js, fields) */
const wordsOf = (key) => settings.fields[key] ?? {};

/** What a number is counted in, by the key, in words: said with the range under the field, and in a refusal */
const UNITS = {
  'upload.slots': 'uploads', 'upload.parallel_per_editor': 'uploads', 'upload.chunk_mb': 'megabytes', 'upload.per_editor_mb_s': 'megabytes a second',
  'oversight.stale_after_seconds': 'seconds', 'proxy.height': 'pixels', 'cards.return_target_minutes': 'minutes', 'escalation.sla_minutes': 'minutes',
  'oversight.renotify_minutes': 'minutes', 'backup.every_hours': 'hours', 'backup.verify_every_days': 'days', 'cleanup.trash_after_days': 'days',
  'cleanup.purge_after_days': 'days', 'retention.archive_after_days': 'days',
};

/** A number in a sentence: thousands are set apart from ten thousand, where the eye needs it; 1440 reads better than 1 440 */
const inWords = (value) => (Number(value) >= 10_000 ? formatCount(value) : String(value));

/** The value as the person sees and types it: a list of words as a line, the rest as the server keeps it */
export const shownOf = (row) => (row.kind === 'word_list' ? (Array.isArray(row.value) ? row.value.join(', ') : '') : row.value ?? '');

/** What the server said of one setting, in the page's words: its rule names the sentence, the field is named in the page's own words */
export const settingRefusal = (error, row) => {
  if (error?.status !== 422 || error.key !== row.key) return null;

  // The tag form's keys are the tag form's to refuse, in its own words
  if (error.rule === 'tag_form' || !error.rule) return error.message || null;

  const template = settings.part.refusedRules[error.rule] ?? '{field} cannot be kept as it is.';
  const field = `${wordsOf(row.key).label}${UNITS[row.key] ? ` (${UNITS[row.key]})` : ''}`;

  return template.replace('{field}', field).replace('{min}', inWords(error.min ?? '')).replace('{max}', inWords(error.max ?? ''));
};

/** The numbers a setting may be, as the registry says them: said under the field with what it is counted in */
export const rangeOf = (row) => {
  if (row.kind !== 'number' || row.min == null || row.max == null) return '';

  const unit = UNITS[row.key] ? ` ${UNITS[row.key]}` : '';

  return `From ${inWords(row.min)} to ${inWords(row.max)}${unit}.`;
};

/**
 * One part of Settings made from the registry (App\Support\Settings): the settings of one subject,
 * each as its kind asks (a switch, a number, a line, a time, a list of words, a choice, a set of
 * fields), saved together through `PUT /settings`. What the server refuses is said at the field in
 * the page's words; after a save the part is read again, so what is shown is what the server keeps.
 *
 * Until 31 December 2026 none of these settings could be set from any page.
 */
export default function Part({ part, rows, onSaved }) {
  const toast = useToast();
  const [values, setValues] = useState({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setValues(Object.fromEntries(rows.map((row) => [row.key, shownOf(row)])));
    setError(null);
  }, [rows]);

  const set = (key, value) => setValues((now) => ({ ...now, [key]: value }));

  const save = async () => {
    setError(null);
    setSending(true);

    try {
      await settingsService.update(rows.map((row) => ({ key: row.key, value: values[row.key] })));
      toast.show(say('part.saved'));

      if (rows.some((row) => row.devices)) toast.show(say('part.savedDevices'));

      onSaved();
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const refusedAt = (row) => settingRefusal(error, row);
  const helpOf = (row) => [wordsOf(row.key).help, rangeOf(row), row.is_set ? '' : say('part.default', { value: shownOf(row) })].filter(Boolean).join(' ');

  const input = (row) => (
    <Field key={row.key} id={`settings-${row.key.replace(/\./g, '-')}`} label={wordsOf(row.key).label} help={helpOf(row)} error={refusedAt(row)} forceError={error != null}>
      {(given) => (
        <TextInput
          {...given}
          type={row.kind === 'number' ? 'number' : row.kind === 'time' ? 'time' : 'text'}
          value={values[row.key] ?? ''}
          min={row.min ?? undefined}
          max={row.max ?? undefined}
          step={row.kind === 'number' ? 1 : undefined}
          placeholder={wordsOf(row.key).placeholder}
          autoComplete="off"
          disabled={sending}
          onChange={(e) => set(row.key, e.target.value)}
        />
      )}
    </Field>
  );

  const one = (row) => {
    const word = wordsOf(row.key);

    switch (row.kind) {
      case 'switch':
        return (
          <div key={row.key} className="flex flex-col gap-0.5">
            <Checkbox checked={values[row.key] === true} disabled={sending} onChange={(e) => set(row.key, e.target.checked)} label={word.label} />
            <p className="pl-6 text-caption text-ink-secondary">{helpOf(row)}</p>
            {refusedAt(row) && <p role="alert" className="pl-6 text-caption text-danger">{refusedAt(row)}</p>}
          </div>
        );

      case 'choice':
        return (
          <Field key={row.key} id={`settings-${row.key.replace(/\./g, '-')}`} label={word.label} help={helpOf(row)} error={refusedAt(row)} forceError={error != null} className="max-w-md">
            {(given) => (
              <Select {...given} value={values[row.key] ?? ''} disabled={sending} options={(row.choices ?? []).map((value) => ({ value, label: settings.choices[row.key]?.[value] ?? value }))} onChange={(e) => set(row.key, e.target.value)} />
            )}
          </Field>
        );

      case 'fields': {
        const kept = Array.isArray(values[row.key]) ? values[row.key] : [];

        return (
          <Field key={row.key} id={`settings-${row.key.replace(/\./g, '-')}`} label={word.label} help={helpOf(row)} error={refusedAt(row)} forceError={error != null}>
            {() => (
              <div className="flex flex-col gap-2">
                {(row.fields ?? []).map((field) => (
                  <Checkbox
                    key={field}
                    // The code is how a clip is asked for: always shown, and the server keeps it whatever is asked
                    checked={field === 'clip_tag' || kept.includes(field)}
                    disabled={sending || field === 'clip_tag'}
                    onChange={(e) => set(row.key, e.target.checked ? [...kept, field] : kept.filter((one) => one !== field))}
                    label={settings.broadcastFields[field] ?? field}
                  />
                ))}
              </div>
            )}
          </Field>
        );
      }

      default:
        return input(row);
    }
  };

  const unplaced = error && !rows.some((row) => refusedAt(row));

  return (
    <section aria-labelledby={`settings-part-${part}`} className="flex flex-col gap-6 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-col gap-0.5">
        <h2 id={`settings-part-${part}`} className="text-title text-ink">{say(`parts.${part}.heading`)}</h2>
        <p className="max-w-3xl text-caption text-ink-secondary">{say(`parts.${part}.lead`)}</p>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate aria-busy={sending} className="flex flex-col gap-5">
        {unplaced && <InlineNotice role="alert" tone="danger">{refusalOf(error, say('part.refused'))}</InlineNotice>}

        <div className="grid gap-4 md:grid-cols-2">
          {rows.map(one)}
        </div>

        <span className="flex justify-end">
          <Button type="submit" variant="primary" busy={sending} busyLabel={say('part.saving')}>{say('part.save')}</Button>
        </span>
      </form>
    </section>
  );
}
