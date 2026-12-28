import React, { useId } from 'react';
import { Clapperboard, Star } from 'lucide-react';
import { words } from '../../messages';
import broadcastWords from '../../messages/broadcast';
import { cardOrder, cardParts, duration, fieldText } from '../../services/broadcast';
import { Button, Checkbox, Dialog, StatusPill, calendarDay, formatBytes } from '../../ui';

const say = words(broadcastWords);

/** A field as the page shows it: the day as the kit writes days. */
const shownText = (clip, field) => (field === 'date' && clip.date ? calendarDay(clip.date) : fieldText(field, clip, { years: say('years') }));

/** What a clip is, as Broadcast may see it, on one card: the picture, who and what in three lines, and what can be done. */
export function ClipCard({ clip, fields, selected, onSelect, onPreview, onFlag, mayFlag }) {
  const { title, who, when } = cardParts(fields, clip, (field) => shownText(clip, field), clip.size_bytes != null ? formatBytes(clip.size_bytes) : null);

  return (
    <li className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3">
      <button type="button" onClick={onPreview} aria-label={`${say('results.preview')} ${clip.clip_tag ?? clip.media_id}`} className="relative aspect-video overflow-hidden rounded-control bg-canvas text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        {clip.thumb_url
          ? <img src={clip.thumb_url} alt="" className="h-full w-full object-cover" />
          : (
            <span className="flex h-full flex-col items-center justify-center gap-1 px-3 text-center text-caption text-ink-muted">
              <Clapperboard className="h-5 w-5" aria-hidden="true" />
              {say('results.noPreview')}
            </span>
          )}
        {clip.duration_seconds != null && (
          <span className="tabular absolute right-1.5 bottom-1.5 rounded-pill bg-ink/75 px-1.5 py-0.5 text-caption text-surface">{duration(clip.duration_seconds)}</span>
        )}
      </button>

      <div className="flex flex-col gap-0.5">
        <p className="truncate text-body font-medium text-ink" title={title}>{title}</p>
        {who && <p className="truncate text-caption text-ink-secondary" title={who}>{who}</p>}
        {when && <p className="truncate text-caption text-ink-muted" title={when}>{when}</p>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Checkbox checked={selected} onChange={onSelect} aria-label={say('results.select', { code: clip.clip_tag ?? clip.media_id })} label={say('results.selectLabel')} className="text-caption text-ink-secondary" />
        <span className="flex items-center gap-1">
          {clip.flagged && <StatusPill tone="warning" icon={Star}>{say('results.flagged')}</StatusPill>}
        </span>
        <span className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="quiet" onClick={onPreview}>{say('results.preview')}</Button>
          {mayFlag && (
            <Button size="sm" variant={clip.flagged ? 'secondary' : 'quiet'} onClick={onFlag}>
              {clip.flagged ? say('results.unflag') : say('results.flag')}
            </Button>
          )}
        </span>
      </div>
    </li>
  );
}

/** The preview of one clip through the server's own file, with what Broadcast may know of it; the staff may flag it here, where they decide. */
export function PreviewDialog({ clip, fields, mayFlag = false, onFlag, onClose }) {
  return (
    <Dialog open={Boolean(clip)} title={clip ? say('previewTitle', { code: clip.clip_tag ?? clip.media_id }) : ''} width="max-w-3xl" onClose={onClose}>
      {clip && (
        <div className="flex flex-col gap-3">
          {clip.proxy_url
            ? <video controls preload="metadata" src={clip.proxy_url} poster={clip.thumb_url ?? undefined} aria-label={say('previewTitle', { code: clip.clip_tag ?? clip.media_id })} className="aspect-video w-full rounded-control bg-ink" />
            : <p className="rounded-control bg-canvas px-3 py-6 text-center text-ink-secondary">{say('results.noPreview')}</p>}
          {/* Every visible field, labelled, in the server's order: one cell each, so a label is never taken for a value */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-caption sm:grid-cols-3">
            {cardOrder(fields).map((field) => (
              <div key={field} className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-ink-secondary">{say(`fields.${field}`)}</dt>
                <dd className="truncate text-ink" title={shownText(clip, field)}>{shownText(clip, field)}</dd>
              </div>
            ))}
            <div className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-ink-secondary">{say('fields.size')}</dt>
              <dd className="tabular text-ink">{formatBytes(clip.size_bytes)}</dd>
            </div>
          </dl>

          {mayFlag && (
            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              {clip.flagged && <StatusPill tone="warning" icon={Star}>{say('results.flagged')}</StatusPill>}
              <Button variant={clip.flagged ? 'secondary' : 'primary'} icon={Star} onClick={() => onFlag(clip)}>{clip.flagged ? say('results.unflag') : say('results.flag')}</Button>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** The selection and the way to download, kept where the hand is; shown only while something is selected. */
export function DownloadBar({ selected, busy, onDownload, onClear }) {
  return (
    <div role="region" aria-label={say('download.bar')} className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line-strong bg-surface px-4 py-3 shadow-dialog">
      <span className="text-body text-ink">{say('download.selected', { count: selected.size })}</span>
      <span className="flex items-center gap-2">
        <Button variant="quiet" size="sm" disabled={busy} onClick={onClear}>{say('search.clearSelection')}</Button>
        <Button variant="primary" busy={busy} busyLabel={say('download.working')} onClick={onDownload}>{say('download.button')}</Button>
      </span>
    </div>
  );
}

