import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { words } from '../messages';
import tagForm from '../messages/tagForm';
import { Button, cx, inputClass } from '../ui';
import { newOption, savedAs } from '../services/tagForm';

const say = words(tagForm);

const iconButton = 'px-2 text-ink-secondary';

/** The input of a row, found after the list has been drawn again. */
const inputOf = (root, rowId, column) => root?.querySelector(`[data-row="${rowId}"][data-column="${column}"]`);

/**
 * A list of options an administrator keeps: the option lists of the tag form
 * (docs/upgrade/07-delivery-plan.md, row 3.1). An option is what the editor sees, and the short
 * name it is saved as. The short name follows the name until it is written by hand: one that is
 * kept already never changes on its own, or clips saved with it would lose their value.
 *
 * Enter in a row goes to the next row, and adds one when there is none: a list is typed down.
 *
 * @param {{
 *   id: string;
 *   name: string;
 *   options: Option[];
 *   onChange: (options: Option[]) => void;
 *   disabled?: boolean;
 *   invalid?: boolean;
 * }} props
 */
export function OptionList({ id, name, options, onChange, disabled = false, invalid = false }) {
  const table = useRef(null);
  const addButton = useRef(null);

  const set = (rowId, change) => onChange(options.map((option) => (option.id === rowId ? { ...option, ...change } : option)));

  const move = (index, by) => {
    const to = index + by;

    if (to < 0 || to >= options.length) return;

    const next = [...options];

    [next[index], next[to]] = [next[to], next[index]];
    onChange(next);
  };

  // Where the focus should be once the list has been drawn again: a row's input, or the way to add one
  const [focusNext, setFocusNext] = useState(null);

  const add = () => {
    const option = newOption();

    onChange([...options, option]);
    setFocusNext({ rowId: option.id, column: 'label' });
  };

  const remove = (index) => {
    onChange(options.filter((option, at) => at !== index));

    // The row that took its place has the focus, or the way to add one
    setFocusNext({ rowAt: index, column: 'label' });
  };

  const onEnter = (event, index) => {
    if (event.key !== 'Enter') return;

    // Enter is for the list, not for saving the whole form
    event.preventDefault();

    if (index < options.length - 1) inputOf(table.current, options[index + 1].id, event.currentTarget.dataset.column)?.focus();
    else add();
  };

  useLayoutEffect(() => {
    if (!focusNext) return;

    const rowsNow = table.current?.querySelectorAll(`[data-column="${focusNext.column}"]`);
    const target = focusNext.rowId
      ? inputOf(table.current, focusNext.rowId, focusNext.column)
      : rowsNow?.[Math.min(focusNext.rowAt, rowsNow.length - 1)];

    (target || addButton.current)?.focus();
    setFocusNext(null);
  }, [focusNext, options]);

  // Only to turn a row red once the list has been said to be wrong; the sentence itself is the page's
  const rowIsWrong = (option, index) => {
    const value = savedAs(option).trim().toLowerCase();

    return value === '' || options.some((other, at) => at !== index && savedAs(other).trim().toLowerCase() === value);
  };

  return (
    <div className="overflow-x-auto">
      {/* A table from phones up, as blocks on a phone's width: the inputs one under the other, each with its own label */}
      <table ref={table} className="block w-full border-collapse sm:table sm:min-w-[28rem]">
        <caption className="sr-only">{name}</caption>
        <thead className="hidden sm:table-header-group">
          <tr className="text-left text-label text-ink">
            <th scope="col" className="w-10 pr-3"><span className="sr-only">{say('options.number')}</span></th>
            <th scope="col" className="pb-2 pr-3 font-normal">
              <span id={`${id}-shown`} className="block font-semibold">{say('options.shown')}</span>
            </th>
            <th scope="col" className="pb-2 pr-3 font-normal">
              <span id={`${id}-saved`} className="block font-semibold">{say('options.saved')}</span>
              <span className="block text-caption font-normal text-ink-secondary">{say('options.savedMore')}</span>
            </th>
            <th scope="col" className="w-px"><span className="sr-only">{say('options.order')}</span></th>
          </tr>
        </thead>
        <tbody className="block sm:table-row-group">
          {options.map((option, index) => {
            const named = option.label.trim() || say('options.row', { number: index + 1 });
            const wrong = invalid && rowIsWrong(option, index);

            return (
              <tr key={option.id} className="block border-t border-line py-3 first:border-t-0 first:pt-0 last:pb-0 sm:table-row sm:border-t sm:py-0">
                {/* "Option 2" on a phone, where it heads the block; the number alone beside the row on wider screens */}
                <th scope="row" id={`${id}-row-${index}`} className="block pb-2 text-label text-ink sm:table-cell sm:w-10 sm:pb-0 sm:pr-3 sm:text-right sm:text-caption sm:font-normal sm:text-ink-muted">
                  <span aria-hidden="true" className="sm:hidden">{say('options.row', { number: index + 1 })}</span>
                  <span className="sr-only">{say('options.row', { number: index + 1 })}</span>
                  <span aria-hidden="true" className="hidden sm:inline">{index + 1}</span>
                </th>
                <td className="block pb-2 sm:table-cell sm:py-2 sm:pr-3">
                  <span className="mb-1 block text-caption text-ink-secondary sm:hidden">{say('options.shown')}</span>
                  <input
                    type="text"
                    data-row={option.id}
                    data-column="label"
                    aria-labelledby={`${id}-row-${index} ${id}-shown`}
                    className={cx(inputClass(wrong), 'sm:min-w-40')}
                    aria-invalid={wrong || undefined}
                    value={option.label}
                    placeholder={say('options.namePlaceholder')}
                    disabled={disabled}
                    onChange={(e) => set(option.id, { label: e.target.value })}
                    onKeyDown={(e) => onEnter(e, index)}
                  />
                </td>
                <td className="block pb-2 sm:table-cell sm:py-2 sm:pr-3">
                  <span className="mb-1 block text-caption text-ink-secondary sm:hidden">{say('options.saved')}</span>
                  <input
                    type="text"
                    data-row={option.id}
                    data-column="value"
                    aria-labelledby={`${id}-row-${index} ${id}-saved`}
                    className={cx(inputClass(wrong), 'sm:min-w-40')}
                    aria-invalid={wrong || undefined}
                    value={savedAs(option)}
                    placeholder={say('options.savedPlaceholder')}
                    disabled={disabled}
                    spellCheck={false}
                    onChange={(e) => set(option.id, { value: e.target.value, valueWritten: true })}
                    onKeyDown={(e) => onEnter(e, index)}
                  />
                </td>
                <td className="block sm:table-cell">
                  <div className="-ml-2 flex items-center sm:ml-0">
                    <Button variant="quiet" size="sm" className={iconButton} disabled={disabled || index === 0} aria-label={say('options.up', { label: named })} onClick={() => move(index, -1)}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button variant="quiet" size="sm" className={iconButton} disabled={disabled || index === options.length - 1} aria-label={say('options.down', { label: named })} onClick={() => move(index, 1)}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button variant="quiet" size="sm" className={cx(iconButton, 'hover:text-danger')} disabled={disabled} aria-label={option.label.trim() ? say('options.remove', { label: named }) : say('options.removeEmpty')} onClick={() => remove(index)}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <Button ref={addButton} variant="quiet" size="sm" icon={Plus} disabled={disabled} onClick={add} className="-ml-2 mt-2">
        {say('options.add')}
      </Button>
    </div>
  );
}

/** @typedef {{ id: string, label: string, value: string, valueWritten: boolean }} Option */
