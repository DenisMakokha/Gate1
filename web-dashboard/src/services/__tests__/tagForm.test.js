import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEMPLATE, KEYS, SAMPLE, formFromSettings, makeValue, nameFrom, optionsProblem, problems, sameForm, settingsFromForm, slug,
  templateProblem,
} from '../tagForm';

// The same cases as the server's own (backend/tests/Unit/Support/TagFormTest.php), so that the two
// tell a template's story the same way; the server's is the one that names the files.
const mary = { full_name: 'Mary Wanjiku', age: 34, condition: 'asthma', region: 'nairobi' };

describe('the name a template makes', () => {
  it('is made from the values, upper case, joined by underlines, with the clip\'s tag', () => {
    expect(nameFrom(DEFAULT_TEMPLATE, mary, '7F3A91C2')).toBe('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2');
  });

  it('leaves out an empty value with its separator', () => {
    expect(nameFrom(DEFAULT_TEMPLATE, { full_name: 'Mary Wanjiku', condition: 'asthma', region: 'nairobi' }, '7F3A91C2'))
      .toBe('MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2');
    expect(nameFrom(DEFAULT_TEMPLATE, { full_name: 'Otto' }, '7F3A91C2')).toBe('OTTO__7F3A91C2');
  });

  it('takes out what a file cannot be named with', () => {
    expect(slug('Jean-Pierre Müller!')).toBe('JEANPIERRE_MULLER');
    expect(slug('! - ?')).toBe('');
    expect(nameFrom(DEFAULT_TEMPLATE, { full_name: 'Jean-Pierre Müller!', age: 60, condition: 'Diabetes', region: 'Nairobi' }, 'a1b2c3d4'))
      .toBe('JEANPIERRE_MULLER_60_DIABETES_NAIROBI__A1B2C3D4');
  });

  it('follows an administrator\'s template', () => {
    expect(nameFrom('{CLIPTAG}-{FULLNAME}', mary, '7F3A91C2')).toBe('7F3A91C2-MARY_WANJIKU');
  });

  it('is shown for the example while nothing is typed yet', () => {
    expect(nameFrom(DEFAULT_TEMPLATE, SAMPLE, SAMPLE.clipTag)).toBe('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2');
  });
});

describe('what is wrong with a template, in the server\'s words', () => {
  it('nothing, when it names the clip\'s tag and only known fields', () => {
    expect(templateProblem(DEFAULT_TEMPLATE)).toBeNull();
    expect(templateProblem('{FULLNAME}-{CLIPTAG}.final')).toBeNull();
  });

  it.each([
    ['  ', 'The template is empty.'],
    ['{FULLNAME}_{AGE}', 'The template needs {CLIPTAG}: it is what makes no two clips share a name.'],
    ['{FULLNAME}_{NAME}_{CLIPTAG}', 'The template has braces around something that is not a field. The fields are {FULLNAME} {AGE} {CONDITION} {REGION} {CLIPTAG}.'],
    ['{FULLNAME}/{CLIPTAG}', 'The template has a character a file cannot be named with. Use letters, digits, _ . - and the fields in braces.'],
    ['{FULLNAME}_{FULLNAME}_{CLIPTAG}', 'The template names {FULLNAME} twice.'],
  ])('%j is refused: %s', (template, sentence) => {
    expect(templateProblem(template)).toBe(sentence);
  });
});

describe('what is wrong with a list, in the server\'s words', () => {
  /** An option whose short name is written by hand when one is given, and made from its name otherwise. */
  const option = (label, value) => (value === undefined ? { label, value: makeValue(label), valueWritten: false } : { label, value, valueWritten: true });

  it('nothing, when every option has its own short name; an empty list will do', () => {
    expect(optionsProblem([])).toBeNull();
    expect(optionsProblem([option('Asthma'), option('Flu', 'influenza')])).toBeNull();
  });

  it('an option without a short name, or two with the same one', () => {
    expect(optionsProblem([{ label: '...', value: '', valueWritten: false }])).toBe('Every option needs a value.');
    expect(optionsProblem([{ label: 'Asthma', value: '', valueWritten: true }])).toBe('Every option needs a value.');
    expect(optionsProblem([option('Asthma'), option('ASTHMA', 'asthma')])).toBe('Two options have the value asthma.');
    expect(optionsProblem([option('A'.repeat(61))])).toBe('An option has a value longer than 60 characters.');
  });

  it('the short name is made from what the editor sees', () => {
    expect(makeValue('High Blood Pressure')).toBe('high_blood_pressure');
    expect(makeValue('  Flu ')).toBe('flu');
    expect(makeValue('...')).toBe('');
  });
});

describe('the form and the server\'s rows', () => {
  const rows = [
    { key: KEYS.required, value: { full_name: true, age: true, condition: false, region: true, consent: true } },
    { key: KEYS.conditions, value: [{ value: 'asthma', label: 'Asthma' }, { value: 'flu', label: 'Influenza' }] },
    { key: KEYS.template, value: '{FULLNAME}_{CLIPTAG}' },
  ];

  it('is read from what is there, with the defaults for what is not', () => {
    const form = formFromSettings(rows);

    expect(form.required).toEqual({ full_name: true, age: true, condition: false, region: true, consent: true });
    expect(form.conditions).toEqual([
      { id: expect.any(String), label: 'Asthma', value: 'asthma', valueWritten: true },
      { id: expect.any(String), label: 'Influenza', value: 'flu', valueWritten: true },
    ]);
    expect(form.regions).toEqual([]);
    expect(form.template).toBe('{FULLNAME}_{CLIPTAG}');

    const bare = formFromSettings([]);
    expect(bare.required).toEqual({ full_name: true, age: false, condition: true, region: true, consent: true });
    expect(bare.template).toBe(DEFAULT_TEMPLATE);
    expect(formFromSettings(undefined).conditions).toEqual([]);
  });

  it('goes back as the six settings, without a row left empty', () => {
    const form = formFromSettings(rows);
    form.conditions.push({ id: 'new', label: '  High Blood Pressure ', value: '', valueWritten: false }, { id: 'empty', label: '', value: '' });

    expect(settingsFromForm(form)).toEqual([
      { key: KEYS.required, value: { full_name: true, age: true, condition: false, region: true, consent: true } },
      { key: KEYS.fields, value: { full_name: { label: 'Full name' }, age: { label: 'Age' }, condition: { label: 'Condition', kind: 'typed' }, region: { label: 'Region', kind: 'typed' }, consent: { label: 'Consent' } } },
      { key: KEYS.conditions, value: [{ value: 'asthma', label: 'Asthma' }, { value: 'flu', label: 'Influenza' }, { value: 'high_blood_pressure', label: 'High Blood Pressure' }] },
      { key: KEYS.regions, value: [] },
      { key: KEYS.discardReasons, value: [] },
      { key: KEYS.template, value: '{FULLNAME}_{CLIPTAG}' },
    ]);
  });

  it('is the same until something is changed', () => {
    const saved = formFromSettings(rows);
    const form = formFromSettings(rows);

    expect(sameForm(form, saved)).toBe(true);

    // A row added and left empty changes nothing
    form.conditions.push({ id: 'empty', label: '', value: '' });
    expect(sameForm(form, saved)).toBe(true);

    form.template = '{FULLNAME}_{REGION}_{CLIPTAG}';
    expect(sameForm(form, saved)).toBe(false);
  });

  it('says which setting is wrong before anything is sent', () => {
    const form = formFromSettings(rows);

    expect(problems(form)).toEqual({});

    form.template = '{FULLNAME}';
    // A row whose short name is still made from its name
    form.conditions.push({ id: 'x', label: 'Asthma', value: '', valueWritten: false });

    expect(problems(form)).toEqual({
      [KEYS.conditions]: 'Two options have the value asthma.',
      [KEYS.template]: 'The template needs {CLIPTAG}: it is what makes no two clips share a name.',
    });
  });
});
