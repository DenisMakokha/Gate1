import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Timestamp } from '../Timestamp';
import { absoluteTime, relativeTime, timeUntil } from '../format';

const NOW = new Date('2026-12-27T14:02:04Z');
const ago = (seconds) => new Date(NOW.getTime() - seconds * 1000);

describe('Timestamp', () => {
  it('is relative while fresh, with the full moment in a tooltip', () => {
    render(<Timestamp value={ago(4)} now={NOW} />);
    const four = screen.getByText('4 s ago');
    expect(four).toHaveAttribute('title');
    expect(four).toHaveAttribute('datetime', ago(4).toISOString());
  });

  it.each([
    [1, 'just now'],
    [59, '59 s ago'],
    [60 * 12, '12 min ago'],
    [3600 * 3, '3 h ago'],
  ])('reads %s seconds as %s', (seconds, text) => {
    expect(relativeTime(ago(seconds), NOW.getTime())).toBe(text);
  });

  it('writes an older moment the same way on every machine, in the viewer\'s own time', () => {
    const old = new Date(2026, 11, 20, 12, 30);

    expect(relativeTime(old, NOW.getTime())).toBe('20 Dec 2026, 12:30');
    expect(absoluteTime(old)).toBe('20 Dec 2026, 12:30');
    expect(absoluteTime('2026-12-27T14:02:00Z')).toMatch(/^27 Dec 2026, \d\d:\d\d$/);
  });

  it('speaks of a moment still to come, and says so when there is none', () => {
    expect(timeUntil(new Date(NOW.getTime() + 30_000), NOW.getTime())).toBe('in 30 s');
    render(<Timestamp value="not a date" now={NOW} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
