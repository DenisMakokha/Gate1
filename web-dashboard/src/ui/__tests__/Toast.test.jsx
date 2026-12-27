import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ToastProvider, useToast } from '../Toast';

function SaveButton() {
  const toast = useToast();

  return (
    <button type="button" onClick={() => toast.show('Saved')}>
      Save
    </button>
  );
}

describe('Toast', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('confirms what was just done, never stacks the same message, and goes after four seconds', () => {
    render(<ToastProvider><SaveButton /></ToastProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getAllByText('Saved')).toHaveLength(1);

    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('can be dismissed by hand', () => {
    render(<ToastProvider><SaveButton /></ToastProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('starts the four seconds again when the same message comes back meanwhile', () => {
    render(<ToastProvider><SaveButton /></ToastProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => vi.advanceTimersByTime(3000));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => vi.advanceTimersByTime(2000));

    expect(screen.getByText('Saved')).toBeInTheDocument();
  });
});
