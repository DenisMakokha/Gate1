import search from '../../messages/search';
import broadcast from '../../messages/broadcast';
import { words } from '../../messages';

const say = words(search);
const sayBroadcast = words(broadcast);

/** A word for a type, a severity or a standing the words may not know; the server's own name stands in then */
export const wordOf = (path, fallback) => { const word = say(path); return word.includes('.') ? fallback : word; };

/** What a page catches is the server's answer itself, its status riding along out of sight */
export const refusalOf = (error, fallback) => (error?.status != null ? error.message || error.error || fallback : fallback);

/** Why a clip could not be flagged, in the Broadcast page's own words, else in the server's */
export const flagRefusal = (error) => {
  const key = `flagRefused.${error?.error}`;
  const word = sayBroadcast(key);

  return word === key ? refusalOf(error, sayBroadcast('flagRefused.not_in_library')) : word;
};

export { say };
