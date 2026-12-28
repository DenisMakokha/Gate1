// Cleaning this computer after a meeting closes (docs/upgrade/04-editor-agent.md, section 17;
// 07, 6.4). The server is the one record: with every heartbeat it says whether the cleanup could
// touch this computer, and when it could, the plan is asked for. The plan names the copies to
// move to the trash, those in the trash to purge, and those to put back; the computer does each,
// keeps what became of the copy in its registry, and says so. What the server says does not
// stand (a copy it may no longer clean) is put back at its word.
//
// Nothing waits in a queue of its own: the plan is asked for again, and a copy the computer
// already moved is said again with where it went, so a report that did not arrive is made up
// for by the next plan.
import { EventEmitter } from 'events';
import path from 'path';
import type { ClipRegistry, HeldClip } from '../ingest/registry';
import { onComputer } from '../ingest/registry';
import { planOf, reportOf, type CleanupApi } from './server';
import { diskIo, trashFileOf, trashFolderOf, TRASH_FOLDER, type TrashIo } from './trash';
import type { Answer, CleanupView, Plan, PlanItem, ReportItem } from './types';

export type CleanupDeps = {
  api: CleanupApi;
  /** What this computer holds of the clips, and what became of each (core/ingest/registry.ts) */
  registry: ClipRegistry;
  /** Where the copies are kept; null until the first run chose it */
  workingRoot: () => string | null;
  /** Whether a card is being copied just now: the cleanup waits for it, as the upload does (04, section 8) */
  copying: () => boolean;
  io?: Partial<TrashIo>;
  /** How the run waits while a card is copied; the real one is a timer */
  wait?: (ms: number) => Promise<void>;
  onError?: (error: unknown, what: string) => void;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => string;
};

export { TRASH_FOLDER };
export { safeFolderName, trashFileOf, trashFolderOf } from './trash';

/** How often the run looks again at whether a card is still being copied */
export const COPY_WAIT_MS = 3000;

/** After a plan with nothing to do, the next is asked for no sooner: the heartbeat says when that changes */
export const ASK_EVERY_MS = 10 * 60 * 1000;

/** How many copies one report speaks of */
export const REPORT_BATCH = 100;

const message = (error: unknown): string => (error as { message?: string } | null)?.message ?? String(error);

const emptyView = (): CleanupView => ({ running: false, inTrash: 0, inTrashBytes: 0, purged: 0, purgedBytes: 0, nextPurgeIso: null, nextTrashIso: null, failed: 0, lastError: null, lastRunIso: null, trashFolder: null });

export class Cleanup extends EventEmitter {
  private askAfter = 0;
  private running = false;
  private failed = 0;
  private lastError: string | null = null;
  private lastRunIso: string | null = null;
  /** The purge days of each meeting, as the last plan said them */
  private purgeDays = new Map<number, number>();
  /** When each closed meeting's copies may go to the trash, by the meeting's code, as the last plan said */
  private trashFrom = new Map<string, string | null>();
  private now: () => string;

  constructor(private readonly deps: CleanupDeps) {
    super();
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  /** The heartbeat said the cleanup could touch this computer: the plan is asked for, unless the last one was empty a moment ago */
  async due(): Promise<CleanupView> {
    if (this.running || Date.now() < this.askAfter) return this.status();

    return this.run();
  }

  /** The server is back: a plan is asked for at the next word, whatever the last one said */
  back(): void {
    this.askAfter = 0;
  }

  /** Asks for the plan and does what it says. A second ask while one is under way is nothing. */
  async run(): Promise<CleanupView> {
    if (this.running) return this.status();

    this.running = true;
    this.failed = 0;
    this.lastError = null;
    this.changed();

    try {
      const plan = await planOf(this.deps.api);

      for (const meeting of plan.meetings) {
        this.purgeDays.set(meeting.id, meeting.purge_after_days);
        this.trashFrom.set(meeting.code, meeting.trash_from);
      }

      // With the policy off, only what a removal asked for goes: a removal is not undone by a switch (6.5)
      if (!plan.enabled) {
        plan.trash = plan.trash.filter((item) => item.why === 'removed');
        plan.purge = plan.purge.filter((item) => item.why === 'removed');
        plan.put_back = [];
      }

      const work = plan.trash.length + plan.purge.length + plan.put_back.length;

      if (work === 0) {
        this.askAfter = Date.now() + ASK_EVERY_MS;

        return this.status();
      }

      this.deps.log?.('cleanup.run', { trash: plan.trash.length, purge: plan.purge.length, put_back: plan.put_back.length });
      await this.execute(plan);
    } catch (error) {
      // The plan could not be read: said once a run, and asked for again at the next word
      this.lastError = message(error);
      this.deps.onError?.(error, 'cleanup.plan');
    } finally {
      this.running = false;
      this.lastRunIso = this.now();
      this.changed();
    }

    return this.status();
  }

  /** What this computer shows of its cleanup */
  status(): CleanupView {
    let inTrash = 0;
    let inTrashBytes = 0;
    let purged = 0;
    let purgedBytes = 0;
    let next: string | null = null;
    let nextTrash: string | null = null;

    // Synchronous when the registry is loaded, as it is once the agent runs; a load under way counts nothing yet
    const clips = this.deps.registry.all();

    for (const clip of clips) {
      if (clip.trashedAtIso && !clip.purgedAtIso) {
        inTrash++;
        inTrashBytes += clip.size ?? 0;
      } else if (clip.purgedAtIso) {
        purged++;
        purgedBytes += clip.size ?? 0;
      }

      // A copy still on the computer of a closed meeting: when the plan said it goes to the trash
      if (onComputer(clip) && clip.eventCode && this.trashFrom.has(clip.eventCode)) {
        const from = this.trashFrom.get(clip.eventCode) ?? null;

        if (from !== null && (nextTrash === null || from < nextTrash)) nextTrash = from;
      }

      if (clip.trashedAtIso && !clip.purgedAtIso && next === null) {
        const days = this.purgeDays.size === 0 ? null : Math.min(...this.purgeDays.values());

        if (days !== null) next = new Date(Date.parse(clip.trashedAtIso) + days * 86_400_000).toISOString();
      }
    }

    const root = this.deps.workingRoot();

    return {
      running: this.running,
      inTrash,
      inTrashBytes,
      purged,
      purgedBytes,
      nextPurgeIso: next,
      nextTrashIso: nextTrash,
      failed: this.failed,
      lastError: this.lastError,
      lastRunIso: this.lastRunIso,
      trashFolder: root ? trashFolderOf(root) : null,
    };
  }

  // ---------------------------------------------------------------- the plan, done

  private async execute(plan: Plan): Promise<void> {
    const io = { ...diskIo, ...this.deps.io };
    const reports: ReportItem[] = [];

    // What goes back first: a copy in the trash that is the only one again belongs on the computer
    for (const item of plan.put_back) {
      await this.tryp(() => this.putBackOne(item, io), item, reports);
      await this.spill(reports, io);
    }

    for (const item of plan.trash) {
      const done: { report: ReportItem | null } = { report: null };

      await this.tryp(async () => {
        done.report = await this.trashOne(item, plan, io);

        return done.report;
      }, item, reports);

      // A removal's copy does not wait in the trash for its days (6.5): purged in the same breath, and said in order
      if (item.purge_at_once && done.report?.action === 'trashed') {
        const trashed = done.report;

        await this.tryp(() => this.purgeOne({ media_id: item.media_id, trash_path: trashed.trash_path, bytes: item.bytes, why: item.why }, io), item, reports);
      }

      await this.spill(reports, io);
    }

    for (const item of plan.purge) {
      await this.tryp(() => this.purgeOne(item, io), item, reports);
      await this.spill(reports, io);
    }

    await this.say(reports, io);
  }

  /** One copy's step; what goes wrong is said to the server with the copy's id, and the rest go on */
  private async tryp(step: () => Promise<ReportItem>, item: PlanItem, reports: ReportItem[]): Promise<void> {
    try {
      reports.push(await step());
    } catch (error) {
      this.failed++;
      this.lastError = `${message(error)}`;
      this.deps.log?.('cleanup.failed', { mediaId: item.media_id, reason: this.lastError });
      reports.push({ media_id: item.media_id, action: 'failed', error: this.lastError.slice(0, 500) });
    }

    this.changed();
  }

  /** Reports are sent in batches, so that a long list is not one call */
  private async spill(reports: ReportItem[], io: TrashIo): Promise<void> {
    if (reports.length >= REPORT_BATCH) await this.say(reports, io);
  }

  /** Says what became of the copies, and does what the server says of any that does not stand */
  private async say(reports: ReportItem[], io: TrashIo): Promise<void> {
    while (reports.length > 0) {
      const batch = reports.splice(0, REPORT_BATCH);
      let answer: Answer;

      try {
        answer = await reportOf(this.deps.api, batch);
      } catch (error) {
        // Not heard: nothing is kept for later, since the next plan asks for the same copies again and the registry says what became of them
        this.deps.onError?.(error, 'cleanup.report');
        return;
      }

      const again: ReportItem[] = [];

      for (const word of answer.answered) {
        // The server will not have this copy cleaned (the disk was lost, the policy changed): back where it was, at once
        if (word.action === 'put_back' && word.ok === false && word.media_id && word.trash_path) {
          await this.tryp(() => this.putBackFile(word.media_id!, word.trash_path!, word.path ?? null, io), { media_id: word.media_id }, again);
        }

        if (word.ok === false && word.error !== 'keep_it') {
          this.failed++;
          this.lastError = `${word.media_id ?? 'a clip'}: ${word.error ?? 'not done'}`;
        }
      }

      if (again.length > 0) reports.unshift(...again);
    }
  }

  // ---------------------------------------------------------------- one copy at a time

  /** A copy goes to the trash: moved, with what travels with it, and kept in the registry as there */
  private async trashOne(item: PlanItem, plan: Plan, io: TrashIo): Promise<ReportItem> {
    const held = this.deps.registry.get(item.media_id);

    if (held?.trashedAtIso && held.trashPath) return { media_id: item.media_id, action: 'trashed', trash_path: held.trashPath, path: held.localPath };

    // Purged here already, though the server never heard: it is not on the computer
    if (held?.purgedAtIso) return { media_id: item.media_id, action: 'missing' };

    if (!held || !held.localPath) return { media_id: item.media_id, action: 'failed', error: 'not_in_registry' };

    const root = this.deps.workingRoot();

    if (!root) return { media_id: item.media_id, action: 'failed', error: 'no_working_folder' };

    while (this.deps.copying()) await (this.deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(COPY_WAIT_MS);

    const source = held.localPath;

    if (!(await io.exists(source))) return { media_id: item.media_id, action: 'missing', path: source };

    const meeting = plan.meetings.find((here) => here.id === item.event_id);
    const tag = item.clip_tag ?? item.media_id;
    const target = trashFileOf(root, meeting?.code ?? held.eventCode, tag, source);
    const sidecars: Array<{ trashPath: string; originalPath: string }> = [];

    await io.mkdir(path.dirname(target));

    // The same clip's copy from an earlier round, if one is there: it is the same clip's, and goes first
    if (await io.exists(target)) await io.remove(target);

    await io.move(source, target);

    for (const sidecar of held.sidecars ?? []) {
      if (!(await io.exists(sidecar.localPath))) continue;

      const to = path.join(path.dirname(target), `${tag} ${path.basename(sidecar.localPath)}`);

      await io.move(sidecar.localPath, to);
      sidecars.push({ trashPath: to, originalPath: sidecar.localPath });
    }

    await this.deps.registry.patch(item.media_id, { trashedAtIso: this.now(), trashPath: target, trashSidecars: sidecars });
    this.deps.log?.('cleanup.trashed', { mediaId: item.media_id, path: target, why: item.why ?? null });

    return { media_id: item.media_id, action: 'trashed', trash_path: target, path: source };
  }

  /** A copy in the trash is purged for good, with what travelled with it */
  private async purgeOne(item: PlanItem, io: TrashIo): Promise<ReportItem> {
    const held = this.deps.registry.get(item.media_id);

    if (held?.purgedAtIso) return { media_id: item.media_id, action: 'purged', trash_path: item.trash_path ?? held.trashPath ?? undefined };

    const file = held?.trashPath ?? item.trash_path ?? null;

    if (!file) return { media_id: item.media_id, action: 'failed', error: 'not_in_trash' };

    if (await io.exists(file)) await io.remove(file);

    for (const sidecar of held?.trashSidecars ?? []) if (await io.exists(sidecar.trashPath)) await io.remove(sidecar.trashPath);

    await io.removeFolderIfEmpty(path.dirname(file));
    await this.deps.registry.patch(item.media_id, { purgedAtIso: this.now(), trashPath: undefined, trashSidecars: undefined, sidecars: [] });
    this.deps.log?.('cleanup.purged', { mediaId: item.media_id, path: file });

    return { media_id: item.media_id, action: 'purged', trash_path: file };
  }

  /** The server says the copy is the only one again: back where it was, with what travelled with it */
  private async putBackOne(item: PlanItem, io: TrashIo): Promise<ReportItem> {
    const held = this.deps.registry.get(item.media_id);

    if (held && onComputer(held)) return { media_id: item.media_id, action: 'put_back', path: held.localPath };

    return this.putBackFile(item.media_id, held?.trashPath ?? item.trash_path ?? null, held?.localPath ?? item.path ?? null, io, held);
  }

  private async putBackFile(mediaId: string, from: string | null, to: string | null, io: TrashIo, held?: HeldClip): Promise<ReportItem> {
    held ??= this.deps.registry.get(mediaId);

    if (!from || !to) return { media_id: mediaId, action: 'failed', error: 'nowhere_to_put_it_back' };

    while (this.deps.copying()) await (this.deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(COPY_WAIT_MS);

    // Back already, by a hand or by an earlier round: said so
    if (await io.exists(to)) {
      await this.deps.registry.patch(mediaId, { trashedAtIso: undefined, trashPath: undefined, trashSidecars: undefined });
      return { media_id: mediaId, action: 'put_back', path: to };
    }

    if (!(await io.exists(from))) return { media_id: mediaId, action: 'failed', error: 'not_in_trash' };

    await io.mkdir(path.dirname(to));
    await io.move(from, to);

    for (const sidecar of held?.trashSidecars ?? []) {
      if (await io.exists(sidecar.trashPath)) {
        await io.mkdir(path.dirname(sidecar.originalPath));
        await io.move(sidecar.trashPath, sidecar.originalPath);
      }
    }

    await io.removeFolderIfEmpty(path.dirname(from));
    await this.deps.registry.patch(mediaId, { trashedAtIso: undefined, trashPath: undefined, trashSidecars: undefined });
    this.deps.log?.('cleanup.put_back', { mediaId, path: to });

    return { media_id: mediaId, action: 'put_back', path: to };
  }

  private changed(): void {
    this.emit('changed', this.status());
  }
}
