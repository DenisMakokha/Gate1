// @vitest-environment jsdom
import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FIELDS } from '../../../../src/core/tagging/template';
import { TagFormFields } from '../TagFormFields';
import type { TagForm, TagValues } from '../types';

// The form's two fields with lists, since 31 December 2026: typed into with the list offered as suggestions (the
// default), or chosen from the list alone, and each field named as the administrator named it.

const form = (over: Partial<TagForm> = {}): TagForm => ({
  required: { full_name: true, age: false, condition: true, region: true, consent: true },
  fields: { ...DEFAULT_FIELDS },
  conditions: [{ value: 'asthma', label: 'Asthma' }, { value: 'diabetes', label: 'Diabetes' }],
  regions: [{ value: 'nairobi', label: 'Nairobi' }],
  discard_reasons: [],
  filename_template: '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}',
  ...over,
});

const open = (told: TagForm, values: TagValues = {}) => {
  const onChange = vi.fn();

  render(<TagFormFields form={told} values={values} errors={null} readOnly={false} onChange={onChange} />);

  return { onChange };
};

afterEach(cleanup);

describe('the two fields with lists', () => {
  it('are typed into by default, with the list offered as suggestions by the window, and anything can be typed', () => {
    const { onChange } = open(form());

    // An input with the window's list is a combobox to the window's own accessibility tree
    const condition = screen.getByRole('combobox', { name: 'Condition' });

    expect(condition.tagName).toBe('INPUT');
    expect(condition).toHaveAttribute('list', 'tag-condition-suggestions');
    expect([...document.querySelectorAll('#tag-condition-suggestions option')].map((option) => option.getAttribute('value'))).toEqual(['Asthma', 'Diabetes']);
    expect(screen.getByRole('combobox', { name: 'Region' })).toHaveAttribute('list', 'tag-region-suggestions');

    fireEvent.change(condition, { target: { value: 'Flu' } });
    expect(onChange).toHaveBeenCalledWith({ condition: 'Flu' });
  });

  it('are chosen from the list alone when the administrator set them so', () => {
    const { onChange } = open(form({ fields: { ...DEFAULT_FIELDS, condition: { kind: 'chosen', label: 'Diagnosis' }, region: { kind: 'chosen', label: 'County' } } }));

    const diagnosis = screen.getByRole('combobox', { name: 'Diagnosis' });

    expect(diagnosis.tagName).toBe('SELECT');
    expect([...(diagnosis as HTMLSelectElement).options].map((option) => option.textContent)).toEqual(['Choose…', 'Asthma', 'Diabetes']);
    expect(screen.getByRole('combobox', { name: 'County' }).tagName).toBe('SELECT');
    expect(document.querySelector('#tag-condition-suggestions')).not.toBeInTheDocument();

    fireEvent.change(diagnosis, { target: { value: 'asthma' } });
    expect(onChange).toHaveBeenCalledWith({ condition: 'asthma' });
  });

  it('wear the names the administrator gave every field', () => {
    open(form({ fields: { full_name: { label: 'Patient' }, age: { label: 'Years' }, condition: { label: 'Diagnosis', kind: 'typed' }, region: { label: 'County', kind: 'typed' }, consent: { label: 'Agreement' } } }));

    expect(screen.getByRole('textbox', { name: 'Patient' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Years' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Diagnosis' })).toHaveAttribute('list', 'tag-condition-suggestions');
    expect(screen.getByRole('combobox', { name: 'County' })).toBeInTheDocument();
    expect(screen.getByText('Agreement')).toBeInTheDocument();
  });

  it('with nothing on a list, the field is typed whatever its kind', () => {
    open(form({ conditions: [], fields: { ...DEFAULT_FIELDS, condition: { kind: 'chosen', label: 'Diagnosis' } } }));

    expect((screen.getByRole('textbox', { name: 'Diagnosis' }) as HTMLInputElement).type).toBe('text');
    expect(document.querySelector('#tag-condition-suggestions')).not.toBeInTheDocument();
  });
});
