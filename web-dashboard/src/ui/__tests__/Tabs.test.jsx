import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs } from '../Tabs';

const tabs = [
  { key: 'cleanup', label: 'Local cleanup' },
  { key: 'removals', label: 'Removal requests', count: 2 },
  { key: 'retention', label: 'Retention', count: 0 },
];

describe('Tabs', () => {
  it('says which tab is chosen by the reader’s tools, and each tab names its panel', () => {
    render(<Tabs id="protection" tabs={tabs} value="cleanup" onChange={() => undefined} aria-label="Data protection" />);

    expect(screen.getByRole('tablist', { name: 'Data protection' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Local cleanup' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Local cleanup' })).toHaveAttribute('aria-controls', 'protection-cleanup-panel');
    expect(screen.getByRole('tab', { name: /Removal requests/ })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: /Removal requests/ })).toHaveAttribute('tabindex', '-1');
  });

  it('shows a count beside its word, and nothing for none', () => {
    render(<Tabs tabs={tabs} value="removals" onChange={() => undefined} />);

    expect(screen.getByRole('tab', { name: /Removal requests/ })).toHaveTextContent('2');
    expect(screen.getByRole('tab', { name: 'Local cleanup' })).not.toHaveTextContent(/\d/);
  });

  it('chooses on a click, and moves with the arrow keys', async () => {
    const onChange = vi.fn();
    render(<Tabs tabs={tabs} value="cleanup" onChange={onChange} />);

    await userEvent.click(screen.getByRole('tab', { name: /Removal requests/ }));
    expect(onChange).toHaveBeenLastCalledWith('removals');

    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('retention');

    await userEvent.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('retention');

    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('cleanup');
  });
});
