import { describe, expect, it } from 'vitest';
import { cardOrder, cardParts, duration, fieldText, manifestText, queryOf } from '../broadcast';

describe('the Broadcast search as the server takes it', () => {
  it('leaves out what was not filled in, and asks for the flagged only when asked', () => {
    expect(queryOf({ q: ' grace ', condition: '', region: null, age_min: '', age_max: '60' })).toEqual({ q: ' grace ', age_max: '60' });
  });

  it('names what was taken, with what to check it against, as a file the desk can read', () => {
    const text = manifestText({ manifest: [{ media_id: 'MED-1', sha256: 'abc', size_bytes: 1500, filename: 'A.mp4' }, { media_id: 'MED-2', sha256: 'def', size_bytes: 20, filename: 'B.mp4' }], missing: [] });

    expect(text).toBe('# media_id  sha256  size_bytes  filename\nMED-1  abc  1500  A.mp4\nMED-2  def  20  B.mp4\n');
    expect(manifestText({})).toBe('# media_id  sha256  size_bytes  filename\n');
  });

  it('says a field as a person reads it', () => {
    expect(fieldText('event', { event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' } })).toBe('Nairobi 2027');
    expect(fieldText('age', { age: 34 }, { years: 'years' })).toBe('34 years');
    expect(fieldText('full_name', { full_name: null })).toBe('—');
    expect(fieldText('region', {})).toBe('—');
  });

  it('reads the code first and the day last on a card, keeping the server’s order between', () => {
    expect(cardOrder(['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'])).toEqual(['clip_tag', 'full_name', 'age', 'condition', 'region', 'event', 'date']);
    expect(cardOrder(['event', 'date', 'clip_tag'])).toEqual(['clip_tag', 'event', 'date']);
    expect(cardOrder([])).toEqual([]);
  });

  it('reads a card in three lines over the visible fields only, and never says the code twice', () => {
    const clip = { media_id: 'MED-1', clip_tag: 'C0001', full_name: 'Grace Wanjiru', age: 34, condition: 'asthma', region: 'nairobi', event: { name: 'Nairobi 2027' }, date: '2026-12-28' };
    const textOf = (field) => fieldText(field, clip, { years: 'years' });

    expect(cardParts(['full_name', 'age', 'condition', 'region', 'event', 'date', 'clip_tag'], clip, textOf, '1.40 GB'))
      .toEqual({ title: 'Grace Wanjiru', who: 'C0001 · 34 years · asthma · nairobi', when: 'Nairobi 2027 · 2026-12-28 · 1.40 GB' });
    // The name is not theirs to see: the code is the title, and the rest is still in the server's order
    expect(cardParts(['event', 'date', 'clip_tag'], clip, textOf, '1.40 GB')).toEqual({ title: 'C0001', who: '', when: 'Nairobi 2027 · 2026-12-28 · 1.40 GB' });
    expect(cardParts(['clip_tag', 'region', 'age'], clip, textOf, null)).toEqual({ title: 'C0001', who: 'nairobi · 34 years', when: '' });
    expect(cardParts(['clip_tag', 'age', 'condition', 'region'], clip, textOf, null)).toEqual({ title: 'C0001', who: '34 years · asthma · nairobi', when: '' });
    // A person whose name and code are not known
    expect(cardParts(['full_name', 'clip_tag'], { media_id: 'MED-9', full_name: null, clip_tag: null }, (field) => fieldText(field, {}), '2 MB')).toEqual({ title: 'MED-9', who: '', when: '2 MB' });
  });

  it('writes a duration as a player does', () => {
    expect(duration(95)).toBe('1:35');
    expect(duration(3725)).toBe('1:02:05');
    expect(duration(null)).toBeNull();
  });
});
