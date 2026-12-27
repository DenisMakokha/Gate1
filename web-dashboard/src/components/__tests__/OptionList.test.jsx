import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { OptionList } from '../OptionList';
import { newOption } from '../../services/tagForm';

function Harness({ options: initial, invalid = false }) {
  const [options, setOptions] = useState(initial);

  return (
    <>
      <OptionList id="list" name="Conditions" options={options} onChange={setOptions} invalid={invalid} />
      <output data-testid="kept">{JSON.stringify(options)}</output>
    </>
  );
}

const kept = () => JSON.parse(screen.getByTestId('kept').textContent);
const nameOf = (row) => within(row).getByRole('textbox', { name: /Shown to the editor/ });
const savedAs = (row) => within(row).getByRole('textbox', { name: /Saved as/ });
const rows = () => screen.getAllByRole('row').slice(1);

describe('a list of options an administrator keeps', () => {
  it('shows every option as it is kept, each input named by its column and row', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true), newOption('Influenza', 'flu', true)]} />);

    expect(screen.getByRole('table', { name: 'Conditions' })).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(nameOf(rows()[0])).toHaveValue('Asthma');
    expect(savedAs(rows()[0])).toHaveValue('asthma');
    expect(nameOf(rows()[1])).toHaveAccessibleName('Option 2 Shown to the editor');
    expect(savedAs(rows()[1])).toHaveValue('flu');
  });

  it('makes the short name from what the editor sees, until it is written by hand', () => {
    render(<Harness options={[newOption()]} />);

    fireEvent.change(nameOf(rows()[0]), { target: { value: 'High Blood Pressure' } });
    expect(savedAs(rows()[0])).toHaveValue('high_blood_pressure');

    fireEvent.change(savedAs(rows()[0]), { target: { value: 'hbp' } });
    fireEvent.change(nameOf(rows()[0]), { target: { value: 'High blood pressure (stage 2)' } });
    expect(savedAs(rows()[0])).toHaveValue('hbp');
  });

  it('never changes the short name of an option that is kept already', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true)]} />);

    fireEvent.change(nameOf(rows()[0]), { target: { value: 'Asthma (chronic)' } });

    expect(kept()[0]).toMatchObject({ label: 'Asthma (chronic)', value: 'asthma', valueWritten: true });
  });

  it('adds an empty option at the end, with the person in it', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add an option' }));

    expect(rows()).toHaveLength(2);
    expect(nameOf(rows()[1])).toHaveFocus();
    expect(nameOf(rows()[1])).toHaveValue('');
  });

  it('takes Enter to the next row, and adds one when there is none: Enter never leaves the list for the form', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true), newOption('Flu', 'flu', true)]} />);

    const enter = createEvent.keyDown(nameOf(rows()[0]), { key: 'Enter' });

    fireEvent(nameOf(rows()[0]), enter);

    expect(enter.defaultPrevented).toBe(true);
    expect(nameOf(rows()[1])).toHaveFocus();

    fireEvent.change(nameOf(rows()[1]), { target: { value: 'Influenza' } });
    fireEvent.keyDown(savedAs(rows()[1]), { key: 'Enter' });

    // The new row starts with its name
    expect(rows()).toHaveLength(3);
    expect(nameOf(rows()[2])).toHaveFocus();

    // Another key is left to the input
    const tab = createEvent.keyDown(savedAs(rows()[2]), { key: 'Tab' });

    fireEvent(savedAs(rows()[2]), tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('removes an option, and the focus goes to the one that took its place or to the way to add one', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true), newOption('Flu', 'flu', true)]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Asthma' }));

    expect(rows()).toHaveLength(1);
    expect(nameOf(rows()[0])).toHaveValue('Flu');
    expect(nameOf(rows()[0])).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Flu' }));

    expect(rows()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add an option' })).toHaveFocus();
  });

  it('moves an option up and down, and not off the ends', () => {
    render(<Harness options={[newOption('Asthma', 'asthma', true), newOption('Flu', 'flu', true), newOption('Measles', 'measles', true)]} />);

    expect(screen.getByRole('button', { name: 'Move Asthma up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Measles down' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Move Measles up' }));

    expect(kept().map((option) => option.label)).toEqual(['Asthma', 'Measles', 'Flu']);
    expect(nameOf(rows()[1])).toHaveValue('Measles');
  });

  it('turns red only the rows with no short name or the same one as another, once the list is said to be wrong', () => {
    const options = [newOption('Asthma', 'asthma', true), newOption('', 'asthma', true), newOption('Flu', 'flu', true)];
    const { rerender } = render(<Harness options={options} />);

    expect(nameOf(rows()[0])).not.toHaveAttribute('aria-invalid');
    expect(savedAs(rows()[1])).not.toHaveAttribute('aria-invalid');

    rerender(<Harness options={options} invalid />);

    expect(nameOf(rows()[0])).toHaveAttribute('aria-invalid', 'true');
    expect(savedAs(rows()[1])).toHaveAttribute('aria-invalid', 'true');
    expect(nameOf(rows()[2])).not.toHaveAttribute('aria-invalid');
  });

  it('does nothing while it is disabled', () => {
    const onChange = vi.fn();

    render(<OptionList id="list" name="Conditions" options={[newOption('Asthma', 'asthma', true)]} onChange={onChange} disabled />);

    expect(nameOf(rows()[0])).toBeDisabled();
    expect(savedAs(rows()[0])).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Asthma' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move Asthma down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add an option' }));

    expect(onChange).not.toHaveBeenCalled();
  });
});
