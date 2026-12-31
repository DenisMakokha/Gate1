// The rules of the tag form as the dashboard shows them (docs/upgrade/02-data-model.md, section 3).
// The server keeps the rules and checks every save; these are the same rules, so that the page
// can show the name a template makes, and say at once what is wrong with a template or a list,
// without asking first. The server's sentences are used as they are.

/** The six settings the form is made of, as the server keeps them. */
export const KEYS = {
  required: 'tag_form.required',
  fields: 'tag_form.fields',
  conditions: 'tag_form.conditions',
  regions: 'tag_form.regions',
  discardReasons: 'tag_form.discard_reasons',
  template: 'tag_form.filename_template',
};

export const DEFAULT_REQUIRED = { full_name: true, age: false, condition: true, region: true, consent: true };
export const DEFAULT_TEMPLATE = '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}';

/** The form's fields, in the order of the form; the two with lists are typed into (the list as suggestions) or chosen from the list. */
export const FIELDS = ['full_name', 'age', 'condition', 'region', 'consent'];
export const LISTED = ['condition', 'region'];
export const KINDS = ['typed', 'chosen'];
export const LABEL_MAX = 40;
export const DEFAULT_FIELDS = {
  full_name: { label: 'Full name' },
  age: { label: 'Age' },
  condition: { kind: 'typed', label: 'Condition' },
  region: { kind: 'typed', label: 'Region' },
  consent: { label: 'Consent' },
};

/** What a template may name: the clip's tag once, so that no two clips share a name. */
export const TOKENS = ['FULLNAME', 'AGE', 'CONDITION', 'REGION', 'CLIPTAG'];

/** What the example is made from: a person, and the tag of a clip. */
export const SAMPLE = { full_name: 'Mary Wanjiku', age: 34, condition: 'asthma', region: 'nairobi', clipTag: '7F3A91C2' };

/** Upper case, words joined by underlines, and nothing outside letters, digits and underlines: as the server names a file. */
export function slug(text) {
  const plain = String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .trim()
    .replaceAll('_', ' ');

  return plain.replace(/[^A-Z0-9\s]/g, '').replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
}

/** The short name an option is saved as, made from what the editor sees. */
export function makeValue(label) {
  return slug(label).toLowerCase();
}

/** What an option is saved as: the short name written by hand, or the one its name makes. */
export function savedAs(option) {
  return option.valueWritten ? option.value : makeValue(option.label);
}

/** The file's name from a template, the values of a form and the clip's tag. An empty value takes its separator with it. */
export function nameFrom(template, values, clipTag) {
  const age = values.age;
  const parts = {
    FULLNAME: slug(values.full_name),
    AGE: age === null || age === undefined || age === '' ? '' : String(Number.parseInt(age, 10)),
    CONDITION: slug(values.condition),
    REGION: slug(values.region),
    CLIPTAG: slug(clipTag),
  };

  let name = String(template ?? '');

  for (const [token, value] of Object.entries(parts)) {
    name = value === ''
      ? name.replace(new RegExp(`_?\\{${token}\\}`, 'g'), '')
      : name.replaceAll(`{${token}}`, value);
  }

  return name.replace(/^_+/, '');
}

/** What is wrong with a template, in the server's words; null when it will do. */
export function templateProblem(template) {
  const text = String(template ?? '').trim();

  if (text === '') return 'The template is empty.';

  if (!text.includes('{CLIPTAG}')) return 'The template needs {CLIPTAG}: it is what makes no two clips share a name.';

  const rest = text.replace(new RegExp(TOKENS.map((token) => `\\{${token}\\}`).join('|'), 'g'), '');

  if (rest.includes('{') || rest.includes('}')) {
    return 'The template has braces around something that is not a field. The fields are {FULLNAME} {AGE} {CONDITION} {REGION} {CLIPTAG}.';
  }

  if (/[^A-Za-z0-9_.\-]/.test(rest)) {
    return 'The template has a character a file cannot be named with. Use letters, digits, _ . - and the fields in braces.';
  }

  for (const token of TOKENS) {
    if (text.split(`{${token}}`).length > 2) return `The template names {${token}} twice.`;
  }

  return null;
}

/** What an option's short name may be long, as the server keeps it. */
export const VALUE_MAX = 60;

/**
 * What is wrong with a list of options, in the server's words; null when it will do.
 * An empty list will do: the editor then types the value themselves.
 */
export function optionsProblem(options) {
  const seen = new Set();

  for (const option of options) {
    const value = savedAs(option).trim().toLowerCase();

    if (value === '') return 'Every option needs a value.';
    if (value.length > VALUE_MAX) return `An option has a value longer than ${VALUE_MAX} characters.`;

    if (seen.has(value)) return `Two options have the value ${value}.`;

    seen.add(value);
  }

  return null;
}

/** What is wrong with the fields' names and kinds, in the server's words; null when they will do. */
export function fieldsProblem(fields) {
  for (const field of FIELDS) {
    const label = String(fields?.[field]?.label ?? '').trim();

    if (label === '') return `Every field needs a name; ${field} has none.`;
    if (label.length > LABEL_MAX) return `A name is at most ${LABEL_MAX} characters.`;

    if (LISTED.includes(field) && fields[field].kind !== undefined && !KINDS.includes(fields[field].kind)) return `The ${field} field is typed into or chosen from its list.`;
  }

  return null;
}

/** What is wrong with the form before it is sent, section by setting: a key and the server's sentence. */
export function problems(form) {
  const found = {};
  const template = templateProblem(form.template);
  const fields = fieldsProblem(form.fields);

  if (template) found[KEYS.template] = template;
  if (fields) found[KEYS.fields] = fields;

  for (const [key, list] of [[KEYS.conditions, form.conditions], [KEYS.regions, form.regions], [KEYS.discardReasons, form.discardReasons]]) {
    const problem = optionsProblem(list);

    if (problem) found[key] = problem;
  }

  return found;
}

let nextId = 0;

/** A new option with a name of its own, so that a list keeps track of its rows as they come and go. */
export function newOption(label = '', value = '', valueWritten = false) {
  return { id: `option-${nextId++}`, label, value, valueWritten };
}

/** The form as the page keeps it, from the server's rows. An option that is kept has its short name for good. */
export function formFromSettings(rows) {
  const byKey = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.key, row.value]));
  const options = (key) => (Array.isArray(byKey.get(key)) ? byKey.get(key) : []).map((option) => (
    newOption(String(option?.label ?? ''), String(option?.value ?? ''), true)
  ));
  const required = byKey.get(KEYS.required);

  const told = byKey.get(KEYS.fields);

  return {
    required: { ...DEFAULT_REQUIRED, ...(required && typeof required === 'object' ? required : {}) },
    fields: Object.fromEntries(FIELDS.map((field) => [field, { ...DEFAULT_FIELDS[field], ...(told && typeof told[field] === 'object' ? told[field] : {}) }])),
    conditions: options(KEYS.conditions),
    regions: options(KEYS.regions),
    discardReasons: options(KEYS.discardReasons),
    template: typeof byKey.get(KEYS.template) === 'string' ? byKey.get(KEYS.template) : DEFAULT_TEMPLATE,
  };
}

/** The five settings to save, in the order of the page. A row left empty is left out. */
export function settingsFromForm(form) {
  const options = (list) => list
    .filter((option) => option.label.trim() !== '' || option.value.trim() !== '')
    .map((option) => ({ value: savedAs(option).trim(), label: option.label.trim() }));

  return [
    { key: KEYS.required, value: { ...form.required } },
    { key: KEYS.fields, value: Object.fromEntries(FIELDS.map((field) => [field, { label: String(form.fields[field].label ?? '').trim(), ...(LISTED.includes(field) ? { kind: form.fields[field].kind ?? 'typed' } : {}) }])) },
    { key: KEYS.conditions, value: options(form.conditions) },
    { key: KEYS.regions, value: options(form.regions) },
    { key: KEYS.discardReasons, value: options(form.discardReasons) },
    { key: KEYS.template, value: form.template.trim() },
  ];
}

/** What editors typed beyond each list, from the server's answer (by the field's name, `condition`): keyed as the page's lists are, `conditions`; a value and how many clips carry it, the most carried first. */
export function inUseFrom(answer) {
  const told = answer?.in_use ?? {};

  return Object.fromEntries(LISTED.map((field) => [`${field}s`, Array.isArray(told[field]) ? told[field] : []]));
}

/** Whether the form still is what was last read or saved. */
export function sameForm(form, saved) {
  return JSON.stringify(settingsFromForm(form)) === JSON.stringify(settingsFromForm(saved));
}
