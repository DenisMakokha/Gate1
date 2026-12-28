/**
 * What the server counts for this editor, and what it has told them (docs/upgrade/05-oversight.md,
 * sections 3.6 and 5): the person's own numbers for Today, and a leader's nudge shown at once.
 * Both are read on every tick; neither is kept here beyond the last nudge the window has shown,
 * so nothing is shown twice and nothing the person has not seen is marked read.
 */

export type Note = {
  id: number;
  type: string;
  severity: string;
  title: string;
  body: string;
  data?: unknown;
  created_at: string;
  read_at?: string | null;
};

/** The close-out as the server keeps it for this editor (05, section 6): the meeting's state, where their own sign-off stands, and what is still outstanding */
export type Closeout = {
  state: 'not_started' | 'open' | 'in_progress' | 'ready' | 'closed';
  started_at: string | null;
  signoff: 'open' | 'ready' | 'signed_off' | 'exempt' | null;
  undecided: number;
  sync_pending: number;
};

export type OwnCounts = {
  ok: true;
  event: { id: number; code: string; name: string };
  updated_at: string;
  counts: { loaded: number; renamed: number; undecided: number; on_nas: number; sync_queued: number; syncing: number; sync_failed: number; copy_failed: number; backlog_bytes: number };
  card: { label: string; minutes: number; overdue: boolean } | null;
  alerts: string[];
  presence: string;
  closeout?: Closeout | null;
};

export type OwnDeps = {
  api: {
    oversightMe(): Promise<any>;
    notifications(): Promise<any>;
    notificationRead(id: number): Promise<any>;
  };
  /** Tells the window something unprompted */
  send: (channel: string, payload: unknown) => void;
  /** The last nudge the window has shown, kept between runs */
  lastShownNoteId?: number;
  /** Remembers it */
  onShown?: (id: number) => void;
  /** The window is there to show something; when it is not, what is new waits */
  windowOpen?: () => boolean;
  log?: { warn?: (...args: unknown[]) => void };
};

/** Only the notes that are a telling for this person, as the server sends them */
export function freshNotes(answer: unknown, afterId: number): Note[] {
  const notes = Array.isArray((answer as { notifications?: unknown })?.notifications) ? ((answer as { notifications: unknown[] }).notifications as Note[]) : [];

  return notes
    .filter((note) => note && typeof note.id === 'number' && !note.read_at && note.id > afterId)
    .sort((a, b) => a.id - b.id);
}

export class OwnOversight {
  private lastShownNoteId: number;

  constructor(private readonly deps: OwnDeps) {
    this.lastShownNoteId = deps.lastShownNoteId ?? 0;
  }

  /** Reads both and tells the window; a failure of either is left to the next tick. */
  async refresh(): Promise<void> {
    try {
      const mine = (await this.deps.api.oversightMe()) as OwnCounts | undefined;

      if (mine?.ok) this.deps.send('oversight:me', mine);
    } catch (e) {
      this.deps.log?.warn?.('oversight.me failed', e);
    }

    if (this.deps.windowOpen && !this.deps.windowOpen()) return;

    let fresh: Note[] = [];

    try {
      fresh = freshNotes(await this.deps.api.notifications(), this.lastShownNoteId);
    } catch (e) {
      this.deps.log?.warn?.('oversight.notes failed', e);

      return;
    }

    for (const note of fresh) {
      this.deps.send('notify:note', note);
    }
  }

  /**
   * The window says it has shown a note: it is marked read on the server and never sent again.
   * Until then it is sent on every tick, and left unread, so a closed window loses nothing.
   */
  async shown(noteId: number): Promise<void> {
    if (typeof noteId !== 'number' || noteId <= this.lastShownNoteId) return;

    this.lastShownNoteId = noteId;
    this.deps.onShown?.(noteId);

    try {
      await this.deps.api.notificationRead(noteId);
    } catch (e) {
      // The next tick does not send it again; the server will show it as unread until it is told
      this.deps.log?.warn?.('oversight.note read failed', e);
    }
  }
}
