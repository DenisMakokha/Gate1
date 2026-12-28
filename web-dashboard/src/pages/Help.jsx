import React, { useId, useMemo, useState } from 'react';
import { Book, ChevronDown, HelpCircle, Search } from 'lucide-react';
import help from '../messages/help';
import { words } from '../messages';
import { EmptyState, Field, TextInput } from '../ui';

const say = words(help);

/** Whether a question or its answer has every word of the search, in any order */
const matches = (question, search) => search.split(/\s+/).filter(Boolean).every((word) => `${question.q} ${question.a}`.toLowerCase().includes(word.toLowerCase()));

/**
 * Help: how Gate 1 works, in the questions people ask (08, section 8.1; the manuals of docs/, 7.3).
 * Every answer says what the server does. The questions are the browser's own disclosure
 * elements, so a screen reader and a keyboard have them as they are.
 */
export default function Help() {
  const [search, setSearch] = useState('');
  const ids = useId();

  const categories = useMemo(() => {
    const found = help.categories.map((category) => ({ ...category, questions: category.questions.filter((question) => matches(question, search)) })).filter((category) => category.questions.length > 0);

    return { found, total: found.reduce((sum, category) => sum + category.questions.length, 0) };
  }, [search]);

  return (
    <div className="mx-auto flex w-full max-w-[1000px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
        <Field id="help-search" label={say('search.label')}>
          {(input) => (
            <span className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-muted" />
              <TextInput {...input} type="search" className="pl-9" value={search} placeholder={say('search.placeholder')} onChange={(e) => setSearch(e.target.value)} />
            </span>
          )}
        </Field>
        <p className="text-caption text-ink-secondary" role="status">{say(categories.total === 1 ? 'countOne' : 'count', { n: categories.total })}</p>
      </div>

      {categories.total === 0 && (
        <EmptyState icon={Search} title={say('nothing.title')}>
          <p className="max-w-md text-caption text-ink-secondary">{say('nothing.text')}</p>
        </EmptyState>
      )}

      {categories.found.map((category) => (
        <section key={category.name} aria-labelledby={`${ids}-${category.name}`} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
          <h2 id={`${ids}-${category.name}`} className="text-title text-ink">{category.name}</h2>
          <ul className="flex flex-col divide-y divide-line">
            {category.questions.map((question) => (
              <li key={question.q}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3 text-body font-medium text-ink [&::-webkit-details-marker]:hidden">
                    <span>{question.q}</span>
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="pb-4 pr-8 text-caption leading-relaxed text-ink-secondary">{question.a}</p>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section aria-labelledby={`${ids}-guides`} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="flex items-center gap-2">
          <Book aria-hidden="true" className="size-5 text-primary" />
          <h2 id={`${ids}-guides`} className="text-title text-ink">{say('guides.title')}</h2>
        </div>
        <p className="text-caption text-ink-secondary">{say('guides.text')}</p>
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          {help.guides.items.map((guide) => (
            <div key={guide.title} className="flex flex-col gap-0.5">
              <dt className="text-label font-semibold text-ink">{guide.title}</dt>
              <dd className="text-caption text-ink-secondary">{guide.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <aside className="flex items-start gap-3 rounded-card bg-canvas p-5">
        <HelpCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="flex flex-col gap-0.5">
          <h2 className="text-label font-semibold text-ink">{say('support.title')}</h2>
          <p className="text-caption text-ink-secondary">{say('support.text')}</p>
        </div>
      </aside>
    </div>
  );
}
