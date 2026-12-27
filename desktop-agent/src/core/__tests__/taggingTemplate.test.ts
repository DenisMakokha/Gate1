import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEMPLATE, accepts, defaultForm, extensionOf, filename, readForm, slug, validate, validateDiscard,
  type TagForm, type TagValues,
} from '../tagging/template';

// The same cases as the server's own (backend/tests/Unit/Support/TagFormTest.php): the two must
// refuse and name alike, or the window would say one thing and the server another.

const good = (): TagValues => ({ full_name: 'Mary Wanjiku', age: 34, condition: 'asthma', region: 'nairobi', consent_status: 'yes' });

function form(over: Partial<TagForm> = {}): TagForm {
  return { ...defaultForm(), ...over };
}

describe('the form as the server tells it', () => {
  it('is the default where the server has said nothing', () => {
    expect(readForm(undefined)).toEqual(defaultForm());
    expect(readForm('asthma')).toEqual(defaultForm());
    expect(readForm({})).toEqual(defaultForm());
  });

  it('takes what the server says, and fills what is missing', () => {
    const told = readForm({
      required: { full_name: false, age: 'yes', condition: true, region: false, consent: true },
      conditions: [{ value: 'asthma', label: 'Asthma' }, { value: 'flu' }, 'no'],
      regions: null,
      filename_template: ' {FULLNAME}_{CLIPTAG} ',
    });

    expect(told.required).toEqual({ full_name: false, age: false, condition: true, region: false, consent: true });
    expect(told.conditions).toEqual([{ value: 'asthma', label: 'Asthma' }, { value: 'flu', label: 'flu' }]);
    expect(told.regions).toEqual(defaultForm().regions);
    expect(told.discard_reasons).toEqual(defaultForm().discard_reasons);
    expect(told.filename_template).toBe(' {FULLNAME}_{CLIPTAG} ');
  });
});

describe('what is wrong with a save', () => {
  it('nothing, when every field the form asks for is filled', () => {
    expect(validate(form(), good())).toEqual({});
    expect(validate(form(), { ...good(), consent_note: null, notes: 'Came with her sister.' })).toEqual({});
    expect(validate(form(), { ...good(), age: '34' })).toEqual({});
    expect(validate(form(), { ...good(), age: 0 })).toEqual({});
    expect(validate(form(), { ...good(), age: 200 })).toEqual({});
    expect(validate(form(), { ...good(), consent_status: 'no' })).toEqual({});
  });

  it('a required field that is empty', () => {
    const errors = validate(form(), { age: 34 });

    expect(errors.full_name).toEqual(['Enter the full name.']);
    expect(errors.condition).toEqual(['Choose a condition.']);
    expect(errors.region).toEqual(['Choose a region.']);
    expect(errors.consent_status).toEqual(['Say whether the person consented.']);
  });

  it('only what the form asks: a field not required may be left, and one required may not', () => {
    const loose = form({ required: { full_name: false, age: true, condition: false, region: false, consent: false } });

    expect(validate(loose, { full_name: 'Mary Wanjiku' }).age).toEqual(['Enter the age.']);
    expect(validate(loose, { age: 40, consent_status: 'unknown' })).toEqual({});
  });

  it('a field the form does not have', () => {
    expect(validate(form(), { age: 40, height: 170 } as TagValues).values).toEqual(['The form has no field named height.']);
  });

  it.each([-1, 3.5, 'nine', '34 years', 201, '-4'])('an age that is not a whole number under 200: %j', (age) => {
    expect(validate(form(), { ...good(), age }).age).toEqual(['The age is a whole number from 0 to 200.']);
  });

  it('a value that is not on its list', () => {
    expect(validate(form(), { ...good(), condition: 'flu' }).condition).toEqual(['That condition is not on the list.']);
    expect(validate(form(), { ...good(), region: 'Kisumu' }).region).toEqual(['That region is not on the list.']);
    expect(accepts([], 'flu')).toBe(true);
  });

  it('consent is yes or no', () => {
    expect(validate(form(), { ...good(), consent_status: 'maybe' }).consent_status).toEqual(['Consent is yes or no.']);
    expect(validate(form(), { ...good(), consent_status: 'unknown' }).consent_status).toEqual(['Say whether the person consented.']);
  });

  it('a name that cannot name a file, or is too long', () => {
    expect(validate(form(), { ...good(), full_name: '! - ?' }).full_name).toEqual(['The name has no letters or digits in it.']);
    expect(validate(form(), { ...good(), full_name: 'a'.repeat(121) }).full_name).toEqual(['The name is longer than 120 characters.']);
    // The server writes a name of another script in Latin letters, so the window refuses none of them
    expect(validate(form(), { ...good(), full_name: 'Мария' }).full_name).toBeUndefined();
  });

  it('a note that is not text, or too long', () => {
    expect(validate(form(), { ...good(), consent_note: 'a'.repeat(501) }).consent_note).toEqual(['Keep this under 500 characters.']);
    expect(validate(form(), { ...good(), notes: 12 }).notes).toEqual(['This is text.']);
  });
});

describe('what is wrong with setting a clip aside', () => {
  it('a reason from the list is needed', () => {
    expect(validateDiscard(form(), '').reason).toEqual(['Choose why this clip is set aside.']);
    expect(validateDiscard(form(), 'bored').reason).toEqual(['That reason is not on the list.']);
    expect(validateDiscard(form(), 'duplicate', 'a'.repeat(501)).note).toEqual(['Keep this under 500 characters.']);
    expect(validateDiscard(form(), 'duplicate', 'The same clip is on SD-015.')).toEqual({});
  });
});

describe('the name a clip is given', () => {
  it('is made from the template and the values, with the clip\'s tag', () => {
    expect(filename(form(), good(), '7F3A91C2', 'mp4')).toBe('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4');
  });

  it('leaves out an empty value with its separator', () => {
    expect(filename(form(), { full_name: 'Mary Wanjiku', condition: 'asthma', region: 'nairobi' }, '7F3A91C2', '.MP4')).toBe('MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2.MP4');
    expect(filename(form(), { full_name: 'Otto' }, '7F3A91C2', 'mp4')).toBe('OTTO__7F3A91C2.mp4');
  });

  it('takes out what a file cannot be named with', () => {
    expect(slug('Jean-Pierre Müller!')).toBe('JEANPIERRE_MULLER');
    expect(slug('! - ?')).toBe('');
    expect(filename(form(), { full_name: 'Jean-Pierre Müller!', age: 60, condition: 'Diabetes', region: 'Nairobi' }, 'a1b2c3d4', 'mov')).toBe('JEANPIERRE_MULLER_60_DIABETES_NAIROBI__A1B2C3D4.mov');
  });

  it('follows an administrator\'s template', () => {
    expect(filename(form({ filename_template: '{CLIPTAG}-{FULLNAME}' }), good(), '7F3A91C2', 'mp4')).toBe('7F3A91C2-MARY_WANJIKU.mp4');
  });

  it('takes the extension from the file itself', () => {
    expect(extensionOf('D:/Gate1/SD-014/C0001.MP4')).toBe('mp4');
    expect(extensionOf('/Volumes/Work/clip.mov')).toBe('mov');
    expect(extensionOf('/Volumes/Work/noext')).toBe('mp4');
    expect(extensionOf('/Volumes/Work/.hidden')).toBe('mp4');
  });
});
