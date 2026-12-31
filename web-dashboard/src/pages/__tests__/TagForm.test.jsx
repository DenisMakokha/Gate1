import React from 'react';
import { AxiosError } from 'axios';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api } from '../../services/api';
import { ToastProvider } from '../../ui';
import TagForm from '../TagForm';

const KEYS = {
  required: 'tag_form.required',
  conditions: 'tag_form.conditions',
  regions: 'tag_form.regions',
  discardReasons: 'tag_form.discard_reasons',
  template: 'tag_form.filename_template',
};

/** The form as the server keeps it after its migration. */
const rows = [
  { key: KEYS.required, value: { full_name: true, age: false, condition: true, region: true, consent: true } },
  { key: KEYS.conditions, value: [{ value: 'asthma', label: 'Asthma' }, { value: 'diabetes', label: 'Diabetes' }] },
  { key: KEYS.regions, value: [{ value: 'nairobi', label: 'Nairobi' }] },
  { key: KEYS.discardReasons, value: [{ value: 'unusable', label: 'Unusable footage' }] },
  { key: KEYS.template, value: '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}' },
];

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });

/** A call that never reached the server. */
const unreachableFrom = (config) => new AxiosError('Network Error', 'ERR_NETWORK', config);

/**
 * Stands in for the server for this page. The form is read as it is kept, unless `onRead` says
 * otherwise. A save is kept, unless `onSave` answers with `{ status, data }` to refuse it or
 * throws the error a lost connection is.
 */
function tagFormServer({ onRead, onSave, inUse = {} } = {}) {
  const calls = [];
  let kept = rows;

  api.defaults.adapter = async (config) => {
    calls.push({ method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null });

    if (config.method === 'get' && config.url === '/settings' && config.params?.group === 'tag_form') {
      return onRead ? onRead(config) : answer(config, 200, kept);
    }

    if (config.method === 'get' && config.url === '/settings/tag-form/in-use') return answer(config, 200, { in_use: inUse });

    if (config.method === 'put' && config.url === '/settings') {
      const refusal = onSave?.(config);

      if (refusal instanceof Error) throw refusal;

      if (refusal) throw new AxiosError(`Request failed with status code ${refusal.status}`, String(refusal.status), config, {}, answer(config, refusal.status, refusal.data));

      return answer(config, 200, { message: 'Settings updated successfully' });
    }

    return answer(config, 200, {});
  };

  return { calls, put: () => calls.filter((call) => call.method === 'put'), setKept: (next) => { kept = next; } };
}

const open = () => render(<ToastProvider><TagForm /></ToastProvider>);

const section = (name) => screen.getByRole('heading', { name }).closest('section');
const saveButton = () => screen.getByRole('button', { name: 'Save changes' });
const templateInput = () => screen.getByRole('textbox', { name: 'Template' });
const conditions = () => screen.getByRole('table', { name: 'Conditions' });
const nameInput = (row) => within(row).getByRole('textbox', { name: /Shown to the editor/ });
/** The form is on screen once its template is. */
const formLoads = () => screen.findByRole('textbox', { name: 'Template' });

describe('the Tag form page', () => {
  it('shows the shape of the page while the form is read, then the form as it is kept', async () => {
    let answerRead;
    const gate = new Promise((resolve) => { answerRead = resolve; });

    tagFormServer({ onRead: async (config) => { await gate; return answer(config, 200, rows); } });

    open();

    expect(screen.getByRole('heading', { name: 'Tag form' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    await act(async () => { answerRead(); });

    await formLoads();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // Nothing to save, so nothing says so
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    expect(screen.getByRole('checkbox', { name: /^Full name/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Age/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Consent/ })).toBeChecked();

    const conditionRows = within(conditions()).getAllByRole('row').slice(1);
    expect(conditionRows.map((row) => nameInput(row).value)).toEqual(['Asthma', 'Diabetes']);
    expect(within(screen.getByRole('table', { name: 'Regions' })).getAllByRole('row')).toHaveLength(2);

    expect(templateInput()).toHaveValue('{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}');
    expect(screen.getByText('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4')).toBeInTheDocument();
    expect(screen.getByText('MARY_WANJIKU_ASTHMA_NAIROBI__7F3A91C2.mp4')).toBeInTheDocument();
  });

  it('has nothing to save until something changes, and Undo takes a change back', async () => {
    tagFormServer();

    open();

    await formLoads();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo changes' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /^Age/ }));

    expect(saveButton()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Undo changes' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }));

    expect(screen.getByRole('checkbox', { name: /^Age/ })).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo changes' })).not.toBeInTheDocument();
  });

  it('saves the five settings together, confirms it, and shows what is kept', async () => {
    // The server makes a label where none was given, and keeps the short name in lower case
    const cleaned = rows.map((row) => {
      if (row.key === KEYS.conditions) return { ...row, value: [...row.value, { value: 'high_blood_pressure', label: 'High Blood Pressure' }] };
      if (row.key === KEYS.required) return { ...row, value: { ...row.value, age: true } };
      if (row.key === KEYS.template) return { ...row, value: '{FULLNAME}_{AGE}_{CLIPTAG}' };
      return row;
    });
    const server = tagFormServer({
      onSave: () => { server.setKept(cleaned); },
    });

    open();

    await formLoads();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Age/ }));
    fireEvent.click(within(section('Conditions')).getByRole('button', { name: 'Add an option' }));
    fireEvent.change(nameInput(within(conditions()).getAllByRole('row').at(-1)), { target: { value: 'High Blood Pressure' } });
    fireEvent.change(templateInput(), { target: { value: '{FULLNAME}_{AGE}_{CLIPTAG}' } });
    fireEvent.click(saveButton());

    expect(await screen.findByText('Tag form saved. Each editor\'s computer hears of it within half a minute.')).toBeInTheDocument();

    const [put] = server.put();
    expect(put.body.settings).toEqual([
      { key: KEYS.required, value: { full_name: true, age: true, condition: true, region: true, consent: true } },
      { key: 'tag_form.fields', value: { full_name: { label: 'Full name' }, age: { label: 'Age' }, condition: { label: 'Condition', kind: 'typed' }, region: { label: 'Region', kind: 'typed' }, consent: { label: 'Consent' } } },
      { key: KEYS.conditions, value: [{ value: 'asthma', label: 'Asthma' }, { value: 'diabetes', label: 'Diabetes' }, { value: 'high_blood_pressure', label: 'High Blood Pressure' }] },
      { key: KEYS.regions, value: [{ value: 'nairobi', label: 'Nairobi' }] },
      { key: KEYS.discardReasons, value: [{ value: 'unusable', label: 'Unusable footage' }] },
      { key: KEYS.template, value: '{FULLNAME}_{AGE}_{CLIPTAG}' },
    ]);

    // Read again: what is shown is what is kept
    await waitFor(() => expect(within(conditions()).getAllByRole('row')).toHaveLength(4));
    expect(within(conditions()).getByRole('textbox', { name: 'Option 3 Saved as' })).toHaveValue('high_blood_pressure');
    expect(screen.getByText('MARY_WANJIKU_34_7F3A91C2.mp4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });

  it('says what is wrong with a template as it is typed, in red once Save was tried, and sends nothing', async () => {
    const server = tagFormServer();

    open();

    await formLoads();
    fireEvent.change(templateInput(), { target: { value: '{FULLNAME}' } });

    // In passing while the person types: nothing turns red yet
    expect(screen.getByText('The template needs {CLIPTAG}: it is what makes no two clips share a name.')).not.toHaveAttribute('role', 'alert');
    expect(screen.queryByText('MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4')).not.toBeInTheDocument();

    fireEvent.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('The template needs {CLIPTAG}: it is what makes no two clips share a name.');
    expect(templateInput()).toHaveAttribute('aria-invalid', 'true');
    expect(templateInput()).toHaveFocus();
    expect(server.put()).toHaveLength(0);

    fireEvent.change(templateInput(), { target: { value: '{FULLNAME}_{CLIPTAG}' } });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(templateInput()).not.toHaveAttribute('aria-invalid');
    // The age is not in this template, so both examples name the file the same
    expect(screen.getAllByText('MARY_WANJIKU_7F3A91C2.mp4')).toHaveLength(2);
  });

  it('says what is wrong with a list, and brings the person to it', async () => {
    const server = tagFormServer();

    open();

    await formLoads();
    fireEvent.click(within(section('Conditions')).getByRole('button', { name: 'Add an option' }));
    fireEvent.change(within(conditions()).getAllByRole('row').at(-1).querySelector('[data-column="label"]'), { target: { value: 'ASTHMA' } });

    expect(within(section('Conditions')).getByText('Two options have the value asthma.')).not.toHaveAttribute('role', 'alert');

    fireEvent.click(saveButton());

    expect(within(section('Conditions')).getByRole('alert')).toHaveTextContent('Two options have the value asthma.');
    expect(nameInput(within(conditions()).getAllByRole('row')[1])).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput(within(conditions()).getAllByRole('row')[1])).toHaveFocus();
    expect(server.put()).toHaveLength(0);
  });

  it('shows a refusal from the server in the section it is about, in the server\'s words', async () => {
    tagFormServer({
      onSave: () => ({ status: 422, data: { error: 'invalid_setting', key: KEYS.regions, message: 'Two options have the value nairobi.' } }),
    });

    open();

    await formLoads();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Age/ }));
    fireEvent.click(saveButton());

    expect(await within(section('Regions')).findByRole('alert')).toHaveTextContent('Two options have the value nairobi.');
    expect(within(section('Conditions')).queryByRole('alert')).not.toBeInTheDocument();
    expect(nameInput(within(screen.getByRole('table', { name: 'Regions' })).getAllByRole('row')[1])).toHaveFocus();
    expect(screen.queryByText(/Tag form saved/)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('says when the server cannot be reached, and keeps what was typed', async () => {
    tagFormServer({ onSave: unreachableFrom });

    open();

    await formLoads();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Age/ }));
    fireEvent.click(saveButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached, and nothing was changed. Check the network and try again.');
    expect(screen.getByRole('checkbox', { name: /^Age/ })).toBeChecked();
    expect(saveButton()).toBeEnabled();
  });

  it('says when the form cannot be read, and tries again', async () => {
    let tries = 0;

    tagFormServer({
      onRead: (config) => {
        tries += 1;
        if (tries === 1) throw new AxiosError('Server Error', '500', config, {}, answer(config, 500, { message: 'Server Error' }));
        return answer(config, 200, rows);
      },
    });

    open();

    expect(await screen.findByText('The tag form could not be loaded. Nothing can be changed until it is.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await formLoads();
  });

  it('puts a field in the template where the cursor is', async () => {
    tagFormServer();

    open();

    await formLoads();
    fireEvent.change(templateInput(), { target: { value: '{FULLNAME}_' } });
    templateInput().setSelectionRange(0, 0);

    fireEvent.click(screen.getByRole('button', { name: '{CLIPTAG}' }));

    expect(templateInput()).toHaveValue('{CLIPTAG}{FULLNAME}_');
    expect(templateInput()).toHaveFocus();
  });

  it('each field is named as the administrator writes, and Condition and Region are typed into or chosen from the list; a field without a name is refused before anything is sent', async () => {
    const server = tagFormServer();
    open();
    await formLoads();

    // Typed into, with the list as suggestions, is how both are filled until an administrator says otherwise
    const fields = section('What the fields are called, and how the two with lists are filled');

    expect(within(fields).getByRole('textbox', { name: 'Full name: Called on the form' })).toHaveValue('Full name');
    expect(within(fields).getAllByRole('radio', { name: /Typed into, with the list as suggestions/ })).toHaveLength(2);
    for (const typed of within(fields).getAllByRole('radio', { name: /Typed into/ })) expect(typed).toBeChecked();
    expect(within(fields).getAllByRole('radio', { name: /Chosen from the list alone/ })).toHaveLength(2);
    expect(within(fields).getAllByRole('radio', { name: /Typed into/ })).toHaveLength(2);

    fireEvent.change(within(fields).getByRole('textbox', { name: 'Condition: Called on the form' }), { target: { value: 'Diagnosis' } });
    fireEvent.click(within(fields).getAllByRole('radio', { name: /Chosen from the list alone/ })[0]);

    // A field left without a name is refused in the section, in the server's words, and nothing is sent
    fireEvent.change(within(fields).getByRole('textbox', { name: 'Region: Called on the form' }), { target: { value: '   ' } });
    fireEvent.click(saveButton());

    expect(await within(fields).findByRole('alert')).toHaveTextContent('Every field needs a name; region has none.');
    expect(within(fields).getAllByRole('alert')).toHaveLength(1);
    expect(server.put()).toHaveLength(0);

    fireEvent.change(within(fields).getByRole('textbox', { name: 'Region: Called on the form' }), { target: { value: 'County' } });
    fireEvent.click(saveButton());
    await screen.findByText('Tag form saved. Each editor\'s computer hears of it within half a minute.');

    const fieldsSent = server.put()[0].body.settings.find((one) => one.key === 'tag_form.fields').value;

    expect(fieldsSent).toEqual({ full_name: { label: 'Full name' }, age: { label: 'Age' }, condition: { label: 'Diagnosis', kind: 'chosen' }, region: { label: 'County', kind: 'typed' }, consent: { label: 'Consent' } });
  });

  it('what editors typed beyond a list is offered with how many clips carry it, and one click adds it to the list, to be saved like any other change', async () => {
    const server = tagFormServer({ inUse: { condition: [{ value: 'Flu', carried: 3 }, { value: 'Cancer', carried: 1 }], region: [] } });
    open();
    await formLoads();
    await waitFor(() => expect(server.calls.map((call) => call.url)).toContain('/settings/tag-form/in-use'));

    const typed = (await within(section('Conditions')).findByText('Typed by editors, and on no list')).closest('div');

    expect(within(typed).getByText('Flu')).toBeInTheDocument();
    expect(within(typed).getByText('3 clips')).toBeInTheDocument();
    expect(within(typed).getByText('1 clip')).toBeInTheDocument();
    expect(within(section('Regions')).queryByText('Typed by editors, and on no list')).not.toBeInTheDocument();

    fireEvent.click(within(typed).getByRole('button', { name: 'Add Flu to the list' }));

    expect(within(conditions()).getByRole('textbox', { name: 'Option 3 Shown to the editor' })).toHaveValue('Flu');
    expect(within(conditions()).getByRole('textbox', { name: 'Option 3 Saved as' })).toHaveValue('flu');

    // Once on the list, the same value is not offered twice
    expect(within(typed).getByRole('button', { name: 'Add Flu to the list' })).toBeDisabled();

    fireEvent.click(saveButton());
    await screen.findByText('Tag form saved. Each editor\'s computer hears of it within half a minute.');

    expect(server.put()[0].body.settings.find((one) => one.key === KEYS.conditions).value).toContainEqual({ value: 'flu', label: 'Flu' });
  });
});
