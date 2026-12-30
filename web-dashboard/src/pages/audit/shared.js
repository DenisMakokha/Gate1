import audit from '../../messages/audit';
import { t, words } from '../../messages';

const say = words(audit);

/** What a page catches is the server's answer itself, its status riding along out of sight */
const statusOf = (error) => error?.status;
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);

/** A role as a person would say it, or the record's own word for it */
export const roleWord = (slug) => {
  const word = t(`role.${slug}`);

  return word.includes('.') ? slug : word;
};

/** A value as the record keeps it: a key not written is "—", one written as nothing says `null` */
const shown = (value) => (value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value));

/** The keys of what was written, before and after, as a list of "before → after" */
export const changesOf = (entry) => {
  const before = entry?.old_values ?? {};
  const after = entry?.new_values ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];

  return keys.map((key) => ({ key, before: shown(before[key]), after: shown(after[key]) }));
};

/** An action's two parts: what it is about, in words, and the record's own name for what was done ("user.toggle_status" → "Accounts", "toggle_status") */
export const actionParts = (action) => {
  const dot = String(action ?? '').indexOf('.');

  if (dot < 0) return { area: '', verb: String(action ?? '') };

  const area = String(action).slice(0, dot);
  const word = say(`areas.${area}`);

  return { area: word.includes('.') ? area : word, verb: String(action).slice(dot + 1) };
};

export { say };
