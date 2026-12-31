import { useCallback, useEffect, useReducer } from 'react';
import { t } from '../messages';
import { formatBytes } from './format';
import type { Answer, Blocked, Card, ClearCheck, ClearResult, Drive, IngestView, Plan, Seen, StartAnswer } from './types';

/**
 * What Today knows and can do (docs/upgrade/04-editor-agent.md, sections 4 to 6; 08, section 7:
 * one next step). The work is the main process's; this listens to what it says of cards and
 * sessions, asks what copying a card would be, and carries the person's words: copy, wait,
 * go on, stop, clear.
 */

export type Notice = { key: number; tone: 'success' | 'warning' | 'danger' | 'primary'; text: string };

export type TodayState = {
  /** Every card in the computer, as it was last seen */
  cards: Seen[];
  unreadable: { drive: Drive; card: Card | null; said: boolean } | null;
  /** A disk that is in and is not a camera's card as far as this computer can tell: said, with the way to copy it */
  notCard: Drive | null;
  /** The session under way, or the last one */
  ingest: IngestView | null;
  plans: Record<string, Plan | null | 'reading'>;
  /** What the server and this computer said of clearing a card, the last time they were asked */
  clear: Record<string, ClearCheck>;
  clearing: { cardId: number; mountPoint: string; label: string; done: number; total: number } | null;
  cleared: ClearResult | null;
  busy: 'starting' | 'naming' | 'relinking' | 'clearing' | null;
  notice: Notice | null;
  /** What this computer holds, and what it still owes the server */
  held: number;
  waiting: number;
};

type Action =
  | { type: 'seen'; seen: Seen }
  | { type: 'gone'; mountPoint: string }
  | { type: 'notCard'; drive: Drive | null }
  | { type: 'unreadable'; payload: TodayState['unreadable'] }
  | { type: 'ingest'; view: IngestView }
  | { type: 'plan'; mountPoint: string; plan: Plan | null | 'reading' }
  | { type: 'clear'; mountPoint: string; answer: ClearCheck }
  | { type: 'clearing'; step: { card: { id: number; label: string }; done: number; total: number } | null }
  | { type: 'cleared'; result: ClearResult | null }
  | { type: 'busy'; busy: TodayState['busy'] }
  | { type: 'notice'; notice: Notice | null }
  | { type: 'counts'; held?: number; waiting?: number };

const initial: TodayState = { cards: [], unreadable: null, notCard: null, ingest: null, plans: {}, clear: {}, clearing: null, cleared: null, busy: null, notice: null, held: 0, waiting: 0 };

function reduce(state: TodayState, action: Action): TodayState {
  switch (action.type) {
    case 'seen': {
      const others = state.cards.filter((here) => here.drive.mountPoint !== action.seen.drive.mountPoint);

      return { ...state, cards: [...others, action.seen], ...(state.unreadable?.drive.mountPoint === action.seen.drive.mountPoint ? { unreadable: null } : {}), ...(state.notCard?.mountPoint === action.seen.drive.mountPoint ? { notCard: null } : {}) };
    }
    case 'gone': {
      const { [action.mountPoint]: _plan, ...plans } = state.plans;
      const { [action.mountPoint]: _clear, ...clear } = state.clear;

      const gone = state.cards.find((here) => here.drive.mountPoint === action.mountPoint);

      return {
        ...state,
        cards: state.cards.filter((here) => here.drive.mountPoint !== action.mountPoint),
        plans,
        clear,
        ...(state.notCard?.mountPoint === action.mountPoint ? { notCard: null } : {}),
        ...(state.clearing?.mountPoint === action.mountPoint ? { clearing: null } : {}),
        ...(gone?.card && state.cleared?.card.id === gone.card.id ? { cleared: null } : {}),
      };
    }
    case 'notCard':
      return { ...state, notCard: action.drive };
    case 'unreadable':
      return { ...state, unreadable: action.payload };
    case 'ingest':
      return { ...state, ingest: action.view };
    case 'plan':
      return { ...state, plans: { ...state.plans, [action.mountPoint]: action.plan } };
    case 'clear':
      return { ...state, clear: { ...state.clear, [action.mountPoint]: action.answer } };
    case 'clearing': {
      // The card the step is about, by its id: where it is mounted decides what is shown beside it
      if (!action.step) {
        const { [state.clearing?.mountPoint ?? '']: _clear, ...clear } = state.clear;

        return { ...state, clearing: null, clear };
      }

      const mountPoint = state.cards.find((here) => here.card?.id === action.step!.card.id)?.drive.mountPoint ?? state.clearing?.mountPoint ?? '';

      return { ...state, clearing: { cardId: action.step.card.id, mountPoint, label: action.step.card.label, done: action.step.done, total: action.step.total } };
    }
    case 'cleared': {
      const mountPoint = state.cards.find((here) => here.card?.id === action.result?.card.id)?.drive.mountPoint;
      const { [mountPoint ?? '']: _clear, ...clear } = state.clear;

      return { ...state, cleared: action.result, clearing: null, clear };
    }
    case 'busy':
      return { ...state, busy: action.busy };
    case 'notice':
      return { ...state, notice: action.notice };
    case 'counts':
      return { ...state, ...(action.held !== undefined ? { held: action.held } : {}), ...(action.waiting !== undefined ? { waiting: action.waiting } : {}) };
    default:
      return state;
  }
}

/** What was said of a copy that did not start, in the window's words */
export function refusalText(answer: { reason: string; message: string; room?: { missingBytes: number } }): string {
  const key = `today.card.refused.${answer.reason}`;

  if (t(key) !== key) return t(key, { missing: answer.room ? formatBytes(answer.room.missingBytes) : '' });

  // The main process says it in its own words when the window has none
  return answer.message;
}

/** Why a card may not be cleared yet, as one sentence: "3 clips are not ready: not copied, copy failed." */
export function blockedText(blocked: Blocked[]): string {
  const names = Array.from(new Set(blocked.map((entry) => {
    const key = `today.card.blocked.${entry.reason}`;
    const said = t(key);

    return said === key ? entry.reason : said;
  })));

  return t('today.card.blockedText', { n: blocked.length, list: names.join(', ') });
}

const refusedName = (kind: 'naming' | 'relink', answer: Extract<Answer, { ok: false }>, label: string): string => {
  const key = `today.${kind}.${answer.reason}`;

  return t(key, { label }) === key ? t(`today.${kind}.refused`) : t(key, { label });
};

/** The cards and the session, as the bridge tells of them */
type Bridge = NonNullable<typeof window.gate1>;

export function useToday(api: Bridge | undefined): TodayState & {
  start: (mountPoint: string) => Promise<void>;
  name: (mountPoint: string, label: string) => Promise<void>;
  relink: (mountPoint: string) => Promise<void>;
  pause: () => Promise<void>;
  resume: (mountPoint: string) => Promise<void>;
  cancel: () => Promise<void>;
  checkClear: (mountPoint: string) => Promise<void>;
  clearCard: (mountPoint: string) => Promise<void>;
  /** What came of it: the card, or nothing */
  askAgain: (mountPoint: string) => Promise<Seen | null>;
  copyAnyway: (mountPoint: string) => Promise<void>;
  dismissNotCard: () => void;
  dismissNotice: () => void;
  dismissCleared: () => void;
} {
  const [state, dispatch] = useReducer(reduce, initial);
  const cards = api?.cards;
  const ingest = api?.ingest;

  const say = useCallback((tone: Notice['tone'], text: string) => dispatch({ type: 'notice', notice: { key: Date.now(), tone, text } }), []);
  const plan = useCallback(async (mountPoint: string) => {
    if (!ingest) return;
    dispatch({ type: 'plan', mountPoint, plan: 'reading' });

    try {
      dispatch({ type: 'plan', mountPoint, plan: await ingest.plan({ mountPoint }) });
    } catch {
      dispatch({ type: 'plan', mountPoint, plan: null });
    }
  }, [ingest]);

  const checkClear = useCallback(async (mountPoint: string) => {
    if (!cards) return;

    try {
      dispatch({ type: 'clear', mountPoint, answer: await cards.releaseCheck({ mountPoint }) });
    } catch {
      dispatch({ type: 'clear', mountPoint, answer: { ok: false, reason: 'unreachable', message: t('today.card.refused.unreachable') } });
    }
  }, [cards]);

  // Of a card the server knows: whether a copied one may be cleared, or what copying it would be;
  // a cleared card is asked nothing until it comes back with something on it
  const askAbout = useCallback((seen: Seen) => {
    if (seen.answer.status !== 'known') return;

    const { card_status: status } = seen.answer.card;

    if (status === 'copied' || status === 'clear_ready') void checkClear(seen.drive.mountPoint);
    else if (status !== 'cleared' && status !== 'copying') void plan(seen.drive.mountPoint);
  }, [checkClear, plan]);

  /** Asks the server again about a card, as `cards:seen` does; what came of it, if anything */
  const askAgain = useCallback(async (mountPoint: string): Promise<Seen | null> => {
    if (!cards) return null;

    try {
      const seen: Seen = await cards.seen({ mountPoint });

      if (seen) {
        dispatch({ type: 'seen', seen });
        askAbout(seen);
      }

      return seen ?? null;
    } catch {
      say('warning', t('today.naming.unreachable'));
      return null;
    }
  }, [cards, say, askAbout]);

  useEffect(() => {
    if (!cards || !ingest) return undefined;
    const unsubs: Array<() => void> = [];

    // What is in the computer now, and what is under way
    void cards.list().then((here: Seen[]) => {
      for (const seen of here) {
        dispatch({ type: 'seen', seen });
        askAbout(seen);
      }
    }).catch(() => undefined);

    void ingest.status().then((view: IngestView | null) => { if (view) dispatch({ type: 'ingest', view }); }).catch(() => undefined);
    void ingest.diagnostics().then((found: { held: number; reportsWaiting: number }) => dispatch({ type: 'counts', held: found.held, waiting: found.reportsWaiting })).catch(() => undefined);

    unsubs.push(cards.onSeen((seen: Seen) => {
      dispatch({ type: 'seen', seen });
      askAbout(seen);
    }));
    unsubs.push(cards.onGone((here: Seen) => dispatch({ type: 'gone', mountPoint: here.drive.mountPoint })));
    unsubs.push(cards.onNotCard(({ drive }: { drive: Drive }) => dispatch({ type: 'notCard', drive })));
    unsubs.push(cards.onNotCardGone(({ drive }: { drive: Drive }) => dispatch({ type: 'gone', mountPoint: drive.mountPoint })));
    for (const event of [cards.onNamed, cards.onRelinked]) {
      unsubs.push(event((here: Seen) => { dispatch({ type: 'seen', seen: here }); void plan(here.drive.mountPoint); }));
    }
    unsubs.push(cards.onUnreadable((payload: TodayState['unreadable']) => dispatch({ type: 'unreadable', payload })));
    unsubs.push(cards.onClearProgress((step: { card: { id: number; label: string }; done: number; total: number }) => dispatch({ type: 'clearing', step })));
    unsubs.push(cards.onCleared((result: ClearResult) => { dispatch({ type: 'cleared', result }); }));

    for (const event of [ingest.onProgress, ingest.onPaused, ingest.onResumed, ingest.onFinished, ingest.onCancelled]) {
      unsubs.push(event((view: IngestView) => {
        dispatch({ type: 'ingest', view });
        // A copy that ended cleanly leaves the card ready for the camera; one that was stopped
        // leaves the server's word about the card to be read again, since the copy may start over
        if (view.outcome?.kind === 'finished' && view.outcome.state === 'completed') void checkClear(view.mountPoint);
        if (view.outcome?.kind === 'cancelled') void askAgain(view.mountPoint);
      }));
    }

    return () => { for (const unsub of unsubs) unsub(); };
  }, [cards, ingest, askAbout, askAgain]);

  const start = async (mountPoint: string) => {
    if (!ingest) return;
    dispatch({ type: 'busy', busy: 'starting' });
    dispatch({ type: 'notice', notice: null });

    try {
      const answer: StartAnswer = await ingest.start({ mountPoint });

      if (!answer.ok) say('warning', refusalText(answer));
    } finally {
      dispatch({ type: 'busy', busy: null });
    }
  };

  const name = async (mountPoint: string, label: string) => {
    if (!cards) return;
    dispatch({ type: 'busy', busy: 'naming' });
    dispatch({ type: 'notice', notice: null });

    try {
      const answer: Answer = await cards.register({ mountPoint, label });

      if (!answer.ok) say('warning', refusedName('naming', answer, label));
    } finally {
      dispatch({ type: 'busy', busy: null });
    }
  };

  const relink = async (mountPoint: string) => {
    if (!cards) return;
    const here = state.cards.find((card) => card.drive.mountPoint === mountPoint);

    dispatch({ type: 'busy', busy: 'relinking' });
    dispatch({ type: 'notice', notice: null });

    try {
      const answer: Answer = await cards.relink({ mountPoint });

      if (!answer.ok) say('warning', refusedName('relink', answer, here?.answer.status === 'relink_suggested' ? here.answer.relink_candidate.label : ''));
    } finally {
      dispatch({ type: 'busy', busy: null });
    }
  };

  const pause = async () => { await ingest?.pause(); };
  const resume = async (mountPoint: string) => {
    if (!ingest) return;

    const answer: StartAnswer = await ingest.resume({ mountPoint });

    if (!answer.ok) say('warning', refusalText(answer));
  };
  const cancel = async () => { await ingest?.cancel(); };
  const clearCard = async (mountPoint: string) => {
    if (!cards) return;
    const here = state.cards.find((card) => card.drive.mountPoint === mountPoint);

    dispatch({ type: 'busy', busy: 'clearing' });
    if (here?.card) dispatch({ type: 'clearing', step: { card: { id: here.card.id, label: here.card.label }, done: 0, total: state.clear[mountPoint]?.ok ? state.clear[mountPoint].files.length : 0 } });

    try {
      // The agent asks everything again before it deletes, and says what went and what was kept
      const answer: ClearCheck | ClearResult = await cards.clear({ mountPoint });

      if (!answer.ok) {
        dispatch({ type: 'clearing', step: null });
        say('warning', answer.blocked?.length ? blockedText(answer.blocked) : refusalText(answer));
      }
    } catch {
      dispatch({ type: 'clearing', step: null });
      say('warning', t('today.card.refused.unreachable'));
    } finally {
      dispatch({ type: 'busy', busy: null });
    }
  };
  const dismissNotice = () => dispatch({ type: 'notice', notice: null });
  const dismissCleared = useCallback(() => dispatch({ type: 'cleared', result: null }), []);

  return { ...state, start, name, relink, pause, resume, cancel, checkClear, clearCard, askAgain, dismissNotice, dismissCleared,
    // The person says this disk is a card: asked about as one, whatever its folders are called
    // The disk's own panel steps aside when it is a card after all (a card seen replaces it); when
    // nothing came of the asking, the disk is still in and cannot be read, or is gone: said
    copyAnyway: async (mountPoint: string) => {
      const seen = await askAgain(mountPoint);

      if (!seen && cards) say('warning', t('today.card.notCardCannotBeRead'));
    },
    dismissNotCard: () => dispatch({ type: 'notCard', drive: null }) };
}
