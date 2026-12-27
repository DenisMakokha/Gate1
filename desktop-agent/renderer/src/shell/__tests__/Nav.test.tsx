// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Nav, tabAsked } from '../Nav';

afterEach(cleanup);

describe('the way around the window', () => {
  it('always shows the four sections, with the one you are in marked', () => {
    const onChange = vi.fn();

    render(<Nav value="sync" onChange={onChange} />);

    const nav = screen.getByRole('navigation', { name: 'Sections' });
    const sections = Array.from(nav.querySelectorAll('button')).map((button) => button.textContent);

    expect(sections).toEqual(['Today', 'Sync', 'Issues', 'Settings']);
    expect(screen.getByRole('button', { name: 'Sync' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Today' })).not.toHaveAttribute('aria-current');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onChange).toHaveBeenCalledWith('settings');
  });

  it('says how many issues wait, before anyone looks', () => {
    render(<Nav value="today" onChange={() => undefined} issues={2} />);

    expect(screen.getByRole('button', { name: 'Issues, 2 waiting' })).toHaveTextContent('Issues2');
  });

  it('says how many clips need a look on Sync, and otherwise how many are still to go', () => {
    const look = render(<Nav value="today" onChange={() => undefined} sync={{ failed: 2, going: 5 }} />);

    expect(screen.getByRole('button', { name: 'Sync, 2 clips need a look' })).toHaveTextContent('Sync2');
    look.unmount();

    render(<Nav value="today" onChange={() => undefined} sync={{ failed: 0, going: 3 }} />);

    expect(screen.getByRole('button', { name: 'Sync, 3 still to go' })).toHaveTextContent('Sync3');
  });

  it('says nothing of Sync when nothing goes and nothing needs a look', () => {
    render(<Nav value="sync" onChange={() => undefined} sync={{ failed: 0, going: 0 }} />);

    expect(screen.getByRole('button', { name: 'Sync' })).toHaveTextContent('Sync');
  });

  it('says nothing of issues when there are none', () => {
    render(<Nav value="issues" onChange={() => undefined} issues={0} />);

    expect(screen.getByRole('button', { name: 'Issues' })).toHaveTextContent('Issues');
  });

  it('reads the section an address asks for, and Today for anything else', () => {
    expect(tabAsked('?preview&tab=settings')).toBe('settings');
    expect(tabAsked('?preview&tab=nowhere')).toBe('today');
    expect(tabAsked('')).toBe('today');
  });
});
