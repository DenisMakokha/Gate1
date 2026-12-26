import { describe, expect, it } from 'vitest';
import { parseFilenameDetails, validateFilename } from '../filenameRules';

// The same rule the server applies: the last three parts are the age, the
// condition and the region, and everything before them is the name.
describe('parseFilenameDetails', () => {
  it('reads a complete name', () => {
    expect(parseFilenameDetails('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4')).toEqual({
      fullName: 'MARY WANJIKU',
      age: 34,
      condition: 'ASTHMA',
      region: 'NAIROBI',
    });
  });

  it('reads a name made of a single word', () => {
    expect(parseFilenameDetails('JOHN_61_HYPERTENSION_KISUMU.mov')).toEqual({
      fullName: 'JOHN',
      age: 61,
      condition: 'HYPERTENSION',
      region: 'KISUMU',
    });
  });

  it('reads a name of three words', () => {
    expect(parseFilenameDetails('PETER_KAMAU_MBUGUA_45_DIABETES_MOMBASA.mp4').fullName).toBe('PETER KAMAU MBUGUA');
  });

  it('finds no details in a name that was never renamed', () => {
    expect(parseFilenameDetails('FILE0001.MP4')).toEqual({ fullName: null, age: null, condition: null, region: null });
  });

  it('leaves the age out when it is not a number', () => {
    const details = parseFilenameDetails('JOHN_DOE_ABC_ASTHMA_NAIROBI.mp4');

    expect(details.age).toBeNull();
    expect(details.fullName).toBe('JOHN DOE');
  });

  it('leaves the age out when it is not a plausible age', () => {
    expect(parseFilenameDetails('JOHN_99999_ASTHMA_NAIROBI.mp4').age).toBeNull();
  });
});

// Convention: FULLNAME_AGE_CONDITION_REGION. The name may contain several parts.
describe('validateFilename', () => {
  it('accepts a complete name', () => {
    expect(validateFilename('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4')).toEqual({ status: 'ok', issues: [] });
  });

  it('accepts a name made of a single word', () => {
    expect(validateFilename('JOHN_52_CANCER_MOMBASA.mov').status).toBe('ok');
  });

  it('reports a missing extension as minor', () => {
    expect(validateFilename('JOHN_52_CANCER_MOMBASA')).toEqual({
      status: 'minor',
      issues: ['MISSING_EXTENSION'],
    });
  });

  it('reports spaces as minor', () => {
    expect(validateFilename('MARY WANJIKU_34_ASTHMA_NAIROBI.mp4')).toEqual({
      status: 'minor',
      issues: ['HAS_SPACES'],
    });
  });

  it('reports a non-numeric age as minor', () => {
    expect(validateFilename('JOHN_DOE_ABC_ASTHMA_NAIROBI.mp4')).toEqual({
      status: 'minor',
      issues: ['AGE_NOT_NUMERIC'],
    });
  });

  it('reports a name with fewer than four fields as major', () => {
    const result = validateFilename('JOHN_34_ASTHMA.mp4');

    expect(result.status).toBe('major');
    expect(result.issues).toEqual(expect.arrayContaining(['MISSING_FIELDS', 'MISSING_NAME']));
  });

  it('reports an empty name as major', () => {
    const result = validateFilename('');

    expect(result.status).toBe('major');
    expect(result.issues).toEqual(
      expect.arrayContaining(['MISSING_FIELDS', 'MISSING_NAME', 'MISSING_AGE', 'MISSING_CONDITION', 'MISSING_REGION']),
    );
  });

  it('treats a missing field as more severe than a cosmetic problem', () => {
    const result = validateFilename('JOHN 34 ASTHMA.mp4');

    expect(result.status).toBe('major');
    expect(result.issues).toContain('HAS_SPACES');
  });
});
