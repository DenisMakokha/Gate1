// A backup disk at this desk (docs/upgrade/04-editor-agent.md, section 16; 03, the backup disks).
// A disk that is plugged in is asked about: a registered one that was never marked asks for the
// code a backup lead has; one in service is read back when it is due, then takes what is new of
// this editor's clips, oldest first, each file held against the server's hash and reported; one
// that is lost, retired or waiting to be read back says so and is not written to. The server
// decides every count: the computer copies, reads back and reports.
import { EventEmitter } from 'events';
import path from 'path';
import { promises as fs } from 'fs';
import type { Drive, DriveWatcher } from '../drives';
import { isExternal } from '../drives';
import { hashFile, type Job } from '../ingest/engine';
import type { JobResult } from '../ingest/runner';
import { inProcessRunner } from '../ingest/runner';
import { onComputer, type HeldClip } from '../ingest/registry';
import { ReportLine } from '../ingest/reports';
import { refusal } from '../refusal';
import { copyToDisk, type CopyIo } from './copy';
import { bindDisk, copiesReport, endReport, factsOf, planOf, readChecklist, readMarker, sayReadBack, seeDisk, startRun, tellProgress, writeMarker, type BackupApi, type Marker, type Report } from './server';
import type { BindAnswer, BackupView, ChecklistCopy, EndReason, LastRun, Plan, ReadState, RunNumbers, Seen } from './types';
import { inProcessVerifier, type Verifier } from './verify';

export type BackupDeps = {
  api: BackupApi;
  /** What this computer holds of the clips (core/ingest/registry.ts) */
  held: () => Promise<HeldClip[]>;
  /** The line the reports go through, in order, waiting for the server (core/ingest/reports.ts) */
  reports: Pick<ReportLine, 'add' | 'flush'>;
  /** Copies files off the main thread (core/ingest/runner.ts) */
  runner?: (jobs: Job[], hooks: { onBlock: () => void; onCopy: () => void; onDone: () => void }, signal: AbortSignal) => Promise<JobResult[]>;
  /** Hashes files off the main thread (core/backup/verify.ts) */
  verifier?: Verifier;
  io?: Partial<CopyIo>;
  /** Whether a card is being copied just now: the disk waits for it, as the upload does (04, section 8) */
  copying?: () => boolean;
  isExternal?: (drive: Drive) => boolean;
  readMarkerFile?: (mountPoint: string) => Promise<Marker | null>;
  writeMarkerFile?: (mountPoint: string, marker: Marker) => Promise<void>;
  onError?: (error: unknown, what: string) => void;
  log?: (event: string, data: Record<string, unknown>) => void;
  /** How the run waits while a card is copied; the real one is a timer */
  wait?: (ms: number) => Promise<void>;
};

/** How long the run looks again at whether a card is still being copied */
export const COPY_WAIT_MS = 3000;

type Run = { id: number; numbers: RunNumbers; controller: AbortController };

type Present = {
  drive: Drive;
  seen: Seen | null;
  /** The server could not be asked about this disk yet */
  offline: boolean;
  run: Run | null;
  last: LastRun | null;
  reading: { done: number; total: number; wrong: number } | null;
};

export const engineIo: CopyIo = {
  bring: async (source, target, size) => (await inProcessRunner([{ source, target, size }], { onBlock: () => undefined, onCopy: () => undefined, onDone: () => undefined }, new AbortController().signal))[0],
  hash: hashFile,
  exists: (target) => fs.access(target).then(() => true, () => false),
  remove: (target) => fs.rm(target, { force: true }),
  room: async (mountPoint) => {
    const space = await fs.statfs(mountPoint);

    return space.bavail * space.bsize;
  },
};

const percentOf = (numbers: RunNumbers): number => (numbers.planned === 0 ? 100 : Math.min(100, Math.round(((numbers.copied + numbers.failed + numbers.skipped) / numbers.planned) * 100)));

export class Backup extends EventEmitter {
  private present = new Map<string, Present>();

  constructor(private readonly deps: BackupDeps) {
    super();
  }

  /** Listens to what is plugged in */
  attach(watcher: DriveWatcher) {
    watcher.on('added', (drive: Drive) => { void this.arrived(drive); });
    watcher.on('removed', (drive: Drive) => { void this.left(drive); });
  }

  /** A disk has come: asked about, and taken from there by what it is */
  async arrived(drive: Drive): Promise<Present | null> {
    if (!(this.deps.isExternal ?? isExternal)(drive)) return null;

    const marker = await (this.deps.readMarkerFile ?? readMarker)(drive.mountPoint);

    return this.look(drive, marker?.token ?? null);
  }

  /** Asks the server about a disk that is here, and goes on from its word */
  private async look(drive: Drive, token: string | null, again = false): Promise<Present | null> {
    let seen: Seen;

    try {
      seen = await seeDisk(this.deps.api, token, factsOf(drive));
    } catch (error) {
      const said = refusal(error);

      // Not this computer's to ask about any more: nothing is done with the disk
      if (said && (said.status === 401 || said.status === 403)) return null;

      this.deps.log?.('backup.not_asked', { mountPoint: drive.mountPoint, reason: (error as Error)?.message ?? 'unknown' });
      const waiting: Present = { drive, seen: null, offline: true, run: null, last: null, reading: null };
      this.present.set(drive.mountPoint, waiting);
      this.changed();

      return waiting;
    }

    const here: Present = { drive, seen, offline: false, run: null, last: null, reading: null };

    if (seen.state === 'unknown') {
      this.present.delete(drive.mountPoint);
      this.changed();

      return null;
    }

    this.present.set(drive.mountPoint, here);
    this.emit('seen', here);
    this.changed();

    if (seen.state === 'needs_check') {
      // Found again: read back first, then asked about once more
      await this.readBack(here);

      return again ? here : this.look(drive, seen.disk?.token ?? token, true);
    }

    if (seen.state !== 'in_service' || !seen.disk) return here;

    // The marker is what tells any computer which disk this is; it is put back if it was lost
    if (!token && seen.disk.token) await this.writeMarker(here);

    if (seen.verify_due) await this.readBack(here);

    // Copies of clips a removal request removed (6.5) are erased while the disk is at this desk, whoever's desk it is
    if (seen.plan?.erase?.length) await this.eraseOn(here, seen.plan);

    // The disk the team brings to this desk, or the editor's first one, starts at once; another waits for the person
    if (seen.current_for_me || seen.has_current === false) await this.startOn(here);

    return here;
  }

  /** A disk has gone: a run on it is over */
  async left(drive: Drive): Promise<Present | null> {
    const here = this.present.get(drive.mountPoint);

    if (!here) return null;

    here.run?.controller.abort();
    this.present.delete(drive.mountPoint);
    this.emit('gone', here);
    this.changed();

    return here;
  }

  /** The person typed the code a backup lead gave: the disk is marked, and taken from there */
  async bind(code: string): Promise<BindAnswer> {
    const here = [...this.present.values()].find((one) => one.seen?.state === 'unmarked' && one.seen.disk);

    if (!here?.seen?.disk) return { ok: false, error: 'not_waiting', message: 'No disk is waiting for a code.' };

    let answer: BindAnswer;

    try {
      answer = await bindDisk(this.deps.api, code, factsOf(here.drive));
    } catch (error) {
      if (refusal(error)) throw error;

      here.offline = true;
      this.changed();

      return { ok: false, error: 'offline', message: 'The server cannot be reached right now. The code can be given again once it is back.' };
    }

    if (!answer.ok) return answer;

    here.seen = answer;
    this.emit('bound', here);
    this.changed();

    if (answer.disk?.token) await this.writeMarker(here);

    // Marked: it is this editor's first disk, so it starts at once
    await this.startOn(here);

    return answer;
  }

  /** The person said to start on the disk that is here */
  async start(): Promise<boolean> {
    const here = [...this.present.values()].find((one) => one.seen?.usable && !one.run);
    const seen = here?.seen;

    if (!here || !seen?.usable || !seen.disk) return false;

    // Asked again: the plan is from now, not from when the disk came in
    const plan = await planOf(this.deps.api, seen.disk.id).catch(() => null);

    if (plan) here.seen = { ...seen, plan };

    await this.startOn(here);

    return true;
  }

  /** The person said to stop: what is written so far stays, and is reported */
  async stop(): Promise<boolean> {
    const run = [...this.present.values()].find((one) => one.run)?.run;

    if (!run) return false;

    run.controller.abort();

    return true;
  }

  /** The server is back: the disk that is here is asked about, and what was waiting is sent */
  async back(): Promise<void> {
    await this.deps.reports.flush().catch(() => undefined);

    for (const here of [...this.present.values()]) {
      if (here.offline) await this.arrived(here.drive);
    }
  }

  at(mountPoint: string): Present | undefined {
    return this.present.get(mountPoint);
  }

  /** The disk at this desk now, as the window shows it */
  view(): BackupView | null {
    const here = [...this.present.values()][0];

    if (!here) return null;

    const seen = here.seen;

    return {
      state: here.offline ? 'offline' : (seen?.state ?? 'offline'),
      disk: { id: seen?.disk?.id ?? null, label: seen?.disk?.label ?? (here.drive.label || null) },
      message: seen?.message ?? null,
      online: !here.offline,
      askToStart: seen?.usable === true && here.run === null && seen.current_for_me === false && seen.has_current === true,
      plan: seen?.plan ? { to_copy: seen.plan.to_copy, bytes: seen.plan.bytes } : null,
      run: here.run ? { ...here.run.numbers, percent: percentOf(here.run.numbers) } : null,
      last: here.last,
      reading: here.reading,
    };
  }

  // ---------------------------------------------------------------- the run

  private async startOn(here: Present): Promise<void> {
    if (here.run || !here.seen?.usable || !here.seen.disk) return;

    const disk = here.seen.disk;
    const plan = here.seen.plan ?? await planOf(this.deps.api, disk.id).catch(() => null);

    if (!plan) {
      here.offline = true;
      this.changed();

      return;
    }

    let id: number;

    try {
      ({ id } = await startRun(this.deps.api, disk.id, plan.clips.length, here.seen.current_for_me || here.seen.has_current === false ? 'plug' : 'manual'));
    } catch (error) {
      this.deps.onError?.(error, 'backup.start');
      here.seen = { ...here.seen, usable: false, message: 'The server would not start a backup on this disk just now.' };
      this.changed();

      return;
    }

    const run: Run = { id, numbers: { planned: plan.clips.length, copied: 0, failed: 0, skipped: 0, bytes: 0 }, controller: new AbortController() };
    here.run = run;
    here.last = null;
    this.emit('run', here);
    this.changed();

    await this.runOn(here, plan, run);
  }

  /**
   * Erases the copies the server asked to go from this disk, each where the server was told its
   * file is, and says what became of each. A path that would lead out of the disk's folder is
   * never followed.
   */
  private async eraseOn(here: Present, plan: Plan): Promise<void> {
    const diskId = here.seen?.disk?.id;

    if (diskId === undefined) return;

    const io = { ...engineIo, ...this.deps.io };
    const items: Array<{ media_id: string; state: 'erased' | 'missing' | 'failed' }> = [];

    for (const copy of plan.erase ?? []) {
      const parts = copy.path.split('/').filter((part) => part !== '' && part !== '.');

      if (parts.includes('..') || parts.length === 0) {
        items.push({ media_id: copy.media_id, state: 'failed' });
        this.deps.log?.('backup.erase_refused', { mediaId: copy.media_id, path: copy.path });
        continue;
      }

      const file = path.join(here.drive.mountPoint, ...plan.root.split('/'), ...parts);

      try {
        const was = await io.exists(file);

        if (was) await io.remove(file);
        items.push({ media_id: copy.media_id, state: (await io.exists(file)) ? 'failed' : (was ? 'erased' : 'missing') });
      } catch (error) {
        items.push({ media_id: copy.media_id, state: 'failed' });
        this.deps.log?.('backup.erase_failed', { mediaId: copy.media_id, path: copy.path, reason: (error as Error)?.message ?? 'unknown' });
      }
    }

    if (items.length === 0) return;

    this.deps.log?.('backup.erased', { disk: diskId, erased: items.filter((one) => one.state === 'erased').length, failed: items.filter((one) => one.state === 'failed').length });
    await this.deps.reports.add({ endpoint: `/agent/backup/disk/${diskId}/erased`, payload: { items } });
  }

  private async runOn(here: Present, plan: Plan, run: Run): Promise<void> {
    const { mountPoint } = here.drive;
    const diskId = here.seen!.disk!.id;
    const io = { ...engineIo, ...this.deps.io };
    const runner = this.deps.runner ?? inProcessRunner;
    const folder = path.join(mountPoint, ...plan.root.split('/'), ...plan.meeting_folder.split('/'), ...plan.editor_folder.split('/'));
    const unnamed = path.join(folder, ...plan.unnamed_folder.split('/'));
    const relative = (clip: Plan['clips'][number]) => [plan.root, plan.meeting_folder, plan.editor_folder, ...(clip.unnamed ? [plan.unnamed_folder] : []), clip.filename].join('/');
    const numbers = run.numbers;
    let reason: EndReason = 'finished';
    let failure: string | null = null;
    let held: Map<string, HeldClip>;

    try {
      held = new Map((await this.deps.held()).filter((clip) => onComputer(clip) && clip.localPath).map((clip) => [clip.mediaId, clip]));
    } catch (error) {
      reason = 'stopped';
      failure = (error as Error)?.message ?? 'The clips on this computer could not be read.';
      held = new Map();
    }

    this.deps.log?.('backup.run', { disk: diskId, run: run.id, planned: numbers.planned, bytes: plan.bytes });

    for (const clip of plan.clips) {
      if (run.controller.signal.aborted) {
        reason = 'stopped';
        break;
      }

      // Pulled out: what is there stays, and nothing more is tried
      if (!this.present.has(mountPoint)) {
        reason = 'disk_removed';
        break;
      }

      // A card being copied has the disk: the backup waits, as the upload does
      while (this.deps.copying?.() && !run.controller.signal.aborted) await (this.deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(COPY_WAIT_MS);

      const mine = held.get(clip.media_id);

      // Not on this computer (cleared, deleted, or another computer's): nothing to copy from
      if (!mine) {
        numbers.skipped += 1;
        this.step(here);
        continue;
      }

      const outcome = await copyToDisk({ ...io, bring: (source, target, size) => this.bring(runner, source, target, size, run.controller.signal) }, mountPoint, {
        source: mine.localPath, target: path.join(clip.unnamed ? unnamed : folder, ...clip.filename.split('/')), expected: clip.sha256, bytes: clip.bytes,
      });

      // Pulled out while the file was written
      if (!this.present.has(mountPoint)) {
        reason = 'disk_removed';
        break;
      }

      if (outcome.ok) {
        numbers.copied += 1;
        numbers.bytes += outcome.bytes;
        await this.deps.reports.add(copiesReport(diskId, run.id, [{ media_id: clip.media_id, sha256: outcome.sha256, bytes: outcome.bytes, path: relative(clip) }]));
      } else if (outcome.reason === 'hash_mismatch') {
        // Said with what was written: the server keeps it on record, and never counts it
        numbers.failed += 1;
        await this.deps.reports.add(copiesReport(diskId, run.id, [{ media_id: clip.media_id, sha256: outcome.sha256 ?? '', bytes: clip.bytes, path: relative(clip) }]));
      } else if (outcome.reason === 'no-room') {
        reason = 'disk_full';
        failure = outcome.message;
        break;
      } else if (outcome.reason === 'aborted') {
        reason = 'stopped';
        break;
      } else {
        numbers.failed += 1;
      }

      this.deps.log?.('backup.file', { disk: diskId, run: run.id, mediaId: clip.media_id, ok: outcome.ok, reason: outcome.ok ? null : outcome.reason });
      void tellProgress(this.deps.api, run.id, numbers);
      this.step(here);
    }

    // After the copies, in the same line: the server hears of the end once it has heard of them all
    await this.deps.reports.add(endReport(run.id, reason, numbers, failure)).catch(() => undefined);

    here.run = null;
    here.last = { ...numbers, reason, message: failure };
    this.emit('done', here);
    this.changed();
    void tellProgress(this.deps.api, run.id, numbers);
  }

  /** One file copied off the main thread; stopped when the run is */
  private bring(runner: NonNullable<BackupDeps['runner']>, source: string, target: string, size: number, signal: AbortSignal): Promise<JobResult> {
    return runner([{ source, target, size }], { onBlock: () => undefined, onCopy: () => undefined, onDone: () => undefined }, signal).then((results) => results[0]);
  }

  private step(here: Present) {
    this.emit('progress', here);
    this.changed();
  }

  // ---------------------------------------------------------------- the read-back

  /** Every file the server believes is on the disk, read again; what is gone or changed stops counting */
  private async readBack(here: Present): Promise<void> {
    const diskId = here.seen?.disk?.id;

    if (diskId === undefined || here.reading) return;

    let copies: ChecklistCopy[];

    try {
      copies = await readChecklist(this.deps.api, diskId);
    } catch (error) {
      this.deps.onError?.(error, 'backup.checklist');

      return;
    }

    here.reading = { done: 0, total: copies.length, wrong: 0 };
    this.changed();

    const files = copies.map((copy) => path.join(here.drive.mountPoint, ...copy.path.split('/')));
    const states: ReadState[] = new Array(copies.length).fill('unreadable');
    const verifier = this.deps.verifier ?? inProcessVerifier;

    try {
      await verifier(files, (index, result) => {
        const copy = copies[index];
        const state: ReadState = !result.ok ? result.reason
          : (result.sha256.toLowerCase() === copy.sha256.toLowerCase() && result.sizeBytes === copy.bytes ? 'ok' : 'mismatch');

        states[index] = state;
        here.reading = { done: index + 1, total: copies.length, wrong: here.reading!.wrong + (state === 'ok' ? 0 : 1) };
        this.emit('reading', here);
        this.changed();
      }, new AbortController().signal);
    } catch (error) {
      this.deps.onError?.(error, 'backup.read_back');
    }

    try {
      await sayReadBack(this.deps.api, diskId, copies.map((copy, index) => ({ media_id: copy.media_id, state: states[index] })));
    } catch (error) {
      this.deps.onError?.(error, 'backup.read_back_said');
    }

    here.reading = null;
    this.emit('read', here);
    this.changed();
  }

  private async writeMarker(here: Present): Promise<void> {
    const token = here.seen?.disk?.token;

    if (!token) return;

    try {
      await (this.deps.writeMarkerFile ?? writeMarker)(here.drive.mountPoint, { gate1: 1, token, label: here.seen?.disk?.label });
    } catch (error) {
      // The disk is still known by what the computer sees of it; the marker is tried again next time
      this.deps.onError?.(error, 'backup.marker');
    }
  }

  private changed() {
    const view = this.view();

    if (view) this.emit('changed', view);
  }
}

export { copyToDisk } from './copy';
export { bindDisk, copiesReport, endReport, factsOf, readMarker, writeMarker } from './server';
export type { BackupApi, Marker } from './server';
export { inProcessVerifier, workerVerifier } from './verify';
export type { Report } from './server';
export type { CopyIo, CopyJob, CopyOutcome } from './copy';
export type { ReadResult, Verifier } from './verify';
