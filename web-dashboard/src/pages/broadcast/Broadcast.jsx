import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Star } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { words } from '../../messages';
import broadcastWords from '../../messages/broadcast';
import { settingsService } from '../../services/api';
import { broadcastService, manifestText, queryOf } from '../../services/broadcast';
import { formFromSettings } from '../../services/tagForm';
import { saveBlob } from '../../services/oversight';
import { Banner, Button, Checkbox, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, TextInput, useToast, cx } from '../../ui';
import { ClipCard, DownloadBar, PreviewDialog } from './parts';

const say = words(broadcastWords);

/** The roles that may flag a clip for Broadcast (03, section 8): the staff, never Broadcast itself */
const MAY_FLAG = ['admin', 'team-lead', 'group-leader', 'qa', 'qa-lead', 'backup-lead', 'backup', 'editor'];

const emptyForm = { q: '', condition: '', region: '', age_min: '', age_max: '', date_from: '', date_to: '', flagged: false };

/** The search as the server takes it: `flagged` only when asked for */
const askOf = (form) => ({ ...queryOf({ ...form, flagged: '' }), ...(form.flagged ? { flagged: '1' } : {}) });

/**
 * The Broadcast library (docs/upgrade/08-design-system-and-ux.md, section 8.1; 06, AT-14): find
 * the meeting's named clips by what Broadcast may see of them, preview them through the server's
 * own file, flag them (the staff) and download what was chosen with what to check it against.
 */
export default function Broadcast() {
  const { hasAnyRole } = useAuth();
  const toast = useToast();
  const mayFlag = Boolean(hasAnyRole?.(MAY_FLAG));

  const [lists, setLists] = useState({ conditions: [], regions: [] });
  const [form, setForm] = useState(emptyForm);
  const [asked, setAsked] = useState({ ...emptyForm, flagged: false });
  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState(null);
  const [queue, setQueue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    settingsService.getTagForm().then((settings) => {
      const tagForm = formFromSettings(settings);

      setLists({ conditions: tagForm.conditions.map((option) => ({ value: option.value, label: option.label })), regions: tagForm.regions.map((option) => ({ value: option.value, label: option.label })) });
    }).catch(() => undefined);
  }, []);

  const readQueue = useCallback(async () => {
    try {
      setQueue(await broadcastService.flagged());
    } catch {
      setQueue((now) => now ?? { clips: [], total: 0, fields: [] });
    }
  }, []);

  const search = useCallback(async (withPage = 1) => {
    setLoading(true);

    try {
      const found = await broadcastService.search({ ...askOf(asked), page: withPage });

      setAnswer(found);
      setPage(found.page ?? withPage);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [asked]);

  useEffect(() => {
    void search(1);
  }, [search]);

  useEffect(() => {
    void readQueue();
  }, [readQueue]);

  const fields = answer?.fields ?? queue?.fields ?? ['clip_tag', 'full_name', 'condition', 'region', 'date'];

  const submit = (event) => {
    event.preventDefault();
    setAsked(form);
  };

  const toggle = (mediaId) => setSelected((now) => {
    const next = new Set(now);

    if (next.has(mediaId)) next.delete(mediaId); else next.add(mediaId);

    return next;
  });

  const flag = async (clip) => {
    try {
      await (clip.flagged ? broadcastService.unflag(clip.media_id) : broadcastService.flag(clip.media_id));
      toast.show(clip.flagged ? say('unflagged') : say('flagged'));
      setAnswer((now) => (now ? { ...now, clips: now.clips.map((one) => (one.media_id === clip.media_id ? { ...one, flagged: !clip.flagged } : one)) } : now));
      // The preview, when it is this clip that was flagged from it
      setPreview((now) => (now && now.media_id === clip.media_id ? { ...now, flagged: !clip.flagged } : now));
      void readQueue();
    } catch (error) {
      toast.show(say(`flagRefused.${error?.error}`) === `flagRefused.${error?.error}` ? say('flagRefused.not_in_library') : say(`flagRefused.${error?.error}`), { tone: 'warning' });
    }
  };

  const download = async (ids) => {
    setDownloading(true);

    try {
      const given = await broadcastService.downloads([...ids]);

      // The browser takes each file; this page cannot vouch for what it saved, so it gives the list to check against
      for (const one of given.manifest ?? []) {
        const link = document.createElement('a');

        link.href = one.url;
        link.download = one.filename;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }

      if ((given.manifest ?? []).length > 0) {
        saveBlob(new Blob([manifestText(given)], { type: 'text/plain' }), `gate1-manifest-${new Date().toISOString().slice(0, 10)}.txt`);
      }

      const missing = given.missing ?? [];
      const missingText = missing.map((one) => `${one.media_id} (${say(`download.reasons.${one.reason}`)})`).join(', ');

      toast.show(missing.length > 0 ? say('download.missing', { count: missing.length, list: missingText }) : say('download.done', { count: given.manifest.length }), { tone: missing.length > 0 ? 'warning' : 'success' });
      setSelected(new Set());
    } catch {
      toast.show(say('download.refused'), { tone: 'warning' });
    } finally {
      setDownloading(false);
    }
  };

  const pages = answer?.pages ?? 1;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {failed && !answer && <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={() => search(1)}>{say('retry')}</Button>}>
        </Banner>}
      {failed && answer && <InlineNotice tone="warning">{say('loadFailed')}</InlineNotice>}

      {/* Flagged for you: what the staff chose, latest first */}
      <section aria-labelledby="queue-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            {/* The count stands beside the title, so the section keeps its plain name */}
            <div className="flex items-center gap-2">
              <h2 id="queue-title" className="text-title text-ink">{say('queue.title')}</h2>
              {queue?.total > 0 && <span className="tabular rounded-pill bg-primary-soft px-2 py-0.5 text-caption text-primary">{queue.total}</span>}
            </div>
            <p className="text-body text-ink-secondary">{say('queue.lead')}</p>
          </div>
          {queue?.clips?.length > 0 && <Button variant="secondary" icon={Download} onClick={() => download(queue.clips.map((clip) => clip.media_id))}>{say('queue.downloadAll')}</Button>}
        </div>
        {queue === null
          ? <Skeleton kind="card" />
          : queue.clips.length === 0
            ? (
              // An empty queue is not a problem: one quiet line, so the clips stay above the fold
              <p className="flex items-center gap-2 rounded-control border border-dashed border-line bg-surface px-4 py-3 text-body text-ink-secondary">
                <Star className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
                {say('queue.none')}
              </p>
            )
            : (
              <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
                {queue.clips.map((clip) => (
                  <li key={clip.media_id}>
                    <button type="button" onClick={() => setPreview(clip)} className="flex w-full flex-col gap-2 rounded-card border border-line bg-surface p-2 text-left hover:bg-canvas focus-visible:outline-2 focus-visible:outline-primary">
                      <span className="aspect-video overflow-hidden rounded-control bg-canvas">
                        {clip.thumb_url && <img src={clip.thumb_url} alt="" className="h-full w-full object-cover" />}
                      </span>
                      <span className="truncate text-caption text-ink">{clip.clip_tag}</span>
                      {clip.full_name !== undefined && <span className="truncate text-caption text-ink-secondary">{clip.full_name}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
      </section>

      {/* The search: over what Broadcast may see, and nothing else */}
      <form onSubmit={submit} aria-label={say('title')} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Field id="broadcast-q" label={say('search.q')} className="xl:col-span-1">
            {(input) => <TextInput {...input} value={form.q} placeholder={say('search.qPlaceholder')} onChange={(e) => setForm({ ...form, q: e.target.value })} />}
          </Field>
          <Field id="broadcast-condition" label={say('search.condition')}>
            {(input) => (
              <Select {...input} options={lists.conditions} value={form.condition} placeholder={say('search.any')} onChange={(e) => setForm({ ...form, condition: e.target.value })} />
            )}
          </Field>
          <Field id="broadcast-region" label={say('search.region')}>
            {(input) => (
              <Select {...input} options={lists.regions} value={form.region} placeholder={say('search.any')} onChange={(e) => setForm({ ...form, region: e.target.value })} />
            )}
          </Field>
          <Field id="broadcast-age-from" label={say('search.age')} help={say('search.ageHint')}>
            {(input) => (
              <span className="flex items-center gap-2">
                <TextInput {...input} type="number" min="0" max="130" placeholder={say('search.from')} value={form.age_min} onChange={(e) => setForm({ ...form, age_min: e.target.value })} className="w-24" />
                <TextInput aria-label={say('search.ageTo')} type="number" min="0" max="130" placeholder={say('search.to')} value={form.age_max} onChange={(e) => setForm({ ...form, age_max: e.target.value })} className="w-24" />
              </span>
            )}
          </Field>
          <Field id="broadcast-date-from" label={say('search.date')} help={say('search.dateHint')}>
            {(input) => (
              <span className="flex items-center gap-2">
                <TextInput {...input} type="date" aria-label={say('search.dateFrom')} value={form.date_from} onChange={(e) => setForm({ ...form, date_from: e.target.value })} className="w-40" />
                <TextInput aria-label={say('search.dateTo')} type="date" value={form.date_to} onChange={(e) => setForm({ ...form, date_to: e.target.value })} className="w-40" />
              </span>
            )}
          </Field>
          <div className="flex flex-col gap-2 pb-1">
            <Checkbox checked={form.flagged} onChange={(e) => setForm({ ...form, flagged: e.target.checked })} label={say('search.flaggedOnly')} />
            <span className="flex items-center gap-2">
              <Button type="submit" variant="primary">{say('search.submit')}</Button>
              <Button variant="quiet" onClick={() => { setForm(emptyForm); setAsked({ ...emptyForm, flagged: false }); }}>{say('search.clear')}</Button>
            </span>
          </div>
        </div>
      </form>

      {/* The results */}
      <section aria-labelledby="results-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 id="results-title" className="text-title text-ink">{answer ? say(answer.total === 1 ? 'results.countOne' : 'results.count', { count: answer.total }) : ''}</h2>
            {answer?.clips?.length > 0 && <p className="text-caption text-ink-secondary">{say('search.hint')}</p>}
          </div>
          {pages > 1 && (
            <nav className="flex items-center gap-2" aria-label={say('results.page', { page, pages })}>
              <Button variant="quiet" size="sm" disabled={page <= 1 || loading} onClick={() => search(page - 1)} icon={ChevronLeft}>{say('results.previous')}</Button>
              <span className="tabular text-caption text-ink-secondary">{say('results.page', { page, pages })}</span>
              <Button variant="quiet" size="sm" disabled={page >= pages || loading} onClick={() => search(page + 1)}>{say('results.next')}<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
            </nav>
          )}
        </div>

        {loading && !answer && (
          <Loading>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">{[0, 1, 2, 3, 4].map((at) => <Skeleton key={at} kind="card" className="h-72" />)}</div>
          </Loading>
        )}

        {answer && answer.clips.length === 0 && <EmptyState icon={Star} title={say('results.none')} />}

        {answer && answer.clips.length > 0 && (
          <ul className={cx('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4', loading && 'opacity-60')} aria-busy={loading || undefined}>
            {answer.clips.map((clip) => (
              <ClipCard
                key={clip.media_id}
                clip={clip}
                fields={fields}
                mayFlag={mayFlag}
                selected={selected.has(clip.media_id)}
                onSelect={() => toggle(clip.media_id)}
                onPreview={() => setPreview(clip)}
                onFlag={() => flag(clip)}
              />
            ))}
          </ul>
        )}
      </section>

      {/* The bar comes only when it has something to do, so it never covers the clips while it cannot */}
      {selected.size > 0 && <DownloadBar selected={selected} busy={downloading} onClear={() => setSelected(new Set())} onDownload={() => download(selected)} />}

      <PreviewDialog clip={preview} fields={fields} mayFlag={mayFlag} onFlag={flag} onClose={() => setPreview(null)} />
    </div>
  );
}
