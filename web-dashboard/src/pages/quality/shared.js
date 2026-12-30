import quality from '../../messages/quality';
import { words } from '../../messages';

const say = words(quality);

/** What a word is for a field or an issue type the words may not know; the server's own name stands in then */
export const wordOf = (path, fallback) => { const word = say(path); return word.includes('.') ? fallback : word; };

/** The fields of the form in the page's words, in the order the server names them */
export const fieldsInWords = (fields) => (fields ?? []).map((field) => wordOf(`fields.${field}`, field));

/** "a, b and c" */
export const listInWords = (items) => (items.length <= 1 ? items[0] ?? '' : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** The issues open by type, the most numerous first, as the server's own names for those the words do not know */
export const issuesByType = (byType) => Object.entries(byType ?? {}).map(([type, count]) => ({ type, count, name: wordOf(`issues.types.${type}`, type) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

export { say };
