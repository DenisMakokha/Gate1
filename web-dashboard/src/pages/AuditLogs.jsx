import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchX, ShieldCheck } from 'lucide-react';
import { api, auditLogService } from '../services/api';
import audit from '../messages/audit';
import { absoluteTime, Button, Count, DataTable, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, TextInput } from '../ui';
import DetailDialog from './audit/DetailDialog';
import { actionParts, refusalOf, roleWord, say } from './audit/shared';

const PER_PAGE = 50;

/**
 * Audit (08, section 8.1; 06, the record; 03, the audit routes): the record for an administrator,
 * newest first, found by a word, an action, what it is about and the days. Every entry can be
 * read in full: who, as what, what changed, from where, and its hash. The record can be checked
 * from here, entry by entry, since an administrator is done when the audit verifies.
 */
export default function AuditLogs() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [about, setAbout] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const [answer, setAnswer] = useState(null);
  const [stats, setStats] = useState(null);
  const [actions, setActions] = useState([]);
  const [types, setTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState(null);
  const [checkFailed, setCheckFailed] = useState(false);

  const [entry, setEntry] = useState(null);
  const [entryFailed, setEntryFailed] = useState(false);

  // One read at a time; a filter changed while one is under way is read when it is done, never dropped
  const reading = useRef(false);
  const pending = useRef(false);
  const latest = useRef(null);
  // The numbers and the names are read once and kept, so that a change of filter reads the record only
  const extras = useRef({ stats: null, actions: null, types: null });

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (reading.current) {
      pending.current = true;

      return;
    }

    reading.current = true;

    try {
      const [list, numbers, names, kinds] = await Promise.all([
        auditLogService.getAll({ search: search || undefined, action: action || undefined, entity_type: about || undefined, date_from: from || undefined, date_to: to || undefined, page, per_page: PER_PAGE }),
        extras.current.stats ? null : auditLogService.getStats(),
        extras.current.actions ? null : auditLogService.getActions(),
        extras.current.types ? null : auditLogService.getEntityTypes(),
      ]);

      setAnswer(list);

      if (numbers) { extras.current.stats = numbers; setStats(numbers); }
      if (names) { extras.current.actions = names; setActions(names); }
      if (kinds) { extras.current.types = kinds; setTypes(kinds); }

      setFailed(false);
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);

      if (pending.current) {
        pending.current = false;
        void latest.current?.();
      }
    }
  }, [search, action, about, from, to, page]);

  latest.current = read;

  useEffect(() => {
    setLoading(true);
    void read();
  }, [read]);

  // A new filter starts from the first page, in the same breath, so one request is made and not two
  const narrow = (setter) => (event) => {
    setter(event.target.value);
    setPage(1);
  };

  const filtered = Boolean(search || action || about || from || to);
  const total = answer?.total ?? 0;
  const pages = answer?.last_page ?? 1;

  const verify = async () => {
    setChecking(true);
    setCheckFailed(false);

    try {
      const result = await api.post('/audit-logs/verify');

      setCheck(result);
      void read({ quiet: true });
    } catch (caught) {
      setCheck({ verified: false, problem: refusalOf(caught, ''), checked: 0, problem_entry: null });
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  };

  const open = async (row) => {
    setEntryFailed(false);
    setEntry(row);

    try {
      setEntry(await auditLogService.getOne(row.id));
    } catch {
      setEntryFailed(true);
    }
  };

  const columns = useMemo(() => [
    { key: 'when', header: say('columns.when'), render: (row) => <span className="whitespace-nowrap tabular text-ink">{absoluteTime(row.created_at)}</span> },
    { key: 'what', header: say('columns.what'), render: (row) => {
      const parts = actionParts(row.action);

      return (
        <span className="flex flex-col items-start gap-0.5">
          {parts.area ? <span className="text-caption text-ink-secondary">{parts.area}</span> : null}
          <span className="font-mono text-caption text-ink">{parts.verb}</span>
        </span>
      );
    } },
    { key: 'who', header: say('columns.who'), render: (row) => (
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-ink">{row.user?.name ?? say('system')}</span>
        <span className="truncate text-caption text-ink-secondary">{row.user_role ? roleWord(row.user_role) : ''}</span>
      </span>
    ) },
    { key: 'about', header: say('columns.about'), render: (row) => <span className="whitespace-nowrap text-ink-secondary">{row.entity_type ? `${row.entity_type} · ${row.entity_id ?? '—'}` : say('untold')}</span> },
    { key: 'from', header: say('columns.from'), render: (row) => <span className="whitespace-nowrap tabular text-ink-secondary">{row.ip_address || say('untold')}</span> },
    { key: 'details', header: '', width: 'w-28', render: (row) => <Button size="sm" variant="quiet" onClick={() => { void open(row); }}>{say('details')}</Button> },
  ], []);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {stats && (
        <section aria-label={say('counts.label')} className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 lg:p-6">
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <Count label={say('counts.total')} value={stats.total ?? 0} />
            <Count label={say('counts.today')} value={stats.today ?? 0} />
            <Count label={say('counts.week')} value={stats.this_week ?? 0} />
            <Count label={say('counts.month')} value={stats.this_month ?? 0} />
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 id="audit-check" className="flex items-center gap-2 text-label font-semibold text-ink"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />{say('verify.heading')}</h2>
                <p className="text-caption text-ink-secondary">{say('verify.lead')}</p>
              </div>
              <Button variant="secondary" busy={checking} busyLabel={say('verify.busy')} onClick={verify}>{say('verify.button')}</Button>
            </div>
            {check && (
              check.verified
                ? <InlineNotice tone="success">{say('verify.whole', { count: check.checked })}</InlineNotice>
                : (
                  <InlineNotice tone="danger">
                    <span className="flex flex-col gap-0.5">
                      <span className="font-semibold">{say('verify.broken')}</span>
                      <span>{check.problem || say('verify.failed')}</span>
                    </span>
                  </InlineNotice>
                )
            )}
            {check?.last_hash && <p className="font-mono text-caption break-all text-ink-secondary">{say('verify.lastHash')}: {check.last_hash}</p>}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-4">
        <Field id="audit-search" label={say('filters.search.label')} className="min-w-56 flex-1">
          {(input) => <TextInput {...input} type="search" value={search} placeholder={say('filters.search.placeholder')} onChange={narrow(setSearch)} />}
        </Field>
        <Field id="audit-action" label={say('filters.action.label')} className="w-56">
          {(input) => <Select {...input} value={action} options={[{ value: '', label: say('filters.action.any') }, ...actions.map((one) => ({ value: one, label: one }))]} onChange={narrow(setAction)} />}
        </Field>
        <Field id="audit-about" label={say('filters.about.label')} className="w-44">
          {(input) => <Select {...input} value={about} options={[{ value: '', label: say('filters.about.any') }, ...types.map((one) => ({ value: one, label: one }))]} onChange={narrow(setAbout)} />}
        </Field>
        <Field id="audit-from" label={say('filters.from.label')} className="w-40">
          {(input) => <TextInput {...input} type="date" value={from} onChange={narrow(setFrom)} />}
        </Field>
        <Field id="audit-to" label={say('filters.to.label')} className="w-40">
          {(input) => <TextInput {...input} type="date" value={to} onChange={narrow(setTo)} />}
        </Field>
        {filtered && (
          <Button variant="quiet" onClick={() => { setSearch(''); setAction(''); setAbout(''); setFrom(''); setTo(''); setPage(1); }}>{say('filters.clear')}</Button>
        )}
        <span className="pb-2 text-caption tabular text-ink-secondary" role="status">{say(total === 1 ? 'countOne' : 'countMany', { n: total })}</span>
      </div>

      {failed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}

      {loading && !answer && <Loading><Skeleton kind="card" /></Loading>}

      {answer && (
        <>
          <DataTable
            columns={columns}
            rows={answer?.data ?? []}
            rowKey={(row) => String(row.id)}
            caption={say('title')}
            pageSize={PER_PAGE}
            empty={filtered
              ? <EmptyState icon={SearchX} title={say('none.title')}>{say('none.text')}</EmptyState>
              : <EmptyState title={say('empty.title')}>{say('empty.text')}</EmptyState>}
          />
          {pages > 1 && (
            <nav aria-label={say('title')} className="flex items-center justify-between rounded-card border border-line bg-surface px-4 py-2">
              <Button size="sm" variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>{say('previous')}</Button>
              <span className="text-caption tabular text-ink-secondary">{say('page', { page, pages })}</span>
              <Button size="sm" variant="quiet" disabled={page >= pages} onClick={() => setPage(page + 1)}>{say('next')}</Button>
            </nav>
          )}
        </>
      )}

      <DetailDialog entry={entryFailed ? null : entry} onClose={() => { setEntry(null); setEntryFailed(false); }} />
      {entryFailed && <InlineNotice tone="danger">{say('loadFailed')}</InlineNotice>}
    </div>
  );
}
