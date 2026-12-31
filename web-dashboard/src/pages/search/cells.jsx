import React from 'react';
import { Button, StatusPill, absoluteTime, relativeTime } from '../../ui';
import { say } from './shared';

const joined = (parts) => parts.filter((one) => one != null && one !== '').join(' · ') || '—';

/** The words searched for, as the server reads them: letters and digits, two at least (App\Services\ClipSearch) */
export const wordsOf = (typed) => (String(typed ?? '').toLowerCase().match(/[\p{L}\p{N}]{2,40}/gu) ?? []);

/** A text with every searched word marked, wherever the case falls; the text itself when nothing is searched */
const marked = (text, words) => {
  if (typeof text !== 'string' || text === '' || words.length === 0) return text;

  const found = [...text.matchAll(new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi'))];

  if (found.length === 0) return text;

  const parts = [];
  let at = 0;

  for (const match of found) {
    parts.push(text.slice(at, match.index), <mark key={`${match.index}`} className="rounded-sm bg-warning-soft text-ink">{match[0]}</mark>);
    at = match.index + match[0].length;
  }

  parts.push(text.slice(at));

  return parts;
};

/** The clip: its file, its code, and whose it is; the words searched for marked in the file's name */
export const clipCell = (row, { words = [] } = {}) => (
  <>
    <span className="block max-w-[18rem] truncate font-medium text-ink" title={row.file}>{marked(row.file, words)}</span>
    <span className="block text-caption text-ink-secondary">{joined([row.media_id, row.clip_tag])}</span>
    <span className="block whitespace-nowrap text-caption text-ink-secondary">{joined([row.editor?.name, row.group?.group_code])}</span>
  </>
);

/** Who it is about; a group leader reads no value of a person */
export const whoCell = (row, { words = [] } = {}) => (row.person ? (
  <>
    <span className="block whitespace-nowrap text-ink">{marked(row.person.full_name, words) || '—'}</span>
    <span className="block whitespace-nowrap text-caption text-ink-secondary">{joined([row.person.age, row.person.condition, row.person.region])}</span>
  </>
) : <span className="text-caption text-ink-secondary">{say('results.person')}</span>);

export const whereCell = (row) => <span className="whitespace-nowrap text-ink">{joined([row.camera_number, row.card])}</span>;

export const broughtInCell = (row) => <span className="whitespace-nowrap text-ink" title={absoluteTime(row.brought_in)}>{relativeTime(row.brought_in)}</span>;

/** How a clip stands in naming, in the design's four words (08, section 11): named; still to name, which is nobody having decided; kept without a name; set aside. The last two are decided, and not still to name */
export const namingOf = (row) => row.naming ?? (row.named ? 'named' : 'to_name');
const PILL_OF = { to_name: 'toName', kept_unnamed: 'keptUnnamed', set_aside: 'setAside' };

/** Where a clip stands, as pills: what may be watched, what is open on it, what is flagged, and its naming when it is not named */
export const standingPills = (row) => {
  const pill = PILL_OF[namingOf(row)];

  return (
    <span className="flex flex-wrap gap-1.5">
      {row.watching !== 'ready' && <StatusPill tone={row.watching === 'removed' ? 'danger' : 'neutral'}>{say(`watching.${row.watching}`)}</StatusPill>}
      {row.issues.open > 0 && <StatusPill tone="warning">{say(row.issues.open === 1 ? 'standingPill.issuesOne' : 'standingPill.issues', { count: row.issues.open })}</StatusPill>}
      {row.flagged && <StatusPill tone="warning">{say('standingPill.flagged')}</StatusPill>}
      {pill && <StatusPill tone="neutral">{say(`standingPill.${pill}`)}</StatusPill>}
    </span>
  );
};

/**
 * The way through the rows by the arrows: from one Open to the next or the one before, and back to
 * the words typed. The Opens are taken in the order they are shown.
 */
export const stepRows = (event) => {
  const opens = [...document.querySelectorAll('[data-open-clip]')];
  const here = opens.indexOf(event.currentTarget);

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const to = event.key === 'ArrowDown' ? here + 1 : here - 1;

    event.preventDefault();
    opens[Math.max(0, Math.min(opens.length - 1, to))]?.focus();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    document.getElementById('search-q')?.focus();
  }
};

/** The columns of a list of clips, as Search and playback and the Media library show them: six, so that the list fits a screen of 1440 with its Open in view. `words` are the words searched for, marked where they are found */
export const clipColumns = ({ headers, open, words = [] }) => [
  { key: 'clip', header: headers.clip, render: (row) => clipCell(row, { words }) },
  { key: 'person', header: headers.person, render: (row) => whoCell(row, { words }) },
  { key: 'where', header: headers.where, render: whereCell },
  { key: 'broughtIn', header: headers.broughtIn, render: broughtInCell },
  { key: 'standing', header: headers.standing, render: standingPills },
  { key: 'action', header: headers.action, align: 'end', render: (row) => (
    <Button size="sm" variant="quiet" data-open-clip onClick={() => open(row)} onKeyDown={stepRows}>{headers.action}</Button>
  ) },
];
