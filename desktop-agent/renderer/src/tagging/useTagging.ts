import { useCallback, useEffect, useReducer, useRef } from 'react';
import { t } from '../messages';
import type { ClipAnswer, ClipView, FieldErrors, ListAnswer, Playback, SaveAnswer, TagForm, TagValues } from './types';

/**
 * What the tagging screen knows and can do (docs/upgrade/04-editor-agent.md, section 7). The
 * work is the main process's; this keeps the queue of clips waiting for a name, the one on
 * screen and what is typed for it, and carries the person's words: save and go on, go back,
 * set aside, take back, leave one undecided.
 */

export type Notice = { key: number; tone: 'success' | 'warning' | 'danger' | 'primary'; text: string; retry?: 'save' | 'list' };

export type TaggingState = {
  phase: 'listing' | 'opening' | 'ready' | 'failed';
  /** Who knows the list: the server, or this computer because the server is away */
  from: 'server' | 'this-computer' | null;
  /** The clips as they were listed, in order; a clip stays in its place when it is saved, so that Back returns to it */
  order: string[];
  clips: Record<string, ClipView>;
  /** Where the screen is in the order */
  at: number;
  form: TagForm | null;
  /** What is typed for the clip on screen */
  values: TagValues;
  /** Whether anything was typed for this clip since it came on screen (or was in its draft) */
  dirty: boolean;
  errors: FieldErrors | null;
  playback: Playback | null;
  src: string | null;
  busy: 'saving' | 'discarding' | 'taking-back' | 'opening' | 'opening-external' | null;
  notice: Notice | null;
  dialog: 'discard' | 'leave' | 'conflict' | null;
  dialogError: string | null;
  conflict: { currentRevision: number; currentValues: TagValues | null } | null;
  /** The server closed the meeting while this clip was being saved: its words, and the form is read-only */
  closed: string | null;
  openedExternal: boolean;
  /** How many clips were named in this sitting, for the ending */
  named: number;
};

type Action =
  | { type: 'listing' }
  | { type: 'listed'; answer: ListAnswer }
  | { type: 'show'; at: number; keepNotice?: boolean }
  | { type: 'opening'; mediaId: string }
  | { type: 'opened'; answer: Extract<ClipAnswer, { ok: true }> }
  | { type: 'notOpened'; message: string }
  | { type: 'values'; values: TagValues }
  | { type: 'draftDropped' }
  | { type: 'busy'; busy: TaggingState['busy'] }
  | { type: 'notice'; notice: Notice | null }
  | { type: 'dialog'; dialog: TaggingState['dialog']; error?: string | null }
  | { type: 'saved'; clip: ClipView }
  | { type: 'clips'; clips: ClipView[]; from?: 'server' | 'this-computer' }
  | { type: 'errors'; errors: FieldErrors | null }
  | { type: 'closed'; message: string }
  | { type: 'conflict'; currentRevision: number; currentValues: TagValues | null }
  | { type: 'openedExternal'; opened: boolean };

const initial: TaggingState = {
  phase: 'listing', from: null, order: [], clips: {}, at: 0, form: null, values: {}, dirty: false, errors: null, playback: null, src: null,
  busy: null, notice: null, dialog: null, dialogError: null, conflict: null, closed: null, openedExternal: false, named: 0,
};

const undecidedLeft = (clips: Record<string, ClipView>, order: string[]): number => order.filter((id) => clips[id]?.status === 'undecided').length;

/** Where the next clip waiting for a name is after a place in the order; -1 when none follows */
export function nextUndecided(order: string[], clips: Record<string, ClipView>, from: number): number {
  for (let at = from + 1; at < order.length; at += 1) if (clips[order[at]]?.status === 'undecided') return at;

  return -1;
}

/** Where the first clip waiting for a name is, from the start of the order; -1 when there is none */
export function firstUndecided(order: string[], clips: Record<string, ClipView>): number {
  return nextUndecided(order, clips, -1);
}

function reduce(state: TaggingState, action: Action): TaggingState {
  switch (action.type) {
    case 'listing':
      return { ...initial, phase: 'listing', named: state.named };
    case 'listed': {
      if (!action.answer.ok) return { ...state, phase: 'failed' };

      const clips = Object.fromEntries(action.answer.clips.map((clip) => [clip.mediaId, clip]));
      const order = action.answer.clips.map((clip) => clip.mediaId);

      return { ...state, phase: 'ready', from: action.answer.from, clips, order, at: -1 };
    }
    case 'show':
      // What was said of a save is kept while the clip it was said of gives way to the next one
      return { ...state, at: action.at, values: {}, dirty: false, errors: null, notice: action.keepNotice ? state.notice : null, dialog: null, dialogError: null, conflict: null, closed: null, openedExternal: false };
    case 'opening':
      return { ...state, phase: 'opening', busy: 'opening', errors: null, conflict: null, closed: null, openedExternal: false };
    case 'opened':
      return {
        ...state,
        phase: 'ready',
        busy: null,
        clips: { ...state.clips, [action.answer.clip.mediaId]: action.answer.clip },
        form: action.answer.form,
        // What the form shows: the draft, else the latest save, else nothing
        values: action.answer.draft ?? action.answer.clip.values ?? {},
        dirty: action.answer.draft !== null,
        playback: action.answer.playback,
        src: action.answer.src,
      };
    case 'notOpened':
      return { ...state, phase: 'ready', busy: null, notice: { key: Date.now(), tone: 'warning', text: action.message } };
    case 'values':
      return { ...state, values: action.values, dirty: true, closed: null };
    case 'draftDropped':
      return { ...state, dirty: false };
    case 'busy':
      return { ...state, busy: action.busy };
    case 'notice':
      return { ...state, notice: action.notice };
    case 'dialog':
      return { ...state, dialog: action.dialog, dialogError: action.error ?? null };
    case 'saved':
      return { ...state, clips: { ...state.clips, [action.clip.mediaId]: action.clip }, errors: null, named: state.named + 1 };
    case 'clips':
      return { ...state, from: action.from ?? state.from, clips: { ...state.clips, ...Object.fromEntries(action.clips.map((clip) => [clip.mediaId, clip])) } };
    case 'errors':
      return { ...state, errors: action.errors };
    case 'closed':
      return { ...state, closed: action.message, errors: null };
    case 'conflict':
      return { ...state, conflict: { currentRevision: action.currentRevision, currentValues: action.currentValues }, dialog: 'conflict' };
    case 'openedExternal':
      return { ...state, openedExternal: action.opened };
    default:
      return state;
  }
}

/** How often the list is read again while the tagging screen is shown */
const REFRESH_MS = 30000;

/** The clip on screen */
export const currentOf = (state: TaggingState): ClipView | null => state.clips[state.order[state.at]] ?? null;

type Bridge = Pick<NonNullable<Window['gate1']>, 'tagging'>;

/** `shown`: the tagging screen is on; only then is the list read again now and then */
export function useTagging(api: Bridge | undefined, shown = true) {
  const [state, dispatch] = useReducer(reduce, initial);
  const tagging = api?.tagging;
  /** What is typed for the clip on screen, before the draft is written: flushed when the clip changes or the person leaves */
  const typed = useRef<{ mediaId: string | null; values: TagValues | null; timer: number | null }>({ mediaId: null, values: null, timer: null });
  const latest = useRef(state);
  latest.current = state;

  const say = (tone: Notice['tone'], text: string, retry?: Notice['retry']) => dispatch({ type: 'notice', notice: { key: Date.now(), tone, text, retry } });
  const tell = (tone: Notice['tone'], key: string, params: Record<string, string | number> = {}, retry?: Notice['retry']) => say(tone, t(key, params), retry);

  /** Writes what was typed, as the clip's draft */
  const flush = useCallback(async () => {
    const { mediaId, values, timer } = typed.current;

    if (timer !== null) window.clearTimeout(timer);
    typed.current = { mediaId, values: null, timer: null };

    if (!tagging || !mediaId || values === null) return;

    try {
      await tagging.draft({ mediaId, values });
    } catch {
      // The next keystroke tries again; the window keeps what was typed either way
    }
  }, [tagging]);

  // Nothing typed is lost when the screen goes
  useEffect(() => () => { void flush(); }, [flush]);

  // `order` is given when the list was only just received: the state behind the ref is a render behind
  const openClip = useCallback(async (at: number, keepNotice = false, order = latest.current.order) => {
    if (!tagging) return;

    const mediaId = order[at];

    if (!mediaId) return;

    await flush();
    dispatch({ type: 'show', at, keepNotice });
    dispatch({ type: 'opening', mediaId });
    typed.current = { mediaId, values: null, timer: null };

    try {
      const answer = await tagging.get({ mediaId });

      if (answer.ok) dispatch({ type: 'opened', answer });
      else dispatch({ type: 'notOpened', message: answer.message || t('tagging.couldNotOpen') });
    } catch {
      dispatch({ type: 'notOpened', message: t('tagging.couldNotOpen') });
    }
  }, [tagging, flush]);

  /** Lists the clips waiting for a name and opens the first of them. */
  const open = useCallback(async () => {
    if (!tagging) return;

    dispatch({ type: 'listing' });

    try {
      const answer = await tagging.list();

      dispatch({ type: 'listed', answer });

      if (answer.ok) await openClip(nextUndecided(answer.clips.map((clip) => clip.mediaId), Object.fromEntries(answer.clips.map((clip) => [clip.mediaId, clip])), -1), false, answer.clips.map((clip) => clip.mediaId));
    } catch {
      dispatch({ type: 'listed', answer: { ok: false, reason: 'unreachable', message: '' } });
    }
  }, [tagging, openClip]);

  /** What the person types: kept in the window at once, written as a draft shortly after the last keystroke. */
  const keep = useCallback((values: TagValues) => {
    const mediaId = latest.current.order[latest.current.at];

    dispatch({ type: 'values', values });

    if (typed.current.timer !== null) window.clearTimeout(typed.current.timer);
    typed.current = { mediaId, values, timer: null };
  }, []);

  // The draft follows the typing a moment after it stops
  useEffect(() => {
    if (!state.dirty || typed.current.values === null) return undefined;

    const timer = window.setTimeout(() => { void flush(); }, 400);

    typed.current.timer = timer;

    return () => undefined;
  }, [state.values, state.dirty, flush]);

  /** Reads the list again, and keeps the clip on screen as it is. */
  const refresh = useCallback(async () => {
    if (!tagging) return;

    try {
      const answer = await tagging.list();

      // Who knows the list is said again: the server may have come back, or gone away
      if (answer.ok) dispatch({ type: 'clips', clips: answer.clips, from: answer.from });
    } catch {
      // The list as it was stands
    }
  }, [tagging]);

  const goTo = useCallback(async (at: number, keepNotice = false) => {
    const here = latest.current;

    // Past the last clip waiting: the screen says the sitting is over
    if (at === -1) {
      await flush();
      dispatch({ type: 'show', at: -1, keepNotice });

      return;
    }

    if (at >= here.order.length) return;

    await openClip(at, keepNotice);
  }, [openClip, flush]);

  /** The next clip waiting for a name; asks first when the one on screen has typing that was not saved. */
  const next = useCallback(async (afterAsking = false) => {
    const here = latest.current;

    if (here.busy) return;
    if (!afterAsking && here.dirty && currentOf(here)?.status === 'undecided') {
      dispatch({ type: 'dialog', dialog: 'leave' });

      return;
    }

    await flush();
    await goTo(nextUndecided(here.order, here.clips, here.at));
  }, [flush, goTo]);

  /** The clip before this one in the order, saved or not: its latest values, and a save makes a new version. */
  const previous = useCallback(async () => {
    if (latest.current.busy) return;

    await flush();
    await goTo(latest.current.at === -1 ? latest.current.order.length - 1 : latest.current.at - 1);
  }, [flush, goTo]);

  const save = useCallback(async (against?: { revision: number; reason: string }) => {
    const here = latest.current;
    const clip = currentOf(here);

    if (!tagging || !clip || here.busy) return;

    dispatch({ type: 'dialog', dialog: null });
    dispatch({ type: 'busy', busy: 'saving' });
    dispatch({ type: 'notice', notice: null });

    try {
      const answer: SaveAnswer = await tagging.save({ mediaId: clip.mediaId, values: here.values, revision: against?.revision ?? clip.revision, ...(against ? { reason: against.reason } : {}) });

      if (answer.ok) {
        await flush();
        await tagging.dropDraft({ mediaId: clip.mediaId }).catch(() => undefined);
        typed.current = { mediaId: null, values: null, timer: null };
        dispatch({ type: 'saved', clip: answer.clip });
        dispatch({ type: 'busy', busy: null });

        if (answer.renamed === 'no') tell('warning', 'tagging.savedNameKept', { problem: answer.renameProblem ?? '' });
        else tell('success', 'tagging.saved', { name: answer.clip.displayFilename ?? '' });

        const after = latest.current;

        await goTo(nextUndecided(after.order, after.clips, after.at), true);
      } else if (answer.reason === 'invalid') {
        dispatch({ type: 'errors', errors: answer.errors });
        dispatch({ type: 'busy', busy: null });
        tell('danger', 'tagging.checkFields');
      } else if (answer.reason === 'conflict') {
        // The person chooses: the values on the server, or their own with a note
        dispatch({ type: 'busy', busy: null });
        dispatch({ type: 'conflict', currentRevision: answer.currentRevision, currentValues: answer.currentValues });
      } else if (answer.reason === 'closed') {
        dispatch({ type: 'closed', message: answer.message || t('tagging.closed') });
        dispatch({ type: 'busy', busy: null });
      } else {
        dispatch({ type: 'busy', busy: null });
        const key = `tagging.refused.${answer.reason}`;

        tell('warning', key === t(key) ? 'tagging.refused.unknown' : key, {}, 'save');
      }
    } catch {
      dispatch({ type: 'busy', busy: null });
      tell('warning', 'tagging.refused.unreachable', {}, 'save');
    }
  }, [tagging, flush, goTo, tell]);

  const discard = useCallback(async (reason: string, note: string) => {
    const here = latest.current;
    const clip = currentOf(here);

    if (!tagging || !clip || here.busy) return;

    dispatch({ type: 'dialog', dialog: 'discard', error: null });
    dispatch({ type: 'busy', busy: 'discarding' });

    try {
      const answer = await tagging.discard({ mediaId: clip.mediaId, reason, note: note || null });

      dispatch({ type: 'busy', busy: null });

      if (answer.ok) {
        typed.current = { mediaId: null, values: null, timer: null };
        dispatch({ type: 'dialog', dialog: null });
        dispatch({ type: 'saved', clip: answer.clip });
        tell('success', 'tagging.setAsideDone', { reason: latest.current.form?.discard_reasons.find((option) => option.value === reason)?.label ?? reason });
        await goTo(nextUndecided(latest.current.order, latest.current.clips, latest.current.at), true);
      } else if (answer.reason === 'invalid') {
        const first = Object.values(answer.errors)[0]?.[0] ?? t('tagging.checkFields');

        dispatch({ type: 'dialog', dialog: 'discard', error: first });
      } else if (answer.reason === 'closed') {
        dispatch({ type: 'dialog', dialog: null });
        dispatch({ type: 'closed', message: answer.message || t('tagging.closed') });
      } else {
        dispatch({ type: 'dialog', dialog: 'discard', error: answer.reason === 'stored' ? t('tagging.stored') : answer.message });
      }
    } catch {
      dispatch({ type: 'busy', busy: null });
      dispatch({ type: 'dialog', dialog: 'discard', error: t('tagging.refused.unreachable') });
    }
  }, [tagging, goTo, tell]);

  const takeBack = useCallback(async () => {
    const here = latest.current;
    const clip = currentOf(here);

    if (!tagging || !clip || here.busy) return;

    dispatch({ type: 'busy', busy: 'taking-back' });

    try {
      const answer = await tagging.undiscard({ mediaId: clip.mediaId });

      dispatch({ type: 'busy', busy: null });

      if (answer.ok) {
        dispatch({ type: 'clips', clips: [answer.clip] });
        tell('success', 'tagging.takeBackDone');
      } else if (answer.reason === 'closed') {
        dispatch({ type: 'closed', message: answer.message || t('tagging.closed') });
      } else {
        tell('warning', answer.reason === 'unreachable' ? 'tagging.refused.unreachable' : 'tagging.refused.unknown');
      }
    } catch {
      dispatch({ type: 'busy', busy: null });
      tell('warning', 'tagging.refused.unreachable');
    }
  }, [tagging, tell]);

  const openExternal = useCallback(async () => {
    const clip = currentOf(latest.current);

    if (!tagging || !clip || latest.current.busy) return;

    dispatch({ type: 'busy', busy: 'opening-external' });

    try {
      const answer = await tagging.openExternal({ mediaId: clip.mediaId });

      dispatch({ type: 'busy', busy: null });

      if (answer.ok) dispatch({ type: 'openedExternal', opened: true });
      else say('warning', answer.reason === 'missing' ? t('tagging.player.missing') : t('tagging.player.couldNotOpen', { message: answer.message }));
    } catch {
      dispatch({ type: 'busy', busy: null });
      say('warning', t('tagging.player.couldNotOpen', { message: '' }));
    }
  }, [tagging, say]);

  /** The clip as the server has it now: the person's typing is dropped for it. */
  const reload = useCallback(async () => {
    const clip = currentOf(latest.current);

    if (!tagging || !clip) return;

    typed.current = { mediaId: null, values: null, timer: null };
    await tagging.dropDraft({ mediaId: clip.mediaId }).catch(() => undefined);
    dispatch({ type: 'dialog', dialog: null });
    dispatch({ type: 'draftDropped' });
    await openClip(latest.current.at);
  }, [tagging, openClip]);

  const dropTyping = useCallback(async () => {
    const clip = currentOf(latest.current);

    if (!tagging || !clip) return;

    typed.current = { mediaId: null, values: null, timer: null };
    await tagging.dropDraft({ mediaId: clip.mediaId }).catch(() => undefined);
    await openClip(latest.current.at);
  }, [tagging, openClip]);

  const closeDialog = () => dispatch({ type: 'dialog', dialog: null });
  const dismissNotice = () => dispatch({ type: 'notice', notice: null });

  // The list is read again when the window comes back to the screen, and now and then while it is
  // shown, so that what another computer did, and whether the server is back, are known
  useEffect(() => {
    if (!tagging || !shown) return undefined;

    const onShow = () => { void refresh(); };
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);

    window.addEventListener('focus', onShow);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onShow);
    };
  }, [tagging, shown, refresh]);

  const retry = () => {
    const which = latest.current.notice?.retry;

    dispatch({ type: 'notice', notice: null });

    if (which === 'list') void open();
    else if (which === 'save') void save();
  };

  return {
    ...state,
    current: currentOf(state),
    left: undecidedLeft(state.clips, state.order),
    open,
    refresh,
    goTo,
    goToFirstWaiting: () => { void goTo(firstUndecided(state.order, state.clips)); },
    next,
    previous,
    keep,
    save,
    discard,
    takeBack,
    openExternal,
    reload,
    dropTyping,
    retry,
    flush,
    askDiscard: () => dispatch({ type: 'dialog', dialog: 'discard' }),
    askLeave: () => dispatch({ type: 'dialog', dialog: 'leave' }),
    closeDialog,
    dismissNotice,
  };
}

export type Tagging = ReturnType<typeof useTagging>;
