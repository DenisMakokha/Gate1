// The form an editor fills in for a clip (02, section 3; 03, section 5), as the agent keeps its
// rules: what the server checks a save against, said the way the server says it, so that the
// window can mark what is wrong while the person types and show the name a clip will be given,
// without asking first. The server is the one that decides: it names the file.

export type Field = 'full_name' | 'age' | 'condition' | 'region';

export type Option = { value: string; label: string };

/** How a field with a list is filled: typed into, the list offered as suggestions (the default), or chosen from the list alone */
export type FieldKind = 'typed' | 'chosen';

export type FieldSetup = { label: string; kind?: FieldKind };

/** The six settings of the form, as a device is told them (03, section 2) */
export type TagForm = {
  required: Record<Field | 'consent', boolean>;
  fields: Record<Field | 'consent', FieldSetup>;
  conditions: Option[];
  regions: Option[];
  discard_reasons: Option[];
  filename_template: string;
};

/** The fields with a list, and their lists' names in the form */
export const LISTED = ['condition', 'region'] as const;

export type Listed = (typeof LISTED)[number];

export const DEFAULT_FIELDS: TagForm['fields'] = {
  full_name: { label: 'Full name' },
  age: { label: 'Age' },
  condition: { label: 'Condition', kind: 'typed' },
  region: { label: 'Region', kind: 'typed' },
  consent: { label: 'Consent' },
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
    fields: { ...DEFAULT_FIELDS },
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

  // What each field is called, and how the two with lists are filled (since 31 December 2026): said field by field, the default elsewhere
  if (said.fields && typeof said.fields === 'object') {
    for (const field of Object.keys(DEFAULT_FIELDS) as Array<keyof TagForm['fields']>) {
      const told = (said.fields as Record<string, unknown>)[field];

      if (!told || typeof told !== 'object') continue;

      const label = (told as FieldSetup).label;
      const kind = (told as FieldSetup).kind;

      if (typeof label === 'string' && label.trim() !== '') form.fields[field] = { ...form.fields[field], label: label.trim() };
      // A kind is the two with lists' alone; one that is not the two changes nothing
      if ((kind === 'typed' || kind === 'chosen') && (field === 'condition' || field === 'region')) form.fields[field] = { ...form.fields[field], kind };
    }
  }

  return form;
}

/** Whether a value is one of a list's. An empty list takes any value that is not empty. */
export function accepts(options: Option[], value: string): boolean {
  return options.length === 0 || options.some((option) => option.value === value);
}

/** How a field with a list is filled: typed into unless the administrator set it to the list alone */
export function kindOf(form: TagForm, field: Listed): FieldKind {
  return form.fields[field]?.kind === 'chosen' ? 'chosen' : 'typed';
}

/** What a field is called on the form, as the administrator named it; the default when nothing was named */
export function labelOf(form: TagForm, field: Field | 'consent'): string {
  return form.fields[field]?.label?.trim() || DEFAULT_FIELDS[field].label;
}

/** Whether a field with a list takes a value: any that is not empty when typed into; one of the list's when chosen */
export function takes(form: TagForm, field: Listed, value: string): boolean {
  return kindOf(form, field) === 'typed' ? value !== '' : accepts(form[`${field}s`], value);
}

/**
 * The values as they are sent, as the server keeps them: the text of each field trimmed, and a
 * condition or a region spelled as the list spells it when it would be named as one of the list's
 * is (`NAIROBI` as `nairobi`); a value on no list is left as typed.
 */
export function settled(form: TagForm, values: TagValues): TagValues {
  const out: TagValues = { ...values };

  for (const field of ['full_name', 'age', 'condition', 'region'] as Field[]) {
    if (typeof out[field] === 'string') out[field] = (out[field] as string).trim();
  }

  for (const field of LISTED) {
    const value = out[field];

    if (typeof value !== 'string' || value === '') continue;

    const named = slug(value);
    const onTheList = form[`${field}s`].find((option) => slug(option.value) === named);

    if (onTheList) out[field] = onTheList.value;
  }

  return out;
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

/** What is wrong with a clip's values; nothing when all is well. Only what the form asks is taken. The values are read as they are sent (settled). */
export function validate(form: TagForm, asked: TagValues): FieldErrors {
  const values = settled(form, asked);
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

  for (const field of LISTED) {
    const value = text(values[field]).trim();
    const label = labelOf(form, field);

    if (value === '') {
      if (form.required[field]) errors[field] = [kindOf(form, field) === 'typed' ? `Enter the ${label}.` : `Choose a ${label}.`];
    } else if (!takes(form, field, value)) {
      errors[field] = [`That ${label} is not on the list.`];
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

/** A file's name read back into the form's values, as the server reads it (TagForm::readName): null when the name fits nothing */
export type ReadName = { full_name: string; age: string | null; condition: string; region: string; clip_tag: string | null };

const words = (value: string): string => value.replaceAll('_', ' ').toLowerCase().replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

/**
 * A file's name read back into the form's values by the template (02, section 3), as the server
 * reads it: `MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4` is Mary Wanjiku, 34, asthma, nairobi,
 * clip 7F3A91C2. Each field where the template puts it; the lists' values first, then any words
 * (a value typed into a field and on no list); an empty field absent with its underline, as the
 * template writes it; a value on a list spelled as the list spells it; a name's words capitalised
 * as a person writes them. Null when the name fits nothing. Since 31 December 2026: until then
 * nothing read a name here, and the form opened empty for a file already renamed by hand.
 */
export function readName(form: TagForm, filename: string): ReadName | null {
  const stem = filename.replaceAll('\\', '/').split('/').pop() ?? filename;
  const withoutExtension = stem.replace(/\.[A-Za-z0-9]+$/, '');
  const passes = [true, false];

  for (const listsAlone of passes) {
    const found = withoutExtension.match(new RegExp(`^${patternOf(form, listsAlone)}$`, 'i'));

    if (found?.groups) return fromParts(found.groups, form);
  }

  // The rule before there was a template: the last three parts are the age, the condition and the region, a tag may follow
  const legacy = withoutExtension.match(/^(?<FULLNAME>[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*?)_(?<AGE>\d+)_(?<CONDITION>[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?)_(?<REGION>[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?)(?:__(?<CLIPTAG>[A-Za-z0-9]+))?$/i);

  return legacy?.groups ? fromParts(legacy.groups, form) : null;
}

/** The template as a pattern: its signs as themselves, each field a group that may be absent with its underline (but the tag). */
function patternOf(form: TagForm, listsAlone: boolean): string {
  const pieces = form.filename_template.split(/(\{[A-Z]+\})/).filter((piece) => piece !== '');
  let pattern = '';
  let firstOpen = false;

  pieces.forEach((piece, at) => {
    const token = piece.match(/^\{([A-Z]+)\}$/);

    if (token) {
      const name = token[1];
      const value = `(?<${name}>${valuePattern(form, name, listsAlone)})`;
      const mayBeAbsent = name !== 'CLIPTAG' && (listsAlone || name !== 'AGE');
      const singleUnderline = pattern.endsWith('\\_') && !pattern.endsWith('\\_\\_');

      if (mayBeAbsent && pattern.endsWith('(?:_)?')) {
        pattern = `${pattern.slice(0, -6)}(?:_${value})?`;
      } else if (mayBeAbsent && singleUnderline) {
        pattern = `${pattern.slice(0, -2)}(?:_${value})?`;
      } else if (mayBeAbsent && pattern === '' && typeof pieces[at + 1] === 'string' && pieces[at + 1]!.startsWith('_') && !pieces[at + 1]!.startsWith('__')) {
        pattern += `${value}?`;
        firstOpen = true;
      } else {
        pattern += value;
      }

      return;
    }

    // After a first field that may be empty, the underline that follows it may be gone with it
    pattern += firstOpen ? `(?:_)?${escape(piece.slice(1))}` : escape(piece);
    firstOpen = false;
  });

  return pattern;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What a field's value may be in a name: a list's values when the field has one and the pass is the lists alone; else words of letters and digits, a name's every word starting with a letter. */
function valuePattern(form: TagForm, token: string, listsAlone: boolean): string {
  if (token === 'CLIPTAG') return '[A-Za-z0-9]+';
  if (token === 'AGE') return '\\d+';

  // In the loose pass the condition takes its words long and the region short, so that a value of several words stays whole
  const words = token === 'FULLNAME' ? '[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z][A-Za-z0-9]*)*?' : token === 'CONDITION' ? '[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*' : '[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*?';
  const field = token.toLowerCase();
  const list = field === 'condition' ? form.conditions : field === 'region' ? form.regions : [];

  if (list.length === 0) return words;

  // The longest first, so that a value that begins as another does not lose its tail
  const values = list.map((option) => escape(slug(option.value).toLowerCase())).sort((a, b) => b.length - a.length);

  return listsAlone ? values.join('|') : [...values, words].join('|');
}

/** The name's parts as the form's values, each list's value spelled as the list spells it */
function fromParts(parts: Record<string, string | undefined>, form: TagForm): ReadName {
  const read = { full_name: words(parts.FULLNAME ?? ''), age: parts.AGE ?? null, condition: words(parts.CONDITION ?? ''), region: words(parts.REGION ?? ''), clip_tag: parts.CLIPTAG ? parts.CLIPTAG.toUpperCase() : null };
  const settledValues = settled(form, read);

  return { ...read, condition: String(settledValues.condition ?? read.condition), region: String(settledValues.region ?? read.region) };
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
