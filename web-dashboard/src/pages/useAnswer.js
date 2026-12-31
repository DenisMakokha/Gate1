import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One read of the server, kept while the part is shown: the answer, whether it is under way,
 * whether it failed, and the way to read again. With `keep`, what was shown stays while the next
 * answer is on its way (a search as a person types), instead of an empty shape each time.
 */
export function useAnswer(load, { keep = false } = {}) {
  const [answer, setAnswer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const read = useCallback(async ({ quiet = false } = {}) => {
    try {
      const found = await load();

      if (alive.current) {
        setAnswer(found);
        setFailed(false);
      }
    } catch {
      if (alive.current && !quiet) setFailed(true);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    if (!keep) setAnswer(null);
    void read();

    return () => { alive.current = false; };
  }, [read]);

  return { answer, loading, failed, read };
}

/** A number that is not zero is said in a colour, as the other pages say theirs */
const TONE = { warning: '[&>span:first-of-type]:text-warning', danger: '[&>span:first-of-type]:text-danger' };

/** Each number as [label, value, decimals an average keeps, the colour of one that is not zero] */
const numbers = (items) => items.map(([label, value, decimals, tone]) => ({ label, value, decimals, tone }));
