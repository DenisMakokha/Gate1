import healing from '../../messages/healing';
import search from '../../messages/search';
import { words } from '../../messages';

const say = words(healing);
const saySearch = words(search);

/** What a word is for a standing or a finding the words may not know; the server's own name stands in then */
export const wordOf = (path, fallback) => { const word = say(path); return word.includes('.') ? fallback : word; };

/** Amber while a case is to be confirmed, blue once it is, green when it is published */
const TONE = { pending: 'warning', verified: 'primary', published: 'success' };

export const standingTone = (status) => TONE[status] ?? 'neutral';

/** What a page catches is the server's answer itself, its status riding along out of sight */
export const refusalOf = (error, fallback) => (error?.status != null ? error.message || error.error || fallback : fallback);

export { say, saySearch };
