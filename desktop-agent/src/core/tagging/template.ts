// The form an editor fills in for a clip (02, section 3; 03, section 5), as the agent keeps its
// rules: what the server checks a save against, said the way the server says it, so that the
// window can mark what is wrong while the person types and show the name a clip will be given,
// without asking first. The server is the one that decides: it names the file.

export type Field = 'full_name' | 'age' | 'condition' | 'region';

export type Option = { value: string; label: string };

/** The five settings of the form, as a device is told them (03, section 2) */
export type TagForm = {
  required: Record<Field | 'consent', boolean>;
  conditions: Option[];
  regions: Option[];
  discard_reasons: Option[];
  filename_template: string;
};

/** What the form asks; each with something in it, or not there */
export type TagValues = {
  full_name?: string | number | null;
  age?: string | number | null;
  condition?: string | null;
  region?: string | null;
  consent_status?: string | null;
  consent_note?: string | null;
  notes?: string | null;
  [other: string]: unknown;
};

/** What is wrong with a save, field by field, as the server answers a refused form */
export type FieldErrors = Record<string, string[]>;

export const DEFAULT_REQUIRED: TagForm['required'] = { full_name: true, age: false, condition: true, region: true, consent: true };
export const DEFAULT_TEMPLATE = '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}';
export const TOKENS = ['FULLNAME', 'AGE', 'CONDITION', 'REGION', 'CLIPTAG'] as const;
export const CONSENT = ['yes', 'no', 'unknown'];

export const NAME_MAX = 120;
export const NOTE_MAX = 500;
export const NOTES_MAX = 2000;
export const AGE_MAX = 200;

/** The form where nothing was set: what a device works with until the server says otherwise */
export function defaultForm(): TagForm {
  return {
    required: { ...DEFAULT_REQUIRED },
    conditions: [
      { value: 'asthma', label: 'Asthma' },
      { value: 'diabetes', label: 'Diabetes' },
      { value: 'hypertension', label: 'Hypertension' },
      { value: 'malaria', label: 'Malaria' },
      { value: 'pneumonia', label: 'Pneumonia' },
      { value: 'other', label: 'Other' },
    ],
    regions: [
      { value: 'nairobi', label: 'Nairobi' },
      { value: 'mombasa', label: 'Mombasa' },
      { value: 'kisumu', label: 'Kisumu' },
      { value: 'nakuru', label: 'Nakuru' },
      { value: 'eldoret', label: 'Eldoret' },
      { value: 'other', label: 'Other' },
    ],
    discard_reasons: [
      { value: 'unusable', label: 'Unusable footage' },
      { value: 'duplicate', label: 'A duplicate' },
      { value: 'mistake', label: 'Recorded by mistake' },
      { value: 'other', label: 'Other' },
    ],
    filename_template: DEFAULT_TEMPLATE,
  };
}

/** The form as the server tells it, with a default wherever it says nothing that can be used */
export function readForm(told: unknown): TagForm {
  const form = defaultForm();

  if (!told || typeof told !== 'object') return form;

  const said = told as Partial<Record<keyof TagForm, unknown>>;
  const options = (value: unknown): Option[] => (Array.isArray(value) ? value : [])
    .filter((option): option is Option => !!option && typeof option === 'object' && typeof (option as Option).value === 'string')
    .map((option) => ({ value: option.value, label: typeof option.label === 'string' && option.label.trim() !== '' ? option.label : option.value }));

  if (said.required && typeof said.required === 'object') {
    for (const field of Object.keys(DEFAULT_REQUIRED) as Array<keyof TagForm['required']>) {
      form.required[field] = (said.required as Record<string, unknown>)[field] === true;
    }
  }

  // A list the server sent replaces the default, an empty one too (the editor then types the value);
  // a list it did not send is the default
  if (Array.isArray(said.conditions)) form.conditions = options(said.conditions);
  if (Array.isArray(said.regions)) form.regions = options(said.regions);
  if (Array.isArray(said.discard_reasons)) form.discard_reasons = options(said.discard_reasons);

  if (typeof said.filename_template === 'string' && said.filename_template.trim() !== '') form.filename_template = said.filename_template;

  return form;
}

/** Whether a value is one of a list's. An empty list takes any value that is not empty. */
export function accepts(options: Option[], value: string): boolean {
  return options.length === 0 || options.some((option) => option.value === value);
}

/** Letters and digits of any script: a name made of them can name a file, as the server writes it in Latin letters */
const hasLetters = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/**
 * Upper case, words joined by underlines, and nothing outside letters, digits and underlines.
 * Accented Latin letters become their nearest ones first; a sign between words is a space.
 * (The server does the same, and more: it writes other scripts in Latin letters. A name that
 * keeps its letters here is left to the server.)
 */
export function slug(text: unknown): string {
  const plain = String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .trim()
    .replaceAll('_', ' ');

  return plain.replace(/[^A-Z0-9\s]/g, '').replace(/\s+/g, '_').replace(/^_+|_+$/g, '');
}

const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** What is wrong with a clip's values; nothing when all is well. Only what the form asks is taken. */
export function validate(form: TagForm, values: TagValues): FieldErrors {
  const errors: FieldErrors = {};

  for (const key of Object.keys(values ?? {})) {
    if (!['full_name', 'age', 'condition', 'region', 'consent_status', 'consent_note', 'notes'].includes(key)) {
      (errors.values ??= []).push(`The form has no field named ${key}.`);
    }
  }

  const name = text(values.full_name).trim();

  if (name === '') {
    if (form.required.full_name) errors.full_name = ['Enter the full name.'];
  } else if ([...name].length > NAME_MAX) {
    errors.full_name = [`The name is longer than ${NAME_MAX} characters.`];
  } else if (!hasLetters(name)) {
    errors.full_name = ['The name has no letters or digits in it.'];
  }

  const age = values.age;

  if (age === null || age === undefined || age === '') {
    if (form.required.age) errors.age = ['Enter the age.'];
  } else if (!(Number.isInteger(age) || (typeof age === 'string' && /^\d+$/.test(age))) || Number(age) > AGE_MAX || Number(age) < 0) {
    errors.age = [`The age is a whole number from 0 to ${AGE_MAX}.`];
  }

  const lists: Array<[Field, Option[], string, string]> = [
    ['condition', form.conditions, 'Choose a condition.', 'That condition is not on the list.'],
    ['region', form.regions, 'Choose a region.', 'That region is not on the list.'],
  ];

  for (const [field, options, missing, offList] of lists) {
    const value = text(values[field]).trim();

    if (value === '') {
      if (form.required[field]) errors[field] = [missing];
    } else if (!accepts(options, value)) {
      errors[field] = [offList];
    }
  }

  const consent = text(values.consent_status);

  if (consent === '' || consent === 'unknown') {
    if (form.required.consent) errors.consent_status = ['Say whether the person consented.'];
  } else if (consent !== 'yes' && consent !== 'no') {
    errors.consent_status = ['Consent is yes or no.'];
  }

  for (const [field, max] of [['consent_note', NOTE_MAX], ['notes', NOTES_MAX]] as const) {
    const value = values[field];

    if (value === null || value === undefined) continue;
    if (typeof value !== 'string') errors[field] = ['This is text.'];
    else if ([...value].length > max) errors[field] = [`Keep this under ${max} characters.`];
  }

  return errors;
}

/** What is wrong with setting a clip aside; nothing when all is well. A reason from the list is required. */
export function validateDiscard(form: TagForm, reason: string, note?: string | null): FieldErrors {
  const errors: FieldErrors = {};

  if (reason.trim() === '') errors.reason = ['Choose why this clip is set aside.'];
  else if (!accepts(form.discard_reasons, reason.trim())) errors.reason = ['That reason is not on the list.'];

  if (note !== null && note !== undefined && [...note].length > NOTE_MAX) errors.note = [`Keep this under ${NOTE_MAX} characters.`];

  return errors;
}

/**
 * The clip's name from the template and its values (02, section 3). A value becomes upper case
 * with what is not a letter, a digit or an underline taken out; a value that is empty (the age,
 * usually) takes its separator with it. The extension is the file's own.
 */
export function filename(form: TagForm, values: TagValues, clipTag: string, extension: string): string {
  const age = values.age;
  const parts: Record<string, string> = {
    FULLNAME: slug(values.full_name),
    AGE: age === null || age === undefined || age === '' ? '' : String(Math.trunc(Number(age))),
    CONDITION: slug(values.condition),
    REGION: slug(values.region),
    CLIPTAG: slug(clipTag),
  };

  let name = form.filename_template;

  for (const [token, value] of Object.entries(parts)) {
    // An empty value goes with the separator in front of it, so that no "__" is left behind
    name = value === '' ? name.replace(new RegExp(`_?\\{${token}\\}`, 'g'), '') : name.replaceAll(`{${token}}`, value);
  }

  return name.replace(/^_+/, '') + '.' + extension.replace(/^\.+/, '');
}

/** The file's extension, lower case and without its dot; `mp4` when the name has none */
export function extensionOf(path: string): string {
  const name = path.replaceAll('\\', '/').split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(dot + 1).toLowerCase() : 'mp4';
}
