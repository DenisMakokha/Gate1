// A copy session (04, section 5.3; 03, section 4). A card's clips are listed, the server is
// asked for the session and the id of every clip, and the files are brought in one by one.
// Each clip is said to be copied once its copy reads back as the card gave it, and the
// session is said to be over only after every clip was said. The card taken out pauses the
// session; put back, it goes on with the files that remain. The server gone means the
// reports wait in the line, never that they are lost or overtake each other.
import { EventEmitter } from 'events';
import { promises as fs } from 'fs';
import { join } from 'path';
import type { Drive } from '../drives';
import { roomFor, type Room } from './freeSpace';
import { bytesOf, listCardFiles, listDeps, type CardFile, type ListDeps } from './listFiles';
import { readJson, writeJson } from './durable';
import { finalRefusal, ReportLine, type Report } from './reports';
import { inProcessRunner, type CopyRunner, type JobResult } from './runner';
import type { ClipRegistry } from './registry';
import type { Job } from './engine';

export const PROGRESS_EVERY_MS = 2000;
const SHOWN_EVERY_MS = 400;
/** A speed is kept only from a copy long enough to be a measure */
const MEASURED_AFTER_BYTES = 64 * 1024 * 1024;

export type SidecarRecord = { path: string; name: string; size: number; mtime: number };

export type ClipRecord = {
  mediaId: string;
  path: string;
  name: string;
  size: number;
  mtime: number;
  sidecars: SidecarRecord[];
  /** The copy is on this computer and read back as the card gave it */
  localPath?: string;
  sha256?: string;
  /** The sidecars brought in, by their path on the card: the local copy of each */
  sidecarLocal?: Record<string, string>;
  /** Why the server will be told it was not brought in */
  failure?: { reason: 'copy_failed' | 'unreadable'; error: string };
  /** Files that travel with the clip and were not brought in; the clip itself was */
  sidecarFailures?: Array<{ path: string; error: string }>;
  /** Brought in by this computer before, and so not again */
  copiedBefore?: boolean;
};

export type SessionRecord = {
  sessionId: number;
  cardId: number;
  cardLabel: string;
  volumeId: string;
  eventCode: string;
  eventName: string | null;
  mountPoint: string;
  startedAtMs: number;
  phase: 'copying' | 'paused' | 'finishing' | 'cancelling';
  pausedReason?: 'card-removed' | 'person' | 'no-room' | 'engine' | 'app-restarted';
  clips: ClipRecord[];
};

export type FailedClip = { media_id: string; path: string; reason: 'copy_failed' | 'unreadable'; error: string };

export type Outcome =
  | { kind: 'finished'; state: 'completed' | 'partial'; saidToServer: boolean; verified: number; failed: FailedClip[]; seconds: number }
  | { kind: 'cancelled'; saidToServer: boolean; verified: number }
  | { kind: 'closed-elsewhere'; verified: number };

export type IngestView = {
  sessionId: number;
  cardId: number;
  cardLabel: string;
  volumeId: string;
  mountPoint: string;
  eventName: string | null;
  state: SessionRecord['phase'] | 'done';
  pausedReason?: SessionRecord['pausedReason'];
  files: number;
  bytesTotal: number;
  bytesDone: number;
  filesVerified: number;
  filesFailed: number;
  current: { path: string; bytesDone: number; bytesTotal: number } | null;
  rateBytesPerSecond: number | null;
  /** Reports the server has not taken yet */
  unsaid: number;
  outcome?: Outcome;
};

export type Plan = { files: number; bytes: number; unreadable: number; skipped: string[]; estimateSeconds: number | null };

export type Refusal =
  | { reason: 'busy' | 'nothing-to-copy' | 'no-working-folder' | 'unreachable' | 'unknown-card' | 'session-open' | 'no-event' | 'refused' | 'not-paused' | 'another-card'; message: string }
  | { reason: 'no-room'; message: string; room: Room };

export type StartResult = { ok: true; view: IngestView } | ({ ok: false } & Refusal);

export type IngestDeps = {
  dataDir: string;
  workingRoot: () => string | undefined;
  /** The meeting's settings as the server gave them: what is a clip, what travels with it */
  policies?: () => { extensions?: string[]; sidecars?: string[] };
  api: {
    ingestStart: (payload: Record<string, unknown>) => Promise<any>;
    ingestProgress: (sessionId: number, payload: Record<string, unknown>) => Promise<unknown>;
  };
  /** Sends a report to the server; throws when the server did not take it */
  send: (report: Report) => Promise<unknown>;
  /** Whether to trouble the server with progress at all; reports are tried regardless */
  online?: () => boolean;
  /** What this computer holds (04, section 12): a clip is written to it as its copy is verified */
  registry?: ClipRegistry;
  runner?: CopyRunner;
  list?: ListDeps;
  stat?: (at: string) => Promise<{ size: number }>;
  statfs?: (at: string) => Promise<{ bavail: number; bsize: number }>;
  /** What the disk keeps besides the card's files */
  roomMarginBytes?: number;
  now?: () => number;
  /** A copy shorter than this does not count as a measure of the card's speed */
  measuredAfterBytes?: number;
  log?: (action: string, data?: Record<string, unknown>) => void;
};

type StartAnswer = {
  session: { id: number; state: string };
  clips: Array<{ media_id: string; source_path: string; already_copied: boolean }>;
  event?: { code?: string; name?: string | null };
};

const endpoints = {
  copied: (mediaId: string) => `/agent/clips/${encodeURIComponent(mediaId)}/copied`,
  pause: (session: number) => `/agent/ingest-sessions/${session}/pause`,
  resume: (session: number) => `/agent/ingest-sessions/${session}/resume`,
  cancel: (session: number) => `/agent/ingest-sessions/${session}/cancel`,
  finish: (session: number) => `/agent/ingest-sessions/${session}/finish`,
};

const slash = (path: string) => path.replace(/\\/g, '/');
/** A name a folder can have on every system */
const folderName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_') || '_';

const saidMessages: Record<string, string> = {
  'nothing-to-copy': 'There are no clips on this card.',
  'no-working-folder': 'The folder for copies is not set. Choose it in Settings.',
  unreachable: 'The server cannot be reached. Nothing was copied. Try again when it answers.',
  'unknown-card': 'The server does not know this card. Name it again.',
  'session-open': 'A copy of this card was begun and never ended. An administrator has to end it on the server.',
  'no-event': 'There is no meeting to copy into. Ask an administrator to open one.',
  refused: 'The server would not start this copy.',
  'no-room': 'The local disk does not have room for this card.',
};

/** Reads the server's refusal as what a person can do about it */
function refusalOf(error: unknown, fallback: string): Refusal {
  const response = (error as { response?: { status?: number; data?: { error?: string; message?: string } } } | null)?.response;
  const status = response?.status;
  const code = response?.data?.error;
  const said = response?.data?.message;

  if (status === 404 && code === 'card_not_found') return { reason: 'unknown-card', message: saidMessages['unknown-card'] };
  if (status === 409 && code === 'session_open') return { reason: 'session-open', message: saidMessages['session-open'] };
  if (status === 409 && code === 'no_active_event') return { reason: 'no-event', message: saidMessages['no-event'] };
  if (typeof status === 'number' && status >= 400 && status < 500) return { reason: 'refused', message: said ?? saidMessages.refused };

  return { reason: 'unreachable', message: `${fallback} ${saidMessages.unreachable}`.trim() };
}

export class Ingest extends EventEmitter {
  private deps: IngestDeps;
  private line: ReportLine;
  private runner: CopyRunner;
  private record: SessionRecord | null = null;
  private rates: Record<string, { bytesPerSecond: number; atIso: string }> = {};
  private last: IngestView | null = null;
  private controller: AbortController | null = null;
  private run: Promise<void> = Promise.resolve();
  private pausing: Promise<void> = Promise.resolve();
  private closing: Promise<void> = Promise.resolve();
  private persisting: Promise<void> = Promise.resolve();
  private inflight = new Set<Promise<void>>();
  private failedThisRun = new Set<ClipRecord>();
  private done = new Map<string, number>();
  private current: Job | null = null;
  private pending = new Map<string, number>();
  private clipOf = new Map<string, { clip: ClipRecord; main: boolean; sidecar?: string }>();
  private pausedMs = 0;
  private pausedAtMs: number | null = null;
  private lastSentMs = 0;
  private lastShownMs = 0;

  constructor(deps: IngestDeps) {
    super();
    this.deps = deps;
    this.runner = deps.runner ?? inProcessRunner;
    this.line = new ReportLine({
      file: join(deps.dataDir, 'ingest-reports.json'),
      send: deps.send,
      isFinal: finalRefusal,
      onSent: (report, answer) => this.said(report, answer),
      onDropped: (report, error) => this.dropped(report, error),
    });
  }

  /** What was under way when the agent stopped is found, and what was waiting is sent first. */
  async restore(): Promise<void> {
    await fs.mkdir(this.deps.dataDir, { recursive: true });
    this.rates = await readJson<Record<string, { bytesPerSecond: number; atIso: string }>>(join(this.deps.dataDir, 'copy-rates.json'), {});
    const found = await readJson<SessionRecord | null>(join(this.deps.dataDir, 'ingest-session.json'), null);

    this.record = found && typeof found.sessionId === 'number' && Array.isArray(found.clips) ? found : null;
    await this.line.load();
    await this.line.flush();
    await this.closing;

    const record = this.record;

    if (record) {
      // The agent stopped in the middle of it: the copy waits for the card, which may still be in
      if (record.phase === 'copying') {
        record.phase = 'paused';
        record.pausedReason = 'app-restarted';
        await this.persist();
      }

      // Its last word went unsent and will not be taken, or was refused: it is over
      const lastWord = record.phase === 'finishing' ? endpoints.finish(record.sessionId) : record.phase === 'cancelling' ? endpoints.cancel(record.sessionId) : null;

      if (lastWord && !this.line.has((report) => report.endpoint === lastWord)) {
        await this.close(record.phase === 'finishing'
          ? { kind: 'finished', state: this.localStateOf(record), saidToServer: false, verified: this.verifiedOf(record), failed: this.failedOf(record), seconds: 0 }
          : { kind: 'cancelled', saidToServer: false, verified: this.verifiedOf(record) });
      } else {
        this.last = this.viewOf(record);
      }
    }
  }

  /** What copying this card would be: how many clips, how many bytes, and how long at the speed measured on it before. */
  async plan(drive: Drive): Promise<Plan> {
    const { files, skipped } = await this.list(drive.mountPoint);
    const rate = this.rates[drive.id];

    return {
      files: files.length,
      bytes: bytesOf(files),
      unreadable: files.filter((file) => file.unreadable).length,
      skipped,
      estimateSeconds: rate && rate.bytesPerSecond > 0 ? Math.round(bytesOf(files) / rate.bytesPerSecond) : null,
    };
  }

  /** The person said to copy the card. Nothing is copied unless the disk has room and the server says which clips they are. */
  async start(drive: Drive, card: { id: number; label: string }): Promise<StartResult> {
    if (this.record) return { ok: false, reason: 'busy', message: `Another card, ${this.record.cardLabel}, is ${this.record.phase === 'copying' ? 'being copied' : 'not yet said to the server'}.` };
    if (this.deps.online?.() === false) return { ok: false, reason: 'unreachable', message: saidMessages.unreachable };

    const root = this.deps.workingRoot();

    if (!root) return { ok: false, reason: 'no-working-folder', message: saidMessages['no-working-folder'] };

    const { files, skipped } = await this.list(drive.mountPoint);

    if (files.length === 0) return { ok: false, reason: 'nothing-to-copy', message: saidMessages['nothing-to-copy'] };
    if (skipped.length > 0) this.deps.log?.('ingest.folder_unreadable', { cardId: card.id, skipped });

    const whole = files.filter((file) => !file.unreadable) as CardFile[];
    const room = await roomFor(root, bytesOf(whole), { statfs: this.deps.statfs, margin: this.deps.roomMarginBytes });

    if (!room.ok) return { ok: false, reason: 'no-room', message: saidMessages['no-room'], room };

    let answer: StartAnswer;

    try {
      answer = await this.deps.api.ingestStart({
        sd_card_id: card.id,
        files: files.map((file) => ({ path: file.path, name: file.name, size: file.size, mtime: file.mtime })),
      });
    } catch (error) {
      const reason = (error as { response?: { data?: { error?: string } } })?.response?.data?.error ?? 'unreachable';

      this.deps.log?.('ingest.start_refused', { cardId: card.id, reason });

      return { ok: false, ...refusalOf(error, (error as Error)?.message) };
    }

    const byPath = new Map((answer.clips ?? []).map((clip) => [clip.source_path, clip]));
    const record: SessionRecord = {
      sessionId: answer.session.id,
      cardId: card.id,
      cardLabel: card.label,
      volumeId: drive.id,
      eventCode: answer.event?.code ?? 'MEETING',
      eventName: answer.event?.name ?? null,
      mountPoint: drive.mountPoint,
      startedAtMs: this.now(),
      phase: 'copying',
      clips: files.map((file) => {
        const clip = byPath.get(file.path);

        return {
          mediaId: clip?.media_id ?? '',
          path: file.path,
          name: file.name,
          size: file.size,
          mtime: file.mtime,
          sidecars: file.sidecars,
          copiedBefore: clip?.already_copied === true,
          // A file the card would not size is never read; a file the server made no record of cannot be said
          ...(file.unreadable ? { failure: { reason: 'unreadable' as const, error: file.unreadable } } : {}),
          ...(!file.unreadable && !clip ? { failure: { reason: 'copy_failed' as const, error: 'The server made no record of this clip.' } } : {}),
        };
      }),
    };

    this.record = record;
    this.pausedMs = 0;
    this.pausedAtMs = null;
    this.last = this.viewOf(record);
    await this.persist();
    this.deps.log?.('ingest.started', { sessionId: record.sessionId, cardId: card.id, files: files.length, bytes: bytesOf(files) });
    this.emit('progress', this.last);

    // What will never be read is said at once, not at the end
    for (const clip of record.clips) {
      if (clip.failure) this.emit('file-failed', { cardId: card.id, sessionId: record.sessionId, mediaId: clip.mediaId, path: clip.path, ...clip.failure });
    }

    this.beginCopy();

    return { ok: true, view: this.last };
  }

  /** The card is in again, or the person said to go on: the files that remain are brought in. */
  async resume(drive: Drive): Promise<StartResult> {
    const record = this.record;

    if (!record || record.phase !== 'paused') return { ok: false, reason: 'not-paused', message: 'No copy is waiting.' };
    if (drive.id !== record.volumeId) return { ok: false, reason: 'another-card', message: `This is not ${record.cardLabel}.` };

    await this.run;

    const left = () => record.clips.filter((clip) => !clip.localPath && !clip.failure && !clip.copiedBefore);

    // The card may have changed while it was away
    for (const clip of left()) {
      const found = await (this.deps.stat ?? ((at: string) => fs.stat(at)))(join(drive.mountPoint, ...clip.path.split('/'))).catch(() => null);

      if (!found || found.size !== clip.size) {
        clip.failure = { reason: 'copy_failed', error: found ? 'The file on the card is not the size it was when the copy began.' : 'The file is no longer on the card.' };
        this.deps.log?.('ingest.clip_changed', { sessionId: record.sessionId, path: clip.path });
      }
    }

    const root = this.deps.workingRoot();

    if (!root) return { ok: false, reason: 'no-working-folder', message: saidMessages['no-working-folder'] };

    const room = await roomFor(root, left().reduce((sum, clip) => sum + clip.size + clip.sidecars.reduce((side, sidecar) => side + sidecar.size, 0), 0), { statfs: this.deps.statfs, margin: this.deps.roomMarginBytes });

    if (!room.ok) {
      record.pausedReason = 'no-room';
      await this.persist();
      this.last = this.viewOf(record);
      this.emit('paused', this.last);

      return { ok: false, reason: 'no-room', message: saidMessages['no-room'], room };
    }

    record.mountPoint = drive.mountPoint;
    record.phase = 'copying';
    record.pausedReason = undefined;
    if (this.pausedAtMs !== null) this.pausedMs += this.now() - this.pausedAtMs;
    this.pausedAtMs = null;
    await this.persist();
    await this.line.add({ endpoint: endpoints.resume(record.sessionId), payload: {} });

    // The server ended this session while the card was away
    if (this.record !== record || record.phase !== 'copying') return { ok: false, reason: 'not-paused', message: 'This copy was ended on the server.' };

    this.last = this.viewOf(record);
    this.emit('resumed', this.last);
    this.deps.log?.('ingest.resumed', { sessionId: record.sessionId, remaining: left().length });

    this.beginCopy();

    return { ok: true, view: this.last };
  }

  /** A card came: if it is the one a stopped copy waits for, the copy goes on. */
  async cardArrived(drive: Drive): Promise<void> {
    const record = this.record;

    if (!record || record.phase !== 'paused' || drive.id !== record.volumeId) return;

    await this.resume(drive);
  }

  /** The card was taken out: what is in hand is left, nothing more is begun, and the files that remain wait for it. */
  cardLeft(drive: Drive): Promise<void> {
    const record = this.record;

    if (!record || record.phase !== 'copying' || drive.id !== record.volumeId) return Promise.resolve();

    return this.pause('card-removed');
  }

  /** The person said to wait: the same, by their word; the card staying in, they say when it goes on. */
  async pauseByPerson(): Promise<boolean> {
    if (!this.record || this.record.phase !== 'copying') return false;

    await this.pause('person');

    return true;
  }

  /** The person said to stop. The session is cancelled on the server once it hears of it. */
  async cancel(): Promise<boolean> {
    const record = this.record;

    if (!record || (record.phase !== 'copying' && record.phase !== 'paused')) return false;

    record.phase = 'cancelling';
    record.pausedReason = 'person';
    this.controller?.abort();
    await this.persist();
    await this.line.add({ endpoint: endpoints.cancel(record.sessionId), payload: {} });

    // The server has not heard yet: it is over here as soon as it does
    if (this.record === record) {
      this.last = this.viewOf(record);
      this.emit('cancelled', this.last);
    }

    this.deps.log?.('ingest.cancelled', { sessionId: record.sessionId });
    return true;
  }

  /** Resolves once nothing is being copied or written: the copy is over, or waits. */
  async settled(): Promise<void> {
    await this.run;
    await this.pausing;
    await this.closing;
  }

  /** The reports of sessions and cards, in order; clearing a card joins it (core/ingest/clear.ts). */
  get reports(): ReportLine {
    return this.line;
  }

  /** Sends what is waiting, in order: when the server is back. */
  async flush(): Promise<void> {
    await this.line.flush();
    await this.closing;
  }

  /** What Settings shows of copying (04, section 10): the speed measured on each card, as the person can check a reader by it. */
  diagnostics(): { rates: Array<{ volumeId: string; bytesPerSecond: number; atIso: string }>; workingRoot: string | null } {
    return {
      rates: Object.entries(this.rates).map(([volumeId, rate]) => ({ volumeId, bytesPerSecond: rate.bytesPerSecond, atIso: rate.atIso })),
      workingRoot: this.deps.workingRoot() ?? null,
    };
  }

  /** The copy as the window shows it: the last one if none is under way. */
  view(): IngestView | null {
    const record = this.record;

    return record ? this.viewOf(record) : this.last;
  }

  private async pause(reason: 'card-removed' | 'person'): Promise<void> {
    const record = this.record;

    if (!record || record.phase !== 'copying') return;

    // A read that found no file just as the card went was the card going, not a bad file
    if (reason === 'card-removed') {
      for (const clip of this.failedThisRun) {
        if (clip.failure?.error.includes('ENOENT')) delete clip.failure;
        clip.sidecarFailures = clip.sidecarFailures?.filter((sidecar) => !sidecar.error.includes('ENOENT'));
      }
    }

    record.phase = 'paused';
    record.pausedReason = reason;
    this.pausedAtMs = this.now();
    await this.persist();
    this.controller?.abort();
    await this.line.add({ endpoint: endpoints.pause(record.sessionId), payload: {} });

    // The server says this session is over: nothing more is said of it here
    if (this.record !== record || record.phase !== 'paused') return;

    this.last = this.viewOf(record);
    this.emit('paused', this.last);
    this.deps.log?.('ingest.paused', { sessionId: record.sessionId, reason });
  }

  private beginCopy(): void {
    this.run = this.copy().catch((error) => this.deps.log?.('ingest.error', { reason: (error as Error)?.message ?? 'unknown' }));
  }

  /** Brings in the files that remain, and says the session over once every clip was said. */
  private async copy(): Promise<void> {
    const record = this.record!;
    const controller = new AbortController();

    this.controller = controller;
    this.done.clear();
    this.current = null;
    this.pending.clear();
    this.clipOf.clear();
    this.failedThisRun.clear();

    const jobs = this.jobsOf(record);
    for (const job of jobs) {
      this.done.set(job.target, 0);
      const { clip } = this.clipOf.get(job.target)!;

      this.pending.set(clip.mediaId, (this.pending.get(clip.mediaId) ?? 0) + 1);
    }

    let whole = false;

    try {
      await this.runner(jobs, {
        onBlock: (doneBytes, job) => {
          this.done.set(job.target, doneBytes);
          this.current = job;
          this.tick();
        },
        onCopy: (phase, job) => {
          if (phase === 'start') {
            this.current = job;
            this.tick();
          }
        },
        onDone: (job, result) => this.keep(this.fileDone(job, result)),
      }, controller.signal);
      whole = true;
    } catch (error) {
      this.deps.log?.('ingest.engine_stopped', { sessionId: record.sessionId, reason: (error as Error)?.message ?? 'unknown' });
    }

    await Promise.allSettled([...this.inflight]);
    await this.pausing;
    this.sendProgress(true);

    // Stopped by the card going, by the person, or by the server ending it: nothing is finished
    if (this.record !== record || this.controller !== controller || record.phase !== 'copying') return;

    if (!whole) {
      // The thread stopped: the copy waits for the card or the person
      record.phase = 'paused';
      record.pausedReason = 'engine';
      await this.persist();
      this.last = this.viewOf(record);
      this.emit('paused', this.last);

      return;
    }

    await this.finish();
  }

  private async keep(work: Promise<void>): Promise<void> {
    this.inflight.add(work);

    try {
      await work;
    } catch (error) {
      this.deps.log?.('ingest.file_error', { reason: (error as Error)?.message ?? 'unknown' });
    } finally {
      this.inflight.delete(work);
    }
  }

  private async fileDone(job: Job, result: JobResult): Promise<void> {
    const record = this.record;
    const found = record ? this.clipOf.get(job.target) : null;

    if (!record || !found) return;
    const { clip, main, sidecar } = found;

    if (main) {
      if (result.ok) {
        clip.localPath = slash(job.target);
        clip.sha256 = result.sha256;
      } else if (result.reason === 'aborted') return;
      else {
        clip.failure ??= { reason: 'copy_failed', error: result.message };
        this.failedThisRun.add(clip);
      }
    } else if (result.ok) (clip.sidecarLocal ??= {})[sidecar ?? job.target] = slash(job.target);
    else if (result.reason !== 'aborted') (clip.sidecarFailures ??= []).push({ path: sidecar ?? job.target, error: result.message });

    const left = (this.pending.get(clip.mediaId) ?? 1) - 1;

    this.pending.set(clip.mediaId, left);

    // The card went before the drives module saw it: the same pause, a moment sooner
    if (main && !result.ok && result.reason === 'read-error' && result.message.includes('ENOENT')) {
      this.pausing = this.pause('card-removed');

      return;
    }

    // Nothing is said until the clip and its sidecars are all done
    if (left > 0) return;

    if (clip.failure) {
      this.deps.log?.('ingest.clip_failed', { sessionId: record.sessionId, path: clip.path, error: clip.failure.error });
      this.emit('file-failed', { cardId: record.cardId, sessionId: record.sessionId, mediaId: clip.mediaId, path: clip.path, ...clip.failure });
      this.tick(true);

      return;
    }

    // Written down as held before it is said: what the computer holds does not depend on the server hearing
    if (clip.localPath && clip.sha256) {
      await this.deps.registry?.put({
        mediaId: clip.mediaId,
        cardId: record.cardId,
        cardLabel: record.cardLabel,
        volumeId: record.volumeId,
        eventCode: record.eventCode,
        path: clip.path,
        name: clip.name,
        size: clip.size,
        mtime: clip.mtime,
        localPath: clip.localPath,
        sha256: clip.sha256,
        sidecars: clip.sidecars.filter((sidecar) => clip.sidecarLocal?.[sidecar.path]).map((sidecar) => ({ path: sidecar.path, localPath: clip.sidecarLocal![sidecar.path] })),
        copiedAtIso: new Date(this.now()).toISOString(),
      });
    }

    await this.persist();
    await this.line.add({ endpoint: endpoints.copied(clip.mediaId), payload: { sha256: clip.sha256, size_bytes: clip.size, local_path: clip.localPath } });

    // The server ended the session while this was being said
    if (this.record !== record) return;

    this.emit('file-verified', {
      cardId: record.cardId,
      sessionId: record.sessionId,
      mediaId: clip.mediaId,
      path: clip.path,
      localPath: clip.localPath,
      sha256: clip.sha256,
      sidecars: Object.keys(clip.sidecarLocal ?? {}),
      sidecarFailures: clip.sidecarFailures ?? [],
      /** Whether the server took the report; if not, it waits in the line */
      said: !this.line.has((report) => report.endpoint === endpoints.copied(clip.mediaId)),
    });
    this.tick(true);
  }

  private async finish(): Promise<void> {
    const record = this.record!;
    const failed = this.failedOf(record);

    record.phase = 'finishing';
    await this.persist();
    this.last = this.viewOf(record);
    this.emit('progress', this.last);

    const seconds = this.secondsOf(record);
    const done = [...this.done.values()].reduce((sum, bytes) => sum + bytes, 0);

    // The speed of this card on this computer, for the next estimate
    if (done >= (this.deps.measuredAfterBytes ?? MEASURED_AFTER_BYTES) && seconds > 0) {
      this.rates[record.volumeId] = { bytesPerSecond: Math.round(done / seconds), atIso: new Date().toISOString() };
      await writeJson(join(this.deps.dataDir, 'copy-rates.json'), this.rates);
    }

    await this.line.add({
      endpoint: endpoints.finish(record.sessionId),
      payload: { state: this.localStateOf(record), failed: failed.map(({ media_id, reason, error }) => ({ media_id, reason, error: error.slice(0, 500) })) },
    });
  }

  /** The server took a report. The session's last word closes it here too. */
  private said(report: Report, answer: unknown): void {
    const record = this.record;

    if (!record) return;
    const session = record.sessionId;

    if (report.endpoint === endpoints.finish(session)) {
      const state = (answer as { session?: { state?: string } } | null)?.session?.state;

      this.shut({ kind: 'finished', state: state === 'completed' || state === 'partial' ? state : this.localStateOf(record), saidToServer: true, verified: this.verifiedOf(record), failed: this.failedOf(record), seconds: this.secondsOf(record) });
    } else if (report.endpoint === endpoints.cancel(session)) {
      this.shut({ kind: 'cancelled', saidToServer: true, verified: this.verifiedOf(record) });
    } else if (!report.endpoint.includes('/ingest-sessions/')) {
      // A clip was taken: the window hears the new count at once
      this.tick(true);
    }
  }

  /** The server will never take a report. */
  private dropped(report: Report, error: unknown): void {
    const record = this.record;

    this.deps.log?.('ingest.report_refused', { endpoint: report.endpoint, status: (error as { response?: { status?: number } } | null)?.response?.status ?? null });

    if (!record) return;
    const session = record.sessionId;

    if (report.endpoint === endpoints.finish(session)) {
      this.shut({ kind: 'finished', state: this.localStateOf(record), saidToServer: false, verified: this.verifiedOf(record), failed: this.failedOf(record), seconds: this.secondsOf(record) });
    } else if (report.endpoint === endpoints.cancel(session)) {
      this.shut({ kind: 'cancelled', saidToServer: false, verified: this.verifiedOf(record) });
    } else if (report.endpoint === endpoints.pause(session) || report.endpoint === endpoints.resume(session)) {
      // Ended on the server while the card was away: nothing here goes on
      record.phase = 'cancelling';
      this.controller?.abort();
      this.shut({ kind: 'closed-elsewhere', verified: this.verifiedOf(record) });
    }
  }

  private shut(outcome: Outcome): void {
    this.closing = this.close(outcome);
  }

  private async close(outcome: Outcome): Promise<void> {
    const record = this.record;

    this.record = null;
    this.controller = null;
    this.current = null;

    // Writes of the record that were on their way land first, then the record is gone
    await this.persisting;
    await fs.rm(join(this.deps.dataDir, 'ingest-session.json'), { force: true });
    this.last = record ? { ...this.viewOf(record), state: 'done', pausedReason: undefined, current: null, outcome } : this.last;

    if (outcome.kind === 'finished') this.emit('finished', this.last);
    else this.emit('cancelled', this.last);
    this.deps.log?.('ingest.closed', { sessionId: record?.sessionId ?? null, kind: outcome.kind, state: outcome.kind === 'finished' ? outcome.state : null, saidToServer: outcome.kind === 'closed-elsewhere' ? false : outcome.saidToServer });
  }

  /** The files to bring in: each clip that is not on this computer yet, and the sidecars that travel with it. */
  private jobsOf(record: SessionRecord): Job[] {
    const root = this.deps.workingRoot() ?? '';
    const jobs: Job[] = [];
    const place = (relative: string) => join(root, folderName(record.eventCode), folderName(record.cardLabel), ...relative.split('/'));

    for (const clip of record.clips) {
      if (clip.localPath || clip.failure || clip.copiedBefore || !clip.mediaId) continue;

      const main: Job = { source: join(record.mountPoint, ...clip.path.split('/')), target: place(clip.path), size: clip.size, name: clip.path };

      jobs.push(main);
      this.clipOf.set(main.target, { clip, main: true });

      for (const sidecar of clip.sidecars) {
        const job: Job = { source: join(record.mountPoint, ...sidecar.path.split('/')), target: place(sidecar.path), size: sidecar.size, name: clip.path };

        jobs.push(job);
        this.clipOf.set(job.target, { clip, main: false, sidecar: sidecar.path });
      }
    }

    return jobs;
  }

  private async list(mountPoint: string): Promise<{ files: CardFile[]; skipped: string[] }> {
    const policies = this.deps.policies?.() ?? {};

    return listCardFiles(mountPoint, { extensions: policies.extensions, sidecars: policies.sidecars }, this.deps.list ?? listDeps);
  }

  private viewOf(record: SessionRecord): IngestView {
    const done = [...this.done.values()].reduce((sum, bytes) => sum + bytes, 0);
    const bytesTotal = this.bytesOf(record);
    const seconds = this.secondsOf(record);
    const job = this.current;

    return {
      sessionId: record.sessionId,
      cardId: record.cardId,
      cardLabel: record.cardLabel,
      volumeId: record.volumeId,
      mountPoint: record.mountPoint,
      eventName: record.eventName,
      state: record.phase,
      ...(record.pausedReason ? { pausedReason: record.pausedReason } : {}),
      files: record.clips.length,
      bytesTotal,
      bytesDone: Math.min(done, bytesTotal),
      filesVerified: this.verifiedOf(record),
      filesFailed: record.clips.filter((clip) => clip.failure).length,
      current: record.phase === 'copying' && job ? { path: job.name ?? job.target, bytesDone: this.done.get(job.target) ?? 0, bytesTotal: job.size } : null,
      rateBytesPerSecond: seconds > 2 ? Math.round(done / seconds) : null,
      unsaid: this.line.size(),
    };
  }

  private bytesOf(record: SessionRecord): number {
    return record.clips.reduce((sum, clip) => sum + clip.size + clip.sidecars.reduce((side, sidecar) => side + sidecar.size, 0), 0);
  }

  private verifiedOf(record: SessionRecord): number {
    return record.clips.filter((clip) => clip.localPath || clip.copiedBefore).length;
  }

  private failedOf(record: SessionRecord): FailedClip[] {
    return record.clips.filter((clip) => clip.failure).map((clip) => ({ media_id: clip.mediaId, path: clip.path, reason: clip.failure!.reason, error: clip.failure!.error }));
  }

  /** What the clips here say, whatever the server says */
  private localStateOf(record: SessionRecord): 'completed' | 'partial' {
    return record.clips.every((clip) => clip.localPath || clip.copiedBefore) ? 'completed' : 'partial';
  }

  private secondsOf(record: SessionRecord): number {
    const paused = this.pausedMs + (this.pausedAtMs !== null ? this.now() - this.pausedAtMs : 0);

    return Math.max(0, this.now() - record.startedAtMs - paused) / 1000;
  }

  /** Tells the window how far the copy is, at most twice a second, and the server every two seconds. */
  private tick(force = false): void {
    const now = this.now();

    if (force || now - this.lastShownMs >= SHOWN_EVERY_MS) {
      this.lastShownMs = now;
      this.last = this.view();
      this.emit('progress', this.last);
    }

    this.sendProgress();
  }

  private sendProgress(force = false): void {
    const record = this.record;

    if (!record || record.phase !== 'copying') return;

    const now = this.now();

    if (!force && now - this.lastSentMs < PROGRESS_EVERY_MS) return;
    if (this.deps.online?.() === false) return;

    this.lastSentMs = now;
    const current = this.current ? this.clipOf.get(this.current.target)?.clip ?? null : null;

    // Progress is for the live board: a call that is not heard is not missed
    void this.deps.api.ingestProgress(record.sessionId, {
      bytes_copied: [...this.done.values()].reduce((sum, bytes) => sum + bytes, 0),
      ...(current ? { current_media_id: current.mediaId } : {}),
      files_verified: this.verifiedOf(record),
      files_failed: record.clips.filter((clip) => clip.failure).length,
    }).catch(() => undefined);
  }

  private async persist(): Promise<void> {
    const record = this.record;

    if (!record) return;

    // One write at a time, each of the record as it is when its turn comes
    this.persisting = this.persisting.then(() => writeJson(join(this.deps.dataDir, 'ingest-session.json'), record)).catch(() => undefined);
    await this.persisting;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
