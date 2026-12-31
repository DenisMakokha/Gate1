import React, { useEffect, useRef } from 'react';
import { Field, RadioGroup, Select, TextArea, TextInput } from '@gate1/ui';
import { t } from '../messages';
import { DEFAULT_FIELDS } from '../../../src/core/tagging/template';
import type { FieldErrors, Option, TagForm, TagValues } from './types';

/** What a field is called on the form: as the administrator named it, else the default in the window's own words */
const named = (form: TagForm, field: keyof TagForm['fields']): string => form.fields?.[field]?.label || DEFAULT_FIELDS[field].label;

/**
 * The form an editor fills in for a clip, made from what the server says the form is (02, section
 * 3): which fields cannot be left empty, what each is called, and the lists a field takes its
 * value from. Condition and Region are typed into since 31 December 2026, with the list offered
 * as suggestions as the person types, unless the administrator set the field to the list alone; a
 * list with nothing on it is always typed. What is wrong is shown once a save was tried; nothing
 * turns red while the person types.
 */
export function TagFormFields({ form, values, errors, readOnly, onChange, focusKey }: {
  form: TagForm;
  values: TagValues;
  errors: FieldErrors | null;
  /** The meeting is closed: the form shows what was saved and takes nothing */
  readOnly: boolean;
  onChange: (values: TagValues) => void;
  /** The clip on screen: each one that comes on screen has the cursor waiting in its first field */
  focusKey?: string | null;
}) {
  const set = (patch: TagValues) => onChange({ ...values, ...patch });
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusKey && !readOnly) first.current?.focus();
  }, [focusKey, readOnly]);

  const tried = errors !== null;
  const wrong = (field: string) => errors?.[field]?.[0];
  const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

  return (
    // Two short fields share a row, so that the whole form fits a clip's height
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-4">
        <Field id="tag-full-name" label={named(form, 'full_name')} required={form.required.full_name} error={wrong('full_name')} forceError={tried}>
          {(input) => (
            <TextInput {...input} ref={first} value={text(values.full_name)} onChange={(e) => set({ full_name: e.target.value })} readOnly={readOnly} autoComplete="off" />
          )}
        </Field>
        <Field id="tag-age" label={named(form, 'age')} required={form.required.age} error={wrong('age')} forceError={tried}>
          {(input) => (
            <TextInput {...input} inputMode="numeric" value={text(values.age)} onChange={(e) => set({ age: e.target.value === '' ? null : e.target.value })} readOnly={readOnly} autoComplete="off" />
          )}
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Choice id="tag-condition" label={named(form, 'condition')} required={form.required.condition} kind={form.fields?.condition?.kind ?? 'typed'} options={form.conditions} value={text(values.condition)} error={wrong('condition')} tried={tried} readOnly={readOnly} onPick={(condition) => set({ condition })} />
        <Choice id="tag-region" label={named(form, 'region')} required={form.required.region} kind={form.fields?.region?.kind ?? 'typed'} options={form.regions} value={text(values.region)} error={wrong('region')} tried={tried} readOnly={readOnly} onPick={(region) => set({ region })} />
      </div>

      <div className="flex flex-col gap-1">
        <RadioGroup
          label={<>{named(form, 'consent')}{form.required.consent && <span className="text-primary" aria-hidden="true"> *</span>}</>}
          help={t('tagging.form.consentHelp')}
          options={[{ value: 'yes', label: t('tagging.form.consentYes') }, { value: 'no', label: t('tagging.form.consentNo') }]}
          value={typeof values.consent_status === 'string' ? values.consent_status : null}
          onChange={(consent_status) => set({ consent_status })}
          disabled={readOnly}
        />
        {wrong('consent_status') && <p role="alert" className="text-caption text-danger">{wrong('consent_status')}</p>}
      </div>

      <Field id="tag-consent-note" label={t('tagging.form.consentNote')} error={wrong('consent_note')} forceError={tried}>
        {(input) => (
          <TextInput {...input} value={text(values.consent_note)} onChange={(e) => set({ consent_note: e.target.value === '' ? null : e.target.value })} readOnly={readOnly} autoComplete="off" />
        )}
      </Field>

      <Field id="tag-notes" label={t('tagging.form.notes')} error={wrong('notes')} forceError={tried}>
        {(input) => (
          <TextArea {...input} rows={2} value={text(values.notes)} onChange={(e) => set({ notes: e.target.value === '' ? null : e.target.value })} readOnly={readOnly} />
        )}
      </Field>

      {wrong('values') && <p role="alert" className="text-caption text-danger">{wrong('values')}</p>}
    </div>
  );
}

/**
 * A field with a list. Typed into (the default since 31 December 2026): a text field with the list offered as
 * suggestions by the window's own list, so that any value can be saved and one the list has is a keystroke away.
 * Chosen from the list alone: a select. A list with nothing on it is typed either way.
 */
function Choice({ id, label, required, kind, options, value, error, tried, readOnly, onPick }: {
  id: string;
  label: string;
  required: boolean;
  kind: 'typed' | 'chosen';
  options: Option[];
  value: string;
  error: string | undefined;
  tried: boolean;
  readOnly: boolean;
  onPick: (value: string) => void;
}) {
  const fromTheList = kind === 'chosen' && options.length > 0;

  return (
    <Field id={id} label={label} required={required} error={error} forceError={tried}>
      {(input) => (fromTheList ? (
        <Select {...input} options={options} placeholder={t('tagging.form.choose')} value={value} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => onPick(event.target.value)} disabled={readOnly} />
      ) : (
        <>
          <TextInput {...input} list={options.length > 0 ? `${id}-suggestions` : undefined} value={value} onChange={(e) => onPick(e.target.value)} readOnly={readOnly} autoComplete="off" placeholder={options.length > 0 ? t('tagging.form.typeOrPick') : undefined} />
          {/* The window's own list of suggestions: the list's options, each offered by its name */}
          {options.length > 0 && (
            <datalist id={`${id}-suggestions`}>
              {options.map((option) => (
                <option key={option.value} value={option.label} />
              ))}
            </datalist>
          )}
        </>
      ))}
    </Field>
  );
}
