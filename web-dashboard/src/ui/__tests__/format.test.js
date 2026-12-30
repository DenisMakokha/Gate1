import { describe, expect, it } from 'vitest';
import { calendarDay, formatBytes, parseDate, percent, relativeTime, timeOfDay } from '../format';

describe('formatBytes', () => {
  it('writes a size as the agent does, so one file reads the same on both surfaces', () => {
    expect(formatBytes(39_000_000_000)).toBe('36.3 GB');
    expect(formatBytes(10 * 1024 ** 3)).toBe('10.0 GB');
    expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.50 GB');
    expect(formatBytes(12 * 1024 ** 2)).toBe('12 MB');
    expect(formatBytes(1.25 * 1024 ** 2)).toBe('1.3 MB');
    expect(formatBytes(900 * 1024)).toBe('900 KB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(0)).toBe('0 B');
  });

  it('says nothing for a size it was not given', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes('nonsense')).toBe('—');
  });
});

describe('calendarDay', () => {
  it('writes a day the server names by its parts, whatever the viewer\'s clock or time zone', () => {
    expect(calendarDay('2026-12-28')).toBe('28 Dec 2026');
    expect(calendarDay('2027-01-03')).toBe('3 Jan 2027');
    expect(calendarDay('2026-12-28T23:30:00.000000Z')).toBe(new Date('2026-12-28T23:30:00.000Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
    expect(calendarDay(null)).toBe('—');
    expect(calendarDay('today')).toBe('—');
  });
});

describe('timeOfDay', () => {
  it('is the time of day of a server timestamp in the viewer\'s clock, or nothing', () => {
    const at = '2026-12-28T13:31:00.000000Z';

    expect(timeOfDay(at)).toBe(new Date('2026-12-28T13:31:00.000Z').toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
    expect(timeOfDay(null)).toBe('—');
    expect(timeOfDay('soon')).toBe('—');
  });
});

describe('percent', () => {
  it('is a whole percent, or nothing', () => {
    expect(percent(0.614)).toBe(61);
    expect(percent(1)).toBe(100);
    expect(percent(null)).toBeNull();
  });
});

describe('parseDate', () => {
  it('reads the server\'s timestamps, microseconds or not, as the same moment in every browser', () => {
    const expected = new Date('2026-12-28T01:02:12.638Z').getTime();

    expect(parseDate('2026-12-28T01:02:12.638224Z').getTime()).toBe(expected);
    expect(parseDate('2026-12-28T01:02:12.638Z').getTime()).toBe(expected);
    expect(parseDate('2026-12-28T01:02:12Z').getTime()).toBe(new Date('2026-12-28T01:02:12Z').getTime());
    expect(parseDate('2026-12-28T04:02:12.638224+03:00').getTime()).toBe(expected);
    expect(parseDate(new Date(expected))).toBeInstanceOf(Date);
    expect(relativeTime('2026-12-28T01:02:12.638224Z', expected + 4000)).toBe('4 s ago');
  });

  it('leaves a word that is not a moment invalid, as new Date would', () => {
    expect(Number.isNaN(parseDate('yesterday').getTime())).toBe(true);
  });
});
