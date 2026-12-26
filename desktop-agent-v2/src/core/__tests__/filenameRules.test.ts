import { describe, expect, it } from 'vitest';
import { validateFilename } from '../filenameRules';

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
