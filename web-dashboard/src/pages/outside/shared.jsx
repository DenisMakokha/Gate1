import React, { useCallback, useEffect, useState } from 'react';
import { Brand } from '../../components/Brand';
import { t } from '../../ui';

/**
 * One read a page outside the navigation makes before it can show its form: the answer, the refusal
 * itself (so that the page can tell a link the server refuses from a server it cannot reach), and the
 * way to read again.
 */
export function useRead(load) {
  const [state, setState] = useState({ answer: null, error: null });

  const read = useCallback(async () => {
    try {
      setState({ answer: await load(), error: null });
    } catch (error) {
      setState({ answer: null, error });
    }
  }, [load]);

  useEffect(() => {
    void read();
  }, [read]);

  return { ...state, read };
}

/**
 * A page outside the navigation, as the Sign-in page is laid out (08, section 5): the product's
 * header, so that the person knows where they are, and one narrow column with the page's title.
 */
export function OutsidePage({ title, children }) {
  return (
    <div className="min-h-screen bg-canvas">
      <header className="flex h-14 items-center border-b border-line bg-surface px-4">
        <Brand link={false} />
      </header>

      <main className="mx-auto flex w-full max-w-sm flex-col px-4 py-12">
        <h1 className="text-title text-ink">{title}</h1>
        {children}
      </main>
    </div>
  );
}

/**
 * What is said about a refused request on a page outside the navigation, and where: under the field
 * it is about when the server names one, above the form for everything else. In the voice of 08,
 * section 6: what happened, and what to do. Never "Network Error".
 *
 * `words` are the page's own: `taken` for an address that is already an account's, `bad` for a link
 * that no longer stands, `failed` for anything else the server says and the page has no words for.
 */
export function refusalOf(error, words = {}) {
  const status = error?.status;
  const said = error?.error || error?.message;

  if (status === 422) {
    for (const field of ['email', 'password', 'name', 'phone']) {
      const sentence = error?.errors?.[field]?.[0];

      if (!sentence) continue;

      if (field === 'email' && /already been taken/i.test(sentence)) return { field: words.taken, focus: 'email' };

      return { field: sentence, focus: field };
    }

    if (/invalid or expired/i.test(said || '') && words.bad) return { notice: words.bad, tone: 'danger' };

    return { notice: said || words.failed || t('login.failed'), tone: 'danger' };
  }

  if (status === 400) return { notice: (words.bad && /invalid|expired/i.test(said || '') ? words.bad : said) || words.failed || t('login.failed'), tone: 'danger' };
  if (status === 403) return { notice: said || words.failed || t('login.failed'), tone: 'warning' };
  if (status === 429) return { notice: t('login.tooMany'), tone: 'danger' };
  if (status === 503) return { notice: t('login.maintenance'), tone: 'primary' };
  if (!status) return { notice: t('login.unreachable'), tone: 'danger' };

  return { notice: t('login.failed'), tone: 'danger' };
}
