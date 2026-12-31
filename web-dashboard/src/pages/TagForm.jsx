import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { words } from '../messages';
import tagFormWords from '../messages/tagForm';
import { settingsService } from '../services/api';
import { FIELDS, KEYS, LISTED, SAMPLE, TOKENS, formFromSettings, inUseFrom, makeValue, nameFrom, newOption, problems, savedAs, sameForm, settingsFromForm } from '../services/tagForm';
import { OptionList } from '../components/OptionList';
import { Banner, Button, Checkbox, Field, InlineNotice, Loading, RadioGroup, Skeleton, TextInput, cx, useToast } from '../ui';

const say = words(tagFormWords);

const sectionClass = 'rounded-card border border-line bg-surface p-5 lg:p-6 focus-visible:outline-2 focus-visible:outline-primary';
const nameClass = 'block break-all rounded-control bg-surface px-2 py-1.5 font-mono text-caption text-ink';

/** The fields an editor can be made to fill, in the order of the form. */
const REQUIRED = ['full_name', 'age', 'condition', 'region', 'consent'];

/** The option lists, each with the setting it is kept as. */
const LISTS = [
  { key: KEYS.conditions, field: 'conditions' },
  { key: KEYS.regions, field: 'regions' },
  { key: KEYS.discardReasons, field: 'discardReasons' },
];

/** The person the example is about: the values as the form keeps them, and the same without an age. */
const SAMPLE_WITHOUT_AGE = { ...SAMPLE, age: '' };
/** The example's sentence names the choices as the editor sees them. */
const EXAMPLE = { name: SAMPLE.full_name, age: SAMPLE.age, condition: 'Asthma', region: 'Nairobi', clip: SAMPLE.clipTag };
const EXAMPLE_WITHOUT_AGE = { ...EXAMPLE, age: '' };

/** What a page says of a save the server refused: the setting it is about, in the server's words. */
function refusalOf(error) {
  if (error?.error === 'invalid_setting' && typeof error.key === 'string') return { key: error.key, message: String(error.message ?? '') };

  return { message: error?.status ? say('saveFailed') : say('unreachable') };
}

/**
 * The tag form (docs/upgrade/02-data-model.md, section 3; 07, row 3.1): what an editor fills in
 * for a clip, as an administrator sets it. One form, saved as a whole: the server keeps its five
 * settings together and checks them together, so a mistake in one leaves every one as it was.
 */
export default function TagForm({ embedded = false }) {
  const id = useId();
  const toast = useToast();
  const templateField = useRef(null);
  const sections = useRef({});
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState(null);
  const [attempted, setAttempted] = useState(false);
  // What editors have typed beyond the lists, offered to be added; read apart, since the form stands without it
  const [inUse, setInUse] = useState(null);

  const readInUse = async () => {
    try {
      setInUse(inUseFrom(await settingsService.getTagFormInUse()));
    } catch {
      setInUse(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);

    try {
      const read = formFromSettings(await settingsService.getTagForm());

      setForm(read);
      setSaved(read);
      void readInUse();
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A refusal brings the person to the first control of the section it is about
  useEffect(() => {
    if (refused?.key) sections.current[refused.key]?.querySelector('input, button')?.focus();
  }, [refused]);

  const dirty = Boolean(form && saved && !sameForm(form, saved));

  // What is wrong as the person types, said in passing; in red once a save was tried
  const wrong = form ? problems(form) : {};

  // A change puts a refusal out of date: the form is checked again when it is saved
  const change = (patch) => {
    setForm((current) => ({ ...current, ...patch }));
    setRefused(null);
  };

  const undo = () => {
    setForm(saved);
    setRefused(null);
    setAttempted(false);
  };

  const save = async (event) => {
    event.preventDefault();

    if (saving || !dirty) return;

    const found = problems(form);

    setAttempted(true);

    if (Object.keys(found).length > 0) {
      const key = Object.keys(found)[0];

      setRefused({ key, message: found[key] });
      return;
    }

    setSaving(true);
    setRefused(null);

    try {
      await settingsService.saveTagForm(settingsFromForm(form));
      setAttempted(false);

      // Read again, so that what is shown is what is kept
      const read = formFromSettings(await settingsService.getTagForm());

      setForm(read);
      setSaved(read);
      void readInUse();
      toast.show(say('saved'));
    } catch (error) {
      setRefused(refusalOf(error));
    } finally {
      setSaving(false);
    }
  };

  /** The sentence about a section's setting, and whether it is said in red. */
  const trouble = (key) => {
    const sentence = wrong[key] || (refused?.key === key ? refused.message : null);

    return sentence ? { sentence, red: attempted } : null;
  };

  // Where the cursor belongs once the new template is shown
  const [caretAt, setCaretAt] = useState(null);

  useLayoutEffect(() => {
    if (caretAt === null) return;

    templateField.current?.focus();
    templateField.current?.setSelectionRange(caretAt, caretAt);
    setCaretAt(null);
  }, [caretAt]);

  /** Puts a field in the template where the cursor is, and leaves the cursor after it. */
  const insert = (token) => {
    const input = templateField.current;
    const template = form.template;
    const at = input?.selectionStart ?? template.length;
    const end = input?.selectionEnd ?? at;

    change({ template: `${template.slice(0, at)}{${token}}${template.slice(end)}` });
    setCaretAt(at + token.length + 2);
  };

  const templateTrouble = trouble(KEYS.template);
  const fieldsTrouble = trouble(KEYS.fields);

  return (
    // Within Settings (embedded) the page's title stands above, and this is a part under its own, lesser heading
    <div className={cx('mx-auto flex w-full flex-col gap-6', embedded ? 'max-w-none' : 'max-w-3xl')}>
      <header className="flex flex-col gap-0.5">
        {embedded ? <h2 className="text-title text-ink">{say('title')}</h2> : <h1 className="text-display text-ink">{say('title')}</h1>}
        <p className="text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {loading && (
        <Loading>
          <div className="flex flex-col gap-4">
            <Skeleton kind="card" />
            <Skeleton kind="card" />
            <Skeleton kind="card" />
            <Skeleton kind="card" />
            <Skeleton kind="card" />
          </div>
        </Loading>
      )}

      {loadFailed && (
        <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={load}>{say('retry')}</Button>} />
      )}

      {form && (
        <form onSubmit={save} noValidate aria-busy={saving} className="flex flex-col gap-6">
          {refused && !refused.key && <InlineNotice role="alert" tone="danger">{refused.message}</InlineNotice>}

          <section className={sectionClass} aria-labelledby={`${id}-required`}>
            <h2 id={`${id}-required`} className="text-title text-ink">{say('required.title')}</h2>
            <p className="mt-1 text-body text-ink-secondary">{say('required.body')}</p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {REQUIRED.map((field) => (
                <Checkbox
                  key={field}
                  checked={Boolean(form.required[field])}
                  disabled={saving}
                  onChange={(e) => change({ required: { ...form.required, [field]: e.target.checked } })}
                  label={(
                    <span className="flex flex-col">
                      <span className="font-semibold">{say(`required.${field}`)}</span>
                      {tagFormWords.required[`${field}More`] && (
                        <span className="text-caption font-normal text-ink-secondary">{say(`required.${field}More`)}</span>
                      )}
                    </span>
                  )}
                />
              ))}
            </div>
          </section>

          <section ref={(node) => { sections.current[KEYS.fields] = node; }} className={sectionClass} aria-labelledby={`${id}-fields`}>
            <h2 id={`${id}-fields`} className="text-title text-ink">{say('fields.title')}</h2>
            <p className="mt-1 text-body text-ink-secondary">{say('fields.body')}</p>

            {fieldsTrouble && (fieldsTrouble.red
              ? <InlineNotice className="mt-3" role="alert" tone="danger">{fieldsTrouble.sentence}</InlineNotice>
              : <p className="mt-3 text-caption text-ink-secondary">{fieldsTrouble.sentence}</p>)}

            <div className="mt-4 flex flex-col gap-4">
              {FIELDS.map((field) => (
                <div key={field} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:items-start">
                  <Field id={`${id}-label-${field}`} label={`${say(`required.${field}`)}: ${say('fields.label')}`} help={say('fields.labelMore')}>
                    {(input) => (
                      <TextInput
                        {...input}
                        value={form.fields[field].label}
                        onChange={(e) => change({ fields: { ...form.fields, [field]: { ...form.fields[field], label: e.target.value } } })}
                        disabled={saving}
                      />
                    )}
                  </Field>

                  {LISTED.includes(field) && (
                    <RadioGroup
                      label={say('fields.kind')}
                      value={form.fields[field].kind ?? 'typed'}
                      disabled={saving}
                      onChange={(kind) => change({ fields: { ...form.fields, [field]: { ...form.fields[field], kind } } })}
                      options={[
                        { value: 'typed', label: (
                          <span className="flex flex-col">
                            <span className="font-semibold">{say('fields.typed')}</span>
                            <span className="text-caption font-normal text-ink-secondary">{say('fields.typedMore')}</span>
                          </span>
                        ) },
                        { value: 'chosen', label: (
                          <span className="flex flex-col">
                            <span className="font-semibold">{say('fields.chosen')}</span>
                            <span className="text-caption font-normal text-ink-secondary">{say('fields.chosenMore')}</span>
                          </span>
                        ) },
                      ]}
                    />
                  )}
                </div>
              ))}
            </div>
          </section>

          {LISTS.map(({ key, field }) => {
            const listTrouble = trouble(key);
            const beyond = inUse?.[field] ?? [];

            return (
              <section key={key} ref={(node) => { sections.current[key] = node; }} className={sectionClass} aria-labelledby={`${id}-${field}`}>
                <h2 id={`${id}-${field}`} className="text-title text-ink">{say(`${field}.title`)}</h2>
                <p className="mt-1 text-body text-ink-secondary">{say(`${field}.body`)}</p>

                <div className="mt-4">
                  <OptionList
                    id={`${id}-${field}`}
                    name={say(`${field}.title`)}
                    options={form[field]}
                    onChange={(options) => change({ [field]: options })}
                    disabled={saving}
                    invalid={Boolean(listTrouble?.red)}
                  />
                </div>

                {listTrouble && (listTrouble.red
                  ? <InlineNotice className="mt-3" role="alert" tone="danger">{listTrouble.sentence}</InlineNotice>
                  : <p className="mt-3 text-caption text-ink-secondary">{listTrouble.sentence}</p>)}

                {/* What editors typed that the list does not offer: one click offers it from now on (it is a change to save, like any other) */}
                {beyond.length > 0 && (
                  <div className="mt-4 rounded-control bg-canvas p-3">
                    <p className="text-label text-ink">{say('inUse.title')}</p>
                    <p className="text-caption text-ink-secondary">{say('inUse.body')}</p>

                    <ul className="mt-2 flex flex-col gap-1">
                      {beyond.map((one) => {
                        const carriedWords = one.carried === 1 ? 'inUse.carriedOne' : 'inUse.carried';

                        return (
                          <li key={one.value} className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-body text-ink">
                              {one.value}
                              <span className="ml-2 text-caption text-ink-secondary">{say(carriedWords, { count: one.carried })}</span>
                            </span>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={saving || form[field].some((option) => savedAs(option) === makeValue(one.value))}
                              onClick={() => change({ [field]: [...form[field], newOption(one.value, makeValue(one.value), false)] })}
                            >
                              {say('inUse.add', { value: one.value })}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>
            );
          })}

          <section ref={(node) => { sections.current[KEYS.template] = node; }} className={sectionClass} aria-labelledby={`${id}-template`}>
            <h2 id={`${id}-template`} className="text-title text-ink">{say('template.title')}</h2>
            <p className="mt-1 text-body text-ink-secondary">{say('template.body')}</p>

            <Field
              id={`${id}-template-input`}
              className="mt-4"
              label={say('template.label')}
              help={templateTrouble?.sentence}
              error={templateTrouble?.sentence}
              forceError={Boolean(templateTrouble?.red)}
            >
              {(input) => (
                <TextInput
                  {...input}
                  ref={templateField}
                  className="font-mono"
                  value={form.template}
                  onChange={(e) => change({ template: e.target.value })}
                  disabled={saving}
                  spellCheck={false}
                />
              )}
            </Field>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-caption text-ink-secondary">{say('template.tokens')}</span>
              {TOKENS.map((token) => (
                <Button key={token} variant="secondary" size="sm" disabled={saving} className="font-mono" onClick={() => insert(token)}>
                  {`{${token}}`}
                </Button>
              ))}
            </div>

            {!templateTrouble && (
              <div className="mt-4 flex flex-col gap-3 rounded-control bg-canvas px-3 py-3 text-caption text-ink-secondary">
                <div>
                  <p>{say('template.example', EXAMPLE)}</p>
                  <code className={cx(nameClass, 'mt-1')}>{`${nameFrom(form.template, SAMPLE, SAMPLE.clipTag)}.mp4`}</code>
                </div>
                <div>
                  <p>{say('template.exampleEmptyAge', EXAMPLE_WITHOUT_AGE)}</p>
                  <code className={cx(nameClass, 'mt-1')}>{`${nameFrom(form.template, SAMPLE_WITHOUT_AGE, SAMPLE.clipTag)}.mp4`}</code>
                </div>
              </div>
            )}
          </section>

          {/* The one thing to do, in reach while the form is long; nothing is shown while there is nothing to save */}
          {dirty && (
            <div className="sticky bottom-4 flex items-center justify-end gap-2 rounded-card border border-line bg-surface px-4 py-3 shadow-dialog">
              <Button variant="quiet" icon={RotateCcw} disabled={saving} onClick={undo}>
                {say('undo')}
              </Button>
              <Button type="submit" variant="primary" icon={Save} busy={saving} busyLabel={say('saving')}>
                {say('save')}
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
