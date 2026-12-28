import { EventEmitter } from 'events';
import { refusal } from '../refusal';
import { onComputer, type ClipRegistry } from '../ingest/registry';
import { chunkLength, readChunk } from './chunker';
import { TokenBucket } from './throttle';
import { Uploads, freshRecord, type SyncState, type UploadRecord } from './resume';

// The queue of clips going to the server (04, section 8; 03, section 6). Only renamed clips go,
// the oldest renamed first (flagged clips would go first: there are none before Phase 5). The
// queue is rebuilt from the registry and the server's list; where each upload stands is kept in
// its own file, so that after a restart an upload continues from the offset the server has. The
// server's answers are handled as 03, section 6, says: a smaller offset is taken, a busy server is
// asked again after its word, a file that does not hash is failed with Retry, a lost connection
// waits for the server, and nothing is sent twice.
//
// A clip is never asked for over and over: a pass that moved nothing ends with the clip waiting,
// and a waiting clip is asked for when the queue is next woken (the tick, the server back, a copy
// ended, the person's word), never twice in one wake.

/** The upload calls (03, section 6). Each throws the server's refusal as it came. */
export type UploadApi = {
  init(mediaId: string, payload: { size_bytes: number; sha256: string }): Promise<any>;
  chunk(mediaId: string, payload: { token: string; offset: number; body: Buffer }): Promise<any>;
  complete(mediaId: string, payload: { token: string }): Promise<any>;
  cancel(mediaId: string, payload: { token: string }): Promise<any>;
};

/** The server's settings as the device is told them (02, section 3): `policies.upload`. */
export type UploadPolicy = { chunk_bytes: number; per_editor_mb_s: number; parallel_per_editor: number };

/** What a copy under way means for uploads: one at a time and a smaller share of the link; nothing on a hard disk (04, section 8). */
export type CopyFacts = { underWay: boolean; hardDisk: boolean };

/** A clip as the server's list says of it: what tells whether it still goes up from here. */
export type ServerWord = { mediaId: string; status: string; storageState: string };

export type SyncView = {
  mediaId: string;
  /** The name the clip was given, or the camera's own for one kept without a name */
  name: string;
  clipTag: string;
  /** The clip goes up without a name, as an administrator decided (05, section 6) */
  kept: boolean;
  state: SyncState;
  offset: number;
  totalBytes: number;
  /** 0 to 100, whole */
  percent: number;
  /** The server's word on a failure or a skip */
  error: string | null;
  /** The place in the server's queue while it waits for a slot */
  position: number | null;
};

export type SyncCounting = Record<'queued' | 'uploading' | 'stored' | 'failed' | 'waiting' | 'skipped', number>;

/** What the window shows of the queue, and what shapes it just now: the person's word, whether the server can be reached, and whether a copy is under way */
export type SyncQueueView = { paused: boolean; counting: SyncCounting; clips: SyncView[]; online: boolean; copy: CopyFacts };

/** A copy that goes up from this computer */
type Entry = { mediaId: string; localPath: string; sha256: string; size: number; name: string; clipTag: string; kept: boolean; renamedAt: string };

/** What the server said of the upload when asked: go on from here, ask again after a wait, or stop (the clip's state says why) */
type Standing = { kind: 'go'; token: string; offset: number; chunkBytes: number } | { kind: 'again' } | { kind: 'stop' };

type Trouble =
  | { kind: 'resume'; offset: number }
  | { kind: 'later'; ms: number; position: number | null }
  | { kind: 'again' }
  | { kind: 'off' }
  | { kind: 'skip'; error: string }
  | { kind: 'failed'; error: string };

const MB = 1048576;
/** While a copy is under way: one upload at a time, and this much of the link (04, section 8) */
const COPYING_BYTES_PER_SECOND = 20 * MB;
/** Until the device is told otherwise (03, section 6: 16 MB chunks, 60 MB/s, two at a time) */
const DEFAULT_POLICY: UploadPolicy = { chunk_bytes: 16 * MB, per_editor_mb_s: 60, parallel_per_editor: 2 };
/** How many times one pass asks the server again after an answer that says wait, before the clip waits for the queue's next turn */
const PATIENCE = 3;
/** How many times one pass takes the server's smaller offset before the clip waits for the queue's next turn */
const REWINDS = 5;

/** The server's settings as the device is told them, in the queue's own numbers; null until the server said. */
export function policyOf(told: Record<string, unknown> | null | undefined): UploadPolicy | null {
  if (!told) return null;

  const number = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback);

  return {
    chunk_bytes: number(told.chunk_bytes, DEFAULT_POLICY.chunk_bytes),
    per_editor_mb_s: number(told.per_editor_mb_s, DEFAULT_POLICY.per_editor_mb_s),
    parallel_per_editor: Math.max(1, number(told.parallel_per_editor, DEFAULT_POLICY.parallel_per_editor)),
  };
}

export class UploadQueue extends EventEmitter {
  /** What goes up, by media id; ordered when picked */
  private entries = new Map<string, Entry>();
  /** Where each upload stands, as kept in the file, in step with it */
  private records: Record<string, UploadRecord> = {};
  private active = new Set<string>();
  /** The passes under way; each ending asks for the queue's next turn */
  private underWay = new Set<Promise<void>>();
  private running: Promise<void> | null = null;
  /** Counted up by every wake */
  private wake = 0;
  /** The wake in which each clip last came to wait: it is not asked for again in the same one */
  private heldAt = new Map<string, number>();
  private pausedByPerson = false;
  private stopped = false;
  /** Ends every wait for the server's word when the app stops */
  private letSleepersGo: () => void = () => {};
  private stopping = new Promise<void>((resolve) => { this.letSleepersGo = resolve; });
  private bucket = new TokenBucket(DEFAULT_POLICY.per_editor_mb_s * MB);
  private loaded: Promise<void> | null = null;
  private now: () => string;
  private sleep: (ms: number) => Promise<void>;

  constructor(private deps: {
    api: UploadApi;
    registry: ClipRegistry;
    uploads: Uploads;
    policy: () => UploadPolicy | null;
    copy: () => CopyFacts;
    online: () => boolean;
    now?: () => string;
    sleep?: (ms: number) => Promise<void>;
  }) {
    super();
    this.now = deps.now ?? (() => new Date().toISOString());
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Reads what was kept of the uploads; a second ask waits for the same read. */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      await this.deps.uploads.load();
      this.records = await this.deps.uploads.all();
    })();

    return this.loaded;
  }

  /**
   * Makes the queue anew from what this computer holds and what the server says of it. With the
   * server's list its word stands: a clip it has is stored, one it no longer queues goes for
   * nothing, one it queues goes from here whatever this computer thought. Without it (the server
   * is away) the registry's word is taken, and the server says at the first ask whether the file
   * is there already.
   *
   * What goes is a named clip, or one an administrator kept without a name (05, section 6): the
   * server's list says which, as the registry does when the list cannot be had.
   *
   * `ofMeeting` is the meeting whose clips the list is of (null: every meeting's). A clip of
   * another meeting is not in that list, and still goes up: the server takes a renamed clip
   * whatever meeting it was copied in.
   */
  async rebuild(server: ServerWord[] | null, ofMeeting?: string | null): Promise<void> {
    await this.load();

    const held = (await this.deps.registry.all()).filter((here) => onComputer(here) && here.localPath);
    const said = new Map((server ?? []).map((clip) => [clip.mediaId, clip]));
    const fresh = new Map<string, Entry>();

    for (const here of held) {
      const record = this.records[here.mediaId];
      const word = said.get(here.mediaId);
      const named = here.tag?.status === 'tagged';
      // A named copy whose telling of where it is now did not arrive waits for the rename work (core/tagging, `settle`), whatever the list says
      const unreported = here.tag?.status === 'tagged' && here.tag.reported === false;
      // This computer's own word of the copy, for when the server's is not given: named and told, or kept without a name as the server last said
      const own = named && !unreported ? 'tagged' : here.tag?.status === 'untagged' ? 'untagged' : null;
      // The server's word stands where it is given
      const status = word ? word.status : own;

      if (unreported) continue;

      if (word?.storageState === 'stored') {
        if (record?.state !== 'stored') await this.keep(here.mediaId, { state: 'stored', offset: here.size, error: null, position: null, token: null });

        continue;
      }

      // Nothing named or kept, set aside since, or no longer queued by the server: nothing goes
      if ((status !== 'tagged' && status !== 'untagged') || word?.storageState === 'not_queued' || word?.storageState === 'skipped') continue;

      if (word) {
        // Queued by the server again (a failure of its own undone, a skip undone): it goes from here whatever this computer thought
        const undone = word.storageState === 'queued' ? ['failed', 'stored', 'skipped'] : word.storageState === 'uploading' ? ['stored', 'skipped'] : [];

        if (record && undone.includes(record.state)) await this.keep(here.mediaId, { state: 'queued', error: null, position: null });
      } else if (server !== null && (ofMeeting == null || here.eventCode === ofMeeting)) {
        // The server's list does not know this copy: it is not this computer's to send
        continue;
      }

      fresh.set(here.mediaId, {
        mediaId: here.mediaId, localPath: here.localPath, sha256: here.sha256, size: here.size, name: here.tag?.displayFilename ?? here.name, clipTag: here.name, kept: status === 'untagged', renamedAt: here.tag?.atIso ?? here.copiedAtIso,
      });
    }

    this.entries = fresh;
    this.emitChange();
    this.kick();
  }

  /** Where a clip's upload stands, as this computer knows it; null for a clip it never asked for. */
  stateOf(mediaId: string): SyncState | null {
    return this.records[mediaId]?.state ?? null;
  }

  /** What the queue holds, the oldest renamed first. */
  view(): SyncQueueView {
    const counting: SyncCounting = { queued: 0, uploading: 0, stored: 0, failed: 0, waiting: 0, skipped: 0 };
    const clips = [...this.entries.values()]
      .sort((a, b) => a.renamedAt.localeCompare(b.renamedAt))
      .map((entry) => {
        const record = this.records[entry.mediaId] ?? freshRecord('');
        const percent = entry.size > 0 ? Math.min(100, Math.floor((record.offset / entry.size) * 100)) : 100;

        counting[record.state] += 1;

        return { mediaId: entry.mediaId, name: entry.name, clipTag: entry.clipTag, kept: entry.kept, state: record.state, offset: record.offset, totalBytes: entry.size, percent, error: record.error, position: record.position };
      });

    return { paused: this.pausedByPerson, counting, clips, online: this.deps.online(), copy: this.deps.copy() };
  }

  /**
   * Wakes the queue: starts its turn if it is not under way, and lets what waits be asked for.
   * Called after a clip was added, the server came back, a copy started or ended, the tick, and
   * the person's word.
   */
  kick(): void {
    this.wake += 1;
    this.nudge();
  }

  /** The person's word: nothing more starts, and what is under way stops after the piece it is sending. */
  pause(): void {
    this.pausedByPerson = true;
    this.emitChange();
  }

  resume(): void {
    this.pausedByPerson = false;
    this.emitChange();
    this.kick();
  }

  /** A clip that failed goes again from zero (03, section 6: a file that did not hash). */
  async retry(mediaId: string): Promise<boolean> {
    await this.load();

    if (!this.entries.has(mediaId)) return false;

    await this.keep(mediaId, { state: 'queued', offset: 0, uploadId: null, token: null, error: null, position: null });
    this.kick();

    return true;
  }

  /** Before the app goes: nothing more starts, a wait for the server's word is cut, and what is under way stops after its piece. */
  stop(): void {
    this.stopped = true;
    this.bucket.setHeld(false);
    this.letSleepersGo();
  }

  /** Waits for every pass under way to end, and for nothing more to start (for the tests, and for leaving). */
  async idle(): Promise<void> {
    for (;;) {
      while (this.running) await this.running;

      const underWay = [...this.underWay];

      if (underWay.length === 0) return;

      await Promise.all(underWay);
    }
  }

  /** What a copy under way means just now: how many go at once, how much of the link, and whether anything goes. */
  private limits(): { parallel: number; bytesPerSecond: number; held: boolean } {
    const policy = this.deps.policy() ?? DEFAULT_POLICY;
    const copy = this.deps.copy();

    if (copy.hardDisk && copy.underWay) return { parallel: 1, bytesPerSecond: COPYING_BYTES_PER_SECOND, held: true };

    return copy.underWay
      ? { parallel: 1, bytesPerSecond: COPYING_BYTES_PER_SECOND, held: false }
      : { parallel: Math.max(1, Math.min(16, policy.parallel_per_editor || 2)), bytesPerSecond: Math.max(0, policy.per_editor_mb_s ?? 60) * MB, held: false };
  }

  /** Asks for the queue's turn when it is not under way; a turn that ended has cleared the way itself. */
  private nudge(): void {
    if (this.running || this.stopped) return;

    this.running = this.turn();
  }

  private async turn(): Promise<void> {
    try {
      await this.load();

      for (;;) {
        if (this.pausedByPerson || this.stopped || !this.deps.online()) return;

        const { parallel, bytesPerSecond, held } = this.limits();

        this.bucket.setRate(bytesPerSecond);
        this.bucket.setHeld(held);

        if (held || this.active.size >= parallel) return;

        const next = this.next();

        if (!next) return;

        this.active.add(next.mediaId);
        // Each pass runs on its own; its ending asks for the queue's next turn
        const going = this.upload(next).catch(() => undefined).finally(() => {
          this.active.delete(next.mediaId);
          this.underWay.delete(going);
          this.nudge();
        });

        this.underWay.add(going);
      }
    } finally {
      this.running = null;
    }
  }

  /** The next clip to go, not under way: queued, or waiting for a wake since it came to wait; the oldest renamed first. */
  private next(): Entry | null {
    return [...this.entries.values()]
      .filter((entry) => {
        if (this.active.has(entry.mediaId)) return false;

        const state = this.records[entry.mediaId]?.state ?? 'queued';

        return state === 'queued' || (state === 'waiting' && this.heldAt.get(entry.mediaId) !== this.wake);
      })
      .sort((a, b) => a.renamedAt.localeCompare(b.renamedAt))[0] ?? null;
  }

  private async upload(entry: Entry): Promise<void> {
    try {
      await this.keep(entry.mediaId, { state: 'uploading', error: null, position: null });

      // The server may have the clip wait for a slot: asked again after its word, so many times, then it waits for the queue's next turn
      let standing = await this.stand(entry);

      for (let patience = PATIENCE - 1; standing.kind === 'again' && patience > 0; patience -= 1) {
        if (await this.park(entry)) return;

        standing = await this.stand(entry);
      }

      if (standing.kind !== 'go') return;

      let { token, offset, chunkBytes } = standing;
      const from = offset;
      let again = PATIENCE;
      let rewinds = REWINDS;

      while (offset < entry.size) {
        if (await this.park(entry, offset)) return;

        const length = chunkLength(entry.size, offset, chunkBytes);

        await this.bucket.take(length);

        // The wait for the link may have been long (a copy under way, or a pause): looked again before anything is sent
        if (await this.park(entry, offset)) return;

        let body: Buffer;

        try {
          body = await readChunk(entry.localPath, offset, length);
        } catch {
          // The copy is not on this computer any more
          await this.keep(entry.mediaId, { state: 'failed', error: 'copy_missing', offset });

          return;
        }

        if (body.length !== length) {
          // The file on this computer is not as long as the copy that was verified
          await this.keep(entry.mediaId, { state: 'failed', error: 'file_changed', offset });

          return;
        }

        const sent = offset;
        let answer: { offset?: unknown };

        try {
          answer = await this.deps.api.chunk(entry.mediaId, { token, offset, body });
        } catch (caught) {
          const trouble = this.trouble(caught);

          if (trouble.kind === 'resume') {
            // The server has fewer bytes than were thought (a piece's end lost with a power cut): from there again, so many times
            if ((rewinds -= 1) >= 0 && trouble.offset < sent + body.length) {
              offset = trouble.offset;
              await this.keep(entry.mediaId, { offset });

              continue;
            }
          } else if (trouble.kind === 'later') {
            // The server has no room for a piece just now: it says when to ask again; asked again so many times in one pass
            await this.keep(entry.mediaId, { state: 'waiting', offset, position: trouble.position });

            if ((again -= 1) > 0) {
              await this.rest(trouble.ms);

              if (!(await this.park(entry, offset))) {
                await this.keep(entry.mediaId, { state: 'uploading', offset, position: null });

                continue;
              }
            }

            return;
          } else if (trouble.kind === 'again') {
            // The token is not good any more: the clip is asked for again (a new token, and the offset the server has), at once when this pass moved, otherwise when the queue is next woken
            await this.keep(entry.mediaId, { state: offset > from ? 'queued' : 'waiting', offset, token: null });

            return;
          } else if (trouble.kind === 'off') {
            // The server was not reached, or the sign-in ran out (it is made new on the tick): the clip waits, and goes on from the offset it had
            await this.keep(entry.mediaId, { state: 'waiting', offset });

            return;
          } else if (trouble.kind === 'skip') {
            // The server has no such clip any more: nothing goes
            await this.keep(entry.mediaId, { state: 'skipped', error: trouble.error });

            return;
          } else {
            await this.keep(entry.mediaId, { state: 'failed', error: trouble.error, offset: sent });

            return;
          }

          // Taken back too many times, or the server's word does not move: the clip waits for the queue's next turn
          await this.keep(entry.mediaId, { state: 'waiting', offset: sent, token: null });

          return;
        }

        const moved = Number(answer?.offset);

        if (!Number.isInteger(moved) || moved <= sent) {
          await this.keep(entry.mediaId, { state: 'failed', error: 'offset_not_moved', offset: sent });

          return;
        }

        offset = moved;
        await this.keep(entry.mediaId, { offset });
      }

      await this.finish(entry, token, from);
    } catch (caught) {
      // Nothing here lets a failure out: the clip waits for the queue's next turn, and the log says why
      await this.keep(entry.mediaId, { state: 'waiting' }).catch(() => undefined);
      this.emit('trouble', { mediaId: entry.mediaId, message: caught instanceof Error ? caught.message : String(caught) });
    }
  }

  /**
   * Puts the clip back when nothing more goes now, and says whether the pass ends: queued when
   * the person paused or the app is stopping (it goes on from there), waiting while the server
   * is away.
   */
  private async park(entry: Entry, offset?: number): Promise<boolean> {
    if (this.pausedByPerson || this.stopped) {
      await this.keep(entry.mediaId, { state: 'queued', position: null, ...(offset === undefined ? {} : { offset }) });

      return true;
    }

    if (!this.deps.online()) {
      await this.keep(entry.mediaId, { state: 'waiting', position: null, ...(offset === undefined ? {} : { offset }) });

      return true;
    }

    return false;
  }

  /**
   * Asks the server for the upload. Asked again by the same device, it answers with the upload's
   * standing and a new token, so a run before continues where it was; a clip the server has
   * already is done; a busy server gives a place in its queue and a time to ask again.
   */
  private async stand(entry: Entry): Promise<Standing> {
    let told: any;

    try {
      told = await this.deps.api.init(entry.mediaId, { size_bytes: entry.size, sha256: entry.sha256 });
    } catch (caught) {
      const refused = refusal(caught);

      if (!refused) {
        // The server was not reached: the clip waits for it
        await this.keep(entry.mediaId, { state: 'waiting' });

        return { kind: 'stop' };
      }

      const { status, body } = refused;
      const error = String(body.error ?? 'upload_refused');

      if (status === 404 || status === 410) {
        // The server has no such clip (removed there): nothing goes
        await this.keep(entry.mediaId, { state: 'skipped', error: 'unknown_clip' });

        return { kind: 'stop' };
      }

      if (status === 401) {
        // The sign-in ran out: it is made new on the tick, and the clip goes on then
        await this.keep(entry.mediaId, { state: 'waiting' });

        return { kind: 'stop' };
      }

      if (status === 409 && ['clip_not_tagged', 'clip_discarded', 'file_changed_since_copy', 'clip_removed'].includes(error)) {
        await this.keep(entry.mediaId, { state: error === 'file_changed_since_copy' ? 'failed' : 'skipped', error });

        return { kind: 'stop' };
      }

      if (status === 403 && error === 'not_your_clip') {
        await this.keep(entry.mediaId, { state: 'skipped', error });

        return { kind: 'stop' };
      }

      if ((status === 409 && error === 'upload_in_progress') || status >= 500 || status === 429) {
        // No room now, or the server cannot just then: it says when to ask again
        await this.keep(entry.mediaId, { state: 'waiting', position: body.queue_position ?? null });
        await this.rest(Math.max(1, Number(body.retry_after) || 30) * 1000);

        return { kind: 'again' };
      }

      await this.keep(entry.mediaId, { state: 'failed', error });

      return { kind: 'stop' };
    }

    // Stored already: by this computer in a run before, or the same bytes as a clip the server has
    if (told?.storage_state === 'stored') {
      await this.keep(entry.mediaId, { state: 'stored', offset: entry.size, error: null, position: null });

      return { kind: 'stop' };
    }

    const token = typeof told?.token === 'string' ? told.token : null;
    const offset = Number(told?.offset ?? 0);

    if (!token || !Number.isInteger(offset) || offset < 0 || offset > entry.size) {
      await this.keep(entry.mediaId, { state: 'failed', error: 'bad_answer' });

      return { kind: 'stop' };
    }

    if (told.waiting) {
      await this.keep(entry.mediaId, { state: 'waiting', position: told.waiting.queue_position ?? null, offset, uploadId: Number(told.upload_id) || null, token });
      await this.rest(Math.max(1, Number(told.waiting.retry_after) || 5) * 1000);

      return { kind: 'again' };
    }

    await this.keep(entry.mediaId, { state: 'uploading', offset, uploadId: Number(told.upload_id) || null, token });

    return { kind: 'go', token, offset, chunkBytes: Math.max(1, Number(told.chunk_bytes) || DEFAULT_POLICY.chunk_bytes) };
  }

  /**
   * The last piece is there: the server checks the file and stores it. Asked again, it answers
   * the same. `from` is where this pass started: a pass that moved nothing and is not done waits
   * for the queue's next turn.
   */
  private async finish(entry: Entry, token: string, from: number): Promise<void> {
    // A pass that sent pieces goes on at the next turn; one that sent nothing waits for the queue's next wake
    const notDone = (change: Partial<UploadRecord>) => this.keep(entry.mediaId, { state: from < entry.size ? 'queued' : 'waiting', token: null, ...change });

    try {
      await this.deps.api.complete(entry.mediaId, { token });
    } catch (caught) {
      const refused = refusal(caught);

      if (!refused) {
        // The answer was lost: the server may have stored it. The next list says; until then the clip waits.
        await this.keep(entry.mediaId, { state: 'waiting' });

        return;
      }

      const { status, body } = refused;
      const error = String(body.error ?? 'upload_refused');

      if (status === 422 && error === 'upload_incomplete') {
        if (body.total_bytes !== undefined && Number(body.total_bytes) !== entry.size) {
          // The server holds another size for this file than the copy that was verified
          await this.keep(entry.mediaId, { state: 'failed', error: 'file_changed' });

          return;
        }

        // The server has not got the end of the file: asked for again, and it goes on from where the server is
        await notDone({ offset: Number(body.offset) || 0 });

        return;
      }

      if ((status === 403 && error === 'upload_token_rejected') || (status === 409 && error === 'upload_not_active')) {
        // The upload is not the server's any more (it ended, or a run before's was closed): asked for again
        await notDone({});

        return;
      }

      await this.keep(entry.mediaId, { state: 'failed', error });

      return;
    }

    await this.keep(entry.mediaId, { state: 'stored', offset: entry.size, error: null, position: null, token: null });
  }

  /** What a refused piece means for the upload (03, section 6). */
  private trouble(caught: unknown): Trouble {
    const refused = refusal(caught);

    if (!refused) return { kind: 'off' };

    const { status, body } = refused;
    const error = String(body.error ?? '');

    if (status === 409 && error === 'offset_mismatch') return { kind: 'resume', offset: Number(body.offset) || 0 };
    if (status === 401) return { kind: 'off' };
    if (status === 404 || status === 410) return { kind: 'skip', error: 'unknown_clip' };
    if (status === 429 || status >= 500) return { kind: 'later', ms: Math.max(1, Number(body.retry_after) || 30) * 1000, position: body.queue_position ?? null };
    if ((status === 403 && error === 'upload_token_rejected') || (status === 409 && error === 'upload_not_active')) return { kind: 'again' };

    return { kind: 'failed', error: error || 'upload_refused' };
  }

  /** Waits as the server said, or less when the app stops. */
  private async rest(ms: number): Promise<void> {
    await Promise.race([this.sleep(ms), this.stopping]);
  }

  /** Keeps what is said of an upload, writes it (a change of state at once; where the bytes stand with the next), and tells the window. */
  private async keep(mediaId: string, change: Partial<UploadRecord>): Promise<void> {
    const record = await this.deps.uploads.set(mediaId, change, this.now(), { write: !('offset' in change && Object.keys(change).length === 1) });

    this.records[mediaId] = record;

    // Asked for again when the queue is next woken, not in the turn this pass ended
    if (record.state === 'waiting') this.heldAt.set(mediaId, this.wake);

    this.emitChange();
  }

  private emitChange(): void {
    this.emit('change', this.view());
  }
}
