import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Clapperboard, ExternalLink, Play, X } from 'lucide-react';
import { Button, Dialog, EmptyState, Field, InlineNotice, Loading, Select, Skeleton, TextInput, cx } from '@gate1/ui';
import { extensionOf, filename } from '../../../src/core/tagging/template';
import { t } from '../messages';
import { TagFormFields } from './TagFormFields';
import type { Playback, TagForm, TagValues } from './types';
import type { Tagging } from './useTagging';

/** The window's own player cannot take a clip: what it says, by why (04, section 7.3) */
export type SystemPlayback = Extract<Playback, { how: 'system' }>;

/** A clip's format as a person says it: "HEVC", "ProRes", or the code itself when the words do not know it */
export function formatNamed(playback: SystemPlayback): string {
  const code = playback.reason === 'audio' ? playback.audio : playback.reason === 'container' ? playback.container : playback.video;
  const key = `tagging.formats.${code ?? ''}`;
  const said = t(key);

  return code && said !== key ? said : t('tagging.player.unknownFormat');
}

/** Why the clip plays elsewhere, in the window's words */
export function whyElsewhere(playback: SystemPlayback): string {
  return t(`tagging.player.why.${playback.reason}`, { format: formatNamed(playback) });
}

/** A reason for setting a clip aside, as its list names it */
export function reasonLabel(form: TagForm | null, value: string | null): string {
  return form?.discard_reasons.find((option) => option.value === value)?.label ?? value ?? '';
}

/** The one-line fields, where Enter says "Save and next" as the button does */
const textInputs = new Set(['text', 'number', 'search', 'email', 'url', 'tel', 'password']);
const seekBy = (player: HTMLVideoElement, seconds: number) => {
  player.currentTime = Math.max(0, Math.min(Number.isFinite(player.duration) ? player.duration : player.currentTime, player.currentTime + seconds));
};

/**
 * The tagging screen (docs/upgrade/04-editor-agent.md, section 7; 08, section 8.2): the clip
 * playing on the left, its form on the right, clip n of m, and one thing to do: Save and next.
 * The shortcuts are printed at the bottom, and the same words are the buttons in the header.
 *
 * `floating`: this is the small form beside the system's player (section 7.3), which has no player
 * of its own: the form alone, the clips moved between from its header, and Close for Back.
 */
export function TaggingPage({ tagging, platform, onLeave, floating = false }: { tagging: Tagging; platform: string; onLeave: () => void; floating?: boolean }) {
  const mod = platform === 'darwin' ? '⌘' : 'Ctrl';
  const video = useRef<HTMLVideoElement>(null);
  /** The clip whose file the window's player could not play: it opens in the system's player instead */
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const latest = useRef(tagging);
  latest.current = tagging;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const here = latest.current;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const tag = target?.tagName ?? '';
      const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const command = event.metaKey || event.ctrlKey;

      // A dialog has the word
      if (here.dialog) return;

      const clip = here.current;

      if (!clip) return;

      const readOnly = here.closed !== null;
      // A clip kept without a name is not to be named: Enter does nothing
      const kept = clip.status === 'untagged';
      const field = tag === 'INPUT' && target instanceof HTMLInputElement && textInputs.has(target.type);

      if (event.key === 'Enter' && !event.shiftKey && (command || field)) {
        event.preventDefault();
        if (!here.busy && !readOnly && !kept) void here.save();

        return;
      }

      if (command && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        if (!here.busy && !readOnly && clip.status !== 'discarded') here.askDiscard();

        return;
      }

      // The arrows choose another clip when they are not selecting text or moving by a word
      if (!inField && (event.shiftKey || event.altKey) && event.key === 'ArrowRight') {
        event.preventDefault();
        if (!here.busy) void here.next();

        return;
      }

      if (!inField && (event.shiftKey || event.altKey) && event.key === 'ArrowLeft') {
        event.preventDefault();
        if (!here.busy) void here.previous();

        return;
      }

      // Space and the plain arrows belong to whatever has the focus: a field, a button, or the player's own controls
      if (inField || tag === 'BUTTON' || tag === 'VIDEO' || tag === 'A') return;

      const player = video.current;

      if (!player) return;

      if (event.code === 'Space') {
        event.preventDefault();
        if (player.paused) void player.play();
        else player.pause();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        seekBy(player, event.key === 'ArrowLeft' ? -5 : 5);
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const clip = tagging.current;
  const readOnly = tagging.closed !== null;
  // An administrator kept this clip without a name (05, section 6): there is nothing to name here
  const kept = clip?.status === 'untagged';
  const previous = () => { void (clip ? tagging.previous() : tagging.goTo(tagging.order.length - 1)); };
  // The window's way back is Today; the small form's is to close
  const back = floating
    ? <Button size="sm" variant="quiet" icon={X} onClick={onLeave} aria-label={t('tagging.close')}>{t('tagging.close')}</Button>
    : <Button size="sm" variant="quiet" onClick={onLeave}>← {t('tagging.back')}</Button>;
  const skeleton = (
    <Loading label={t('tagging.opening')}>
      <div className={floating ? 'flex min-h-0 flex-1 flex-col gap-5 p-5' : 'grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_25rem] grid-rows-[minmax(0,1fr)]'} aria-busy="true">
        {!floating && <div className="bg-black p-4"><Skeleton kind="card" className="h-full" /></div>}
        <div className="flex flex-col gap-5 border-l border-line bg-surface p-5">
          <Skeleton kind="title" />
          <Skeleton kind="card" className="h-[var(--control-height)]" />
          <Skeleton kind="card" className="h-[var(--control-height)]" />
          <Skeleton kind="card" className="h-[var(--control-height)]" />
          <Skeleton kind="card" className="h-[var(--control-height)]" />
        </div>
      </div>
    </Loading>
  );

  if (tagging.phase === 'listing' || tagging.phase === 'opening') {
    return <Frame back={back}>{skeleton}</Frame>;
  }

  if (tagging.phase === 'failed') {
    return (
      <Frame back={back}>
        <div className="flex flex-1 items-center justify-center p-6">
          <InlineNotice role="alert" tone="danger" className="max-w-md" action={<Button size="sm" variant="quiet" onClick={() => { void tagging.open(); }}>{t('shell.couldNotRead.tryAgain')}</Button>}>
            {t('tagging.failedToList')}
          </InlineNotice>
        </div>
      </Frame>
    );
  }

  // No clip on screen: the sitting is over, or nothing ever waited
  if (!clip) {
    const left = tagging.left;
    const ending = tagging.order.length === 0
      ? { Icon: Clapperboard, title: t('tagging.none.title'), text: t('tagging.none.text') }
      : left === 0
        ? { Icon: CheckCircle2, title: t('tagging.done.title'), text: t('tagging.done.text', { named: tagging.named }) }
        : { Icon: Clapperboard, title: t('tagging.skipped.title', { n: left }), text: t('tagging.skipped.text') };

    return (
      <Frame
        back={back}
        actions={tagging.order.length > 0 && <Button size="sm" variant="quiet" onClick={previous}>{t('tagging.previous')}</Button>}
      >
        <EmptyState icon={ending.Icon} title={ending.title} className="m-6 w-full max-w-md self-center" action={(
          <div className="flex flex-wrap justify-center gap-2">
            {left > 0 && <Button variant="primary" onClick={tagging.goToFirstWaiting}>{t('tagging.skipped.action')}</Button>}
            <Button variant={left > 0 ? 'secondary' : 'primary'} onClick={onLeave}>{t('tagging.back')}</Button>
          </div>
        )}>
          {ending.text}
        </EmptyState>
      </Frame>
    );
  }

  const playback: Playback = tagging.playback ?? { how: 'system', container: null, video: null, audio: null, reason: 'unreadable' };
  const inTheWindow = playback.how === 'window' && failedFor !== clip.mediaId && Boolean(tagging.src);
  // What is said when the clip does not play here: a file the window's player refused is spoken of as unreadable
  const elsewhere: SystemPlayback = playback.how === 'system' ? playback : { how: 'system', container: playback.container, video: playback.video, audio: playback.audio, reason: 'unreadable' };
  const name = tagging.form ? filename(tagging.form, tagging.values, clip.clipTag ?? '', extensionOf(clip.localPath ?? '')) : '';
  const position = (
    <div className="flex min-w-0 flex-col">
      <span className="truncate text-label text-ink">{t(clip.cardLabel ? 'tagging.position' : 'tagging.positionNoCard', { card: clip.cardLabel ?? '', n: tagging.at + 1, m: tagging.order.length })}</span>
      <span className="truncate text-caption text-ink-secondary">
        {t('tagging.left', { n: tagging.left })}
        {kept ? ` · ${t('tagging.kept.title')}` : clip.status === 'discarded' && clip.discard?.reason ? ` · ${t('tagging.setAsideDone', { reason: reasonLabel(tagging.form, clip.discard.reason) })}` : ''}
      </span>
    </div>
  );
  // The clips around this one: beside the position in the window's header, in the small form's header too
  const around = (
    <>
      <Button size="sm" variant="quiet" aria-label={floating ? t('tagging.previous') : undefined} disabled={tagging.busy !== null || tagging.at <= 0} onClick={previous}>{floating ? <ChevronLeft className="h-4 w-4" aria-hidden="true" /> : t('tagging.previous')}</Button>
      <Button size="sm" variant="quiet" aria-label={floating ? t('tagging.next') : undefined} disabled={tagging.busy !== null || tagging.at >= tagging.order.length - 1} onClick={() => { void tagging.next(); }}>{floating ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : t('tagging.next')}</Button>
    </>
  );
  // The person's decision on this clip: the one thing to do
  const decision = (
    <>
      {clip.status === 'discarded'
        ? <Button size="sm" disabled={readOnly || tagging.from !== 'server'} busy={tagging.busy === 'taking-back'} busyLabel={t('tagging.takingBack')} onClick={() => { void tagging.takeBack(); }}>{t('tagging.takeBack')}</Button>
        : <Button size="sm" disabled={readOnly || tagging.from !== 'server' || tagging.busy !== null} onClick={tagging.askDiscard}>{t('tagging.setAside')}</Button>}
      {!kept && (
        <Button size="sm" variant="primary" disabled={readOnly || tagging.from !== 'server'} busy={tagging.busy === 'saving'} busyLabel={t('tagging.saving')} onClick={() => { void tagging.save(); }}>
          {t('tagging.save')} <kbd className="ml-1 rounded-control bg-primary-hover/40 px-1 font-sans text-caption">{mod}↵</kbd>
        </Button>
      )}
    </>
  );
  const form = (
    <section aria-labelledby="tag-form-title" className={cx('flex min-h-0 flex-col bg-surface', !floating && 'border-l border-line')}>
      <form className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 pb-3" onSubmit={(event) => { event.preventDefault(); if (!readOnly && !kept) void tagging.save(); }} noValidate aria-busy={tagging.busy !== null}>
        <h2 id="tag-form-title" className="text-body font-semibold text-ink">{kept ? t('tagging.kept.title') : t('tagging.form.title')}</h2>
        {/* A clip an administrator kept without a name (05, section 6): nothing to fill in, and why */}
        {kept ? (
          <p className="rounded-control border border-line bg-canvas p-3 text-body text-ink-secondary" role="status">{t('tagging.kept.note')}</p>
        ) : tagging.form && (
          <TagFormFields form={tagging.form} values={tagging.values} errors={tagging.errors} readOnly={readOnly || tagging.busy === 'saving'} onChange={tagging.keep} focusKey={clip.mediaId} />
        )}
      </form>

      {/* The name the clip will be given stays in view, whatever the form's height */}
      <div className="shrink-0 border-t border-line bg-canvas px-5 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-caption text-ink-secondary">{kept ? t('tagging.kept.file', { file: clip.originalFilename ?? clip.clipTag ?? '' }) : t('tagging.savedAs')}</p>
          {tagging.dirty && !readOnly && (
            <Button type="button" size="sm" variant="quiet" onClick={() => { void tagging.dropTyping(); }}>{t('tagging.clearTyping')}</Button>
          )}
        </div>
        {clip.status === 'tagged' && clip.displayFilename && !clip.needsName && <p className="text-caption text-ink-secondary">{t('tagging.savedAsTagged', { name: clip.displayFilename })}</p>}
        {!kept && <code className="block break-all font-mono text-caption text-ink">{name}</code>}
        {clip.needsName && (
          <div className="mt-2 flex items-start justify-between gap-3 rounded-control border border-warning bg-warning-soft px-3 py-2" role="status">
            <p className="min-w-0 text-caption text-ink">{t('tagging.fileRenamed', { file: fileNameOf(clip.localPath), name: clip.displayFilename ?? '' })}</p>
            <Button type="button" size="sm" className="shrink-0" disabled={readOnly || tagging.busy !== null} onClick={() => { void tagging.nameFile(clip.mediaId); }}>{t('tagging.giveItsName')}</Button>
          </div>
        )}
      </div>
    </section>
  );

  return (
    <Frame
      back={back}
      mod={mod}
      shortcuts={floating ? t('tagging.floatingShortcuts', { mod }) : t('tagging.shortcuts', { mod })}
      position={position}
      before={floating ? around : undefined}
      actions={floating ? undefined : <>{around}{decision}</>}
      bar={floating ? decision : undefined}
    >
      {(tagging.from === 'this-computer' || tagging.fromName || readOnly || tagging.notice) && (
        <div className="flex shrink-0 flex-col gap-2 px-4 pt-3">
          {tagging.from === 'this-computer' && <InlineNotice role="status" tone="warning">{t('tagging.offline')}</InlineNotice>}
          {/* The file was already named as the form names a clip: its values are read from the name and wait to be checked */}
          {tagging.fromName && !tagging.dirty && !readOnly && <InlineNotice role="status" tone="primary">{t('tagging.fromName')}</InlineNotice>}
          {readOnly && <InlineNotice role="alert" tone="warning">{tagging.closed}</InlineNotice>}
          {tagging.notice && (
            <InlineNotice
              role={tagging.notice.tone === 'danger' ? 'alert' : 'status'}
              tone={tagging.notice.tone}
              action={tagging.notice.retry
                ? <Button size="sm" variant="quiet" onClick={tagging.retry}>{t('shell.couldNotRead.tryAgain')}</Button>
                : <Button size="sm" variant="quiet" onClick={tagging.dismissNotice}>{t('tagging.dismiss')}</Button>}
            >
              {tagging.notice.text}
            </InlineNotice>
          )}
        </div>
      )}

      {floating ? form : (
        <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_25rem] grid-rows-[minmax(0,1fr)]">
          <section aria-label={t('tagging.player.label')} className="flex min-h-0 flex-col overflow-hidden bg-black">
            {inTheWindow ? (
              <video
                key={clip.mediaId}
                ref={video}
                src={tagging.src ?? undefined}
                controls
                autoPlay
                playsInline
                preload="metadata"
                className="h-full w-full object-contain"
                onError={() => setFailedFor(clip.mediaId)}
              />
            ) : (
              <SystemPlayer
                kind={!clip.localPath && elsewhere.reason === 'unreadable' ? 'missing' : failedFor === clip.mediaId ? 'failed' : tagging.floating ? 'beside' : tagging.openedExternal ? 'opened' : 'system'}
                why={whyElsewhere(elsewhere)}
                busy={tagging.busy === 'opening-external'}
                onOpen={() => { void tagging.openExternal(); }}
              />
            )}
          </section>
          {form}
        </main>
      )}

      {tagging.dialog === 'discard' && <DiscardDialog tagging={tagging} />}
      {tagging.dialog === 'leave' && <LeaveDialog tagging={tagging} />}
      {tagging.dialog === 'conflict' && <ConflictDialog tagging={tagging} />}
    </Frame>
  );
}

/**
 * The frame of the tagging screen: the way back, where we are, the clips around, the person's
 * words, and the shortcuts. In the small form the decision on the clip is a bar of its own above
 * the shortcuts, for want of room in the header.
 */
function Frame({ back, mod, shortcuts, position, before, actions, bar, children }: {
  back: React.ReactNode;
  mod?: string;
  shortcuts?: string;
  position?: React.ReactNode;
  before?: React.ReactNode;
  actions?: React.ReactNode;
  bar?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          {back}
          {before}
          {position}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </header>
      {children}
      {bar && <div className="flex shrink-0 justify-end gap-2 border-t border-line bg-surface px-4 py-2.5">{bar}</div>}
      {shortcuts && <footer className="shrink-0 border-t border-line bg-surface px-4 py-1.5 text-caption text-ink-secondary">{shortcuts}</footer>}
    </div>
  );
}

/**
 * In the place of the player, when the clip does not play here: where it plays, why, and the way to
 * open it. A file that is gone from this computer has no way to open: it can still be named.
 */
function SystemPlayer({ kind, why, busy, onOpen }: { kind: 'system' | 'opened' | 'beside' | 'failed' | 'missing'; why: string; busy: boolean; onOpen: () => void }) {
  const lead = { system: t('tagging.player.system'), opened: t('tagging.player.opened'), beside: t('tagging.player.beside'), failed: t('tagging.player.failed'), missing: t('tagging.player.missing') }[kind];

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <Clapperboard className="h-8 w-8 text-surface" aria-hidden="true" />
      <p className="max-w-sm text-body text-surface">{lead}</p>
      {kind !== 'missing' && <p className="max-w-sm text-caption text-surface opacity-80">{why}</p>}
      {kind !== 'missing' && (
        <Button icon={kind === 'opened' ? Play : ExternalLink} busy={busy} busyLabel={t('tagging.opening')} onClick={onOpen}>
          {kind === 'beside' ? t('tagging.player.showForm') : kind === 'opened' ? t('tagging.player.openAgain') : t('tagging.player.open')}
        </Button>
      )}
    </div>
  );
}

/** "Set this clip aside?": the reason from the list, a note if the person likes, and the two ways out. */
function DiscardDialog({ tagging }: { tagging: Tagging }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  return (
    <Dialog
      open
      title={t('tagging.discard.title')}
      onClose={tagging.closeDialog}
      actions={[
        { label: t('tagging.discard.keep'), onClick: tagging.closeDialog },
        { label: t('tagging.discard.action'), variant: 'primary', busy: tagging.busy === 'discarding', busyLabel: t('tagging.settingAside'), disabled: reason === '', onClick: () => { void tagging.discard(reason, note); } },
      ]}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); if (reason !== '') void tagging.discard(reason, note); }}>
        <p>{t('tagging.discard.body')}</p>
        {tagging.dialogError && <InlineNotice role="alert" tone="danger">{tagging.dialogError}</InlineNotice>}
        <Field id="tag-discard-reason" label={t('tagging.discard.reason')} required>
          {(input) => (
            <Select
              id={input.id}
              options={(tagging.form?.discard_reasons ?? []).map((option) => ({ value: option.value, label: option.label }))}
              placeholder={t('tagging.form.choose')}
              value={reason}
              onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setReason(event.target.value)}
            />
          )}
        </Field>
        <Field id="tag-discard-note" label={t('tagging.discard.note')}>
          {(input) => <TextInput id={input.id} value={note} placeholder={t('tagging.discard.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}

/** "Leave this clip undecided?": what is typed stays as a draft on this computer. */
function LeaveDialog({ tagging }: { tagging: Tagging }) {
  const go = () => {
    tagging.closeDialog();
    void tagging.next(true);
  };

  return (
    <Dialog
      open
      title={t('tagging.leave.title')}
      onClose={tagging.closeDialog}
      actions={[
        { label: t('tagging.leave.keep'), onClick: tagging.closeDialog },
        { label: t('tagging.leave.action'), variant: 'primary', onClick: go },
      ]}
    >
      <p>{t('tagging.leave.body')}</p>
    </Dialog>
  );
}

/** "This clip was updated by someone else.": their values, and the person's choice. */
function ConflictDialog({ tagging }: { tagging: Tagging }) {
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const conflict = tagging.conflict;

  const overwrite = () => {
    if (!conflict) return;

    // Why is kept with the clip, so it is asked for before anything is sent
    if (note.trim() === '') {
      setTried(true);

      return;
    }

    void tagging.save({ revision: conflict.currentRevision, reason: note.trim() });
  };

  return (
    <Dialog
      open
      title={t('tagging.conflict.title')}
      onClose={tagging.closeDialog}
      actions={[
        { label: t('tagging.conflict.reload'), onClick: () => { void tagging.reload(); } },
        { label: t('tagging.conflict.overwrite'), variant: 'primary', busy: tagging.busy === 'saving', busyLabel: t('tagging.saving'), onClick: overwrite },
      ]}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); overwrite(); }}>
        <p>{t('tagging.conflict.body')}</p>
        {conflict?.currentValues && <TheirValues form={tagging.form} values={conflict.currentValues} />}
        <Field id="tag-conflict-note" label={t('tagging.conflict.note')} error={t('tagging.conflict.noteRequired')} forceError={tried}>
          {(input) => <TextInput id={input.id} value={note} placeholder={t('tagging.conflict.notePlaceholder')} onChange={(event) => { setNote(event.target.value); setTried(false); }} />}
        </Field>
      </form>
    </Dialog>
  );
}

/** What the server holds for the clip now, as the form would show it: only the fields that have something in them */
function TheirValues({ form, values }: { form: TagForm | null; values: TagValues }) {
  const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  // A value from a list is said by its name, as the form shows it
  const named = (options: TagForm['conditions'], value: unknown) => options.find((option) => option.value === value)?.label ?? text(value);
  const rows = [
    [t('tagging.form.fullName'), text(values.full_name)],
    [t('tagging.form.age'), text(values.age)],
    [t('tagging.form.condition'), named(form?.conditions ?? [], values.condition)],
    [t('tagging.form.region'), named(form?.regions ?? [], values.region)],
    [t('tagging.form.consent'), values.consent_status === 'yes' ? t('tagging.form.consentYes') : values.consent_status === 'no' ? t('tagging.form.consentNo') : ''],
    [t('tagging.form.consentNote'), text(values.consent_note)],
    [t('tagging.form.notes'), text(values.notes)],
  ].filter(([, value]) => value !== '') as Array<[string, string]>;

  if (rows.length === 0) return null;

  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-control bg-canvas px-3 py-2.5 text-caption">
      {rows.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className="text-ink-secondary">{label}</dt>
          <dd className="break-words text-ink">{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/** The last part of a path: what a person named the file in the folder */
function fileNameOf(localPath: string | null): string {
  if (!localPath) return '';

  return localPath.slice(Math.max(localPath.lastIndexOf('/'), localPath.lastIndexOf('\\')) + 1);
}
