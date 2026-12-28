import { Worker } from 'worker_threads';
import { refusal } from '../refusal';
import { onComputer, type ClipRegistry, type HeldClip } from '../ingest/registry';
import type { IssueEngine, IssueSeverity } from '../issueEngine';
import { scanWorkingFolder, settled, type Found } from './scan';

// The working folder watched (04, section 9; 03, sections 4 and 5). On every look (the tick,
// every thirty seconds) the folder is read and compared with what this computer holds:
//
//   a registered copy gone, and a file of its size and time found that is registered nowhere:
//     the person renamed it in the folder. The new name is sent as it is, and kept.
//   a registered copy gone, twice in a row, with no such file: deleted. Said here at once (the
//     registry, an issue), and told to the server, which escalates it; told until the server hears.
//   a video file that is registered nowhere and has stopped growing: a copy the person put in
//     the folder. Hashed in full off the main thread, taken in as a clip like any other, with no
//     card behind it. The same bytes as a clip held already are not a second clip.
//
// A file still growing is left for a later look, and nothing is taken in while a copy is under
// way, so that the copy has the disk.

export type ObserveApi = {
  manualCopies(files: Array<{ name: string; path: string; size_bytes: number; sha256: string; mtime: number }>): Promise<any>;
  /** The person renamed the file in the folder (03, section 5: `from_file_manager`) */
  renamed(mediaId: string, payload: { filename: string; local_path: string; from_file_manager: true }): Promise<any>;
  deleted(mediaId: string, payload: { path: string; detected_at: string }): Promise<any>;
};

export type ObserveDeps = {
  registry: ClipRegistry;
  /** Where the copies are kept; null until the first run chose it */
  workingRoot: () => string | null;
  /** What is a video file: the meeting's setting, or the usual kinds */
  extensions: () => string[];
  /** Folders under the working folder that are not looked into: the computer's trash (core/cleanup) */
  skipFolders?: () => string[];
  /** A copy session under way */
  copying: () => boolean;
  /** Hashes a file in full: `{ sha256, sizeBytes }`; throws when it cannot be read */
  hash: (file: string) => Promise<{ sha256: string; sizeBytes: number }>;
  api: ObserveApi;
  /** Whether a clip's bytes are on the server, as the upload queue knows */
  stored?: (mediaId: string) => boolean | null;
  issues?: Pick<IssueEngine, 'add' | 'list'>;
  /** A clip was taken in: the list of what waits for a name is read again */
  takenIn?: () => void;
  log?: (action: string, detail: Record<string, unknown>) => void;
  now?: () => string;
};

export type LookResult = { takenIn: string[]; renamed: string[]; deleted: string[]; stillGrowing: number; skipped: string[] };

const none = (): LookResult => ({ takenIn: [], renamed: [], deleted: [], stillGrowing: 0, skipped: [] });

export class Observation {
  private deps: ObserveDeps;
  private now: () => string;
  /** The size of each file at the last look */
  private seen = new Map<string, number>();
  /** Copies missing at the last look: missing twice in a row is a deletion */
  private missingOnce = new Set<string>();
  /** Files the server said are the same bytes as a clip held already: not asked for again */
  private duplicates = new Set<string>();
  /** Files the server would not take, said once */
  private refused = new Set<string>();
  /** The hash of a file, by path, size and time: hashing is the dear part of a look */
  private hashed = new Map<string, { size: number; mtime: number; sha256: string }>();
  private looking = false;

  constructor(deps: ObserveDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  /** Reads the folder once and does what the differences say. A second ask while one is under way is nothing. */
  async look(): Promise<LookResult> {
    if (this.looking) return none();

    const root = this.deps.workingRoot();

    if (!root) return none();

    this.looking = true;

    try {
      return await this.read(root);
    } finally {
      this.looking = false;
    }
  }

  private async read(root: string): Promise<LookResult> {
    const { registry } = this.deps;
    const { found, skipped } = await scanWorkingFolder(root, this.deps.extensions(), undefined, this.deps.skipFolders?.() ?? []);
    const { settled: calm, seen } = settled(found, this.seen);

    this.seen = seen;

    const held = (await registry.all()).filter(onComputer);
    const byPath = new Map(held.map((here) => [here.localPath, here]));
    const at = new Map(found.map((file) => [file.path, file]));
    const result = none();

    result.skipped = skipped;
    result.stillGrowing = found.filter((file) => !byPath.has(file.path) && !calm.includes(file)).length;

    // Deletions told before that the server has not heard of yet: tried again first, so that one
    // found just now is told once in this look
    for (const here of await registry.all()) if (here.deletedByUserAtIso && !here.deletionTold) await this.tellDeleted(here, result);

    // Copies gone from the folder
    for (const here of held) {
      if (at.has(here.localPath)) {
        this.missingOnce.delete(here.mediaId);
        continue;
      }

      const twin = found.find((file) => !byPath.has(file.path) && file.size === here.size && file.mtime === here.mtime);

      if (twin) {
        this.missingOnce.delete(here.mediaId);
        await this.renamedInFolder(here, twin, result);
        continue;
      }

      // Missing twice in a row: a copy the agent is renaming itself is back by the next look
      if (!this.missingOnce.has(here.mediaId)) {
        this.missingOnce.add(here.mediaId);
        continue;
      }

      await this.deletedHere(here, result);
    }

    // Copies the person put in the folder
    if (!this.deps.copying()) {
      const fresh = calm.filter((file) => !byPath.has(file.path) && !this.duplicates.has(file.path) && !this.refused.has(file.path));

      if (fresh.length > 0) await this.takeIn(fresh, root, result);
    }

    return result;
  }

  /** The file is there under another name: said as it is, and kept where it is. */
  private async renamedInFolder(here: HeldClip, twin: Found, result: LookResult): Promise<void> {
    const name = twin.path.slice(Math.max(twin.path.lastIndexOf('/'), twin.path.lastIndexOf('\\')) + 1);
    const tag = here.tag ? { ...here.tag, reported: true } : undefined;

    try {
      const answer = await this.deps.api.renamed(here.mediaId, { filename: name, local_path: twin.path, from_file_manager: true });

      await this.deps.registry.patch(here.mediaId, { localPath: twin.path, ...(tag ? { tag } : {}) });
      result.renamed.push(here.mediaId);
      this.say('observer.renamed_in_folder', { mediaId: here.mediaId, path: twin.path, namedSo: answer?.named_so ?? null });
    } catch (caught) {
      const told = refusal(caught);

      if (!told || told.status === 401 || told.status >= 500) {
        // The server was not reached: the file is kept where the person put it, and the telling waits for the next look
        return;
      }

      // The server will not hear of it (the clip is another's, the meeting is closed): kept all the same
      await this.deps.registry.patch(here.mediaId, { localPath: twin.path, ...(tag ? { tag } : {}) });
      result.renamed.push(here.mediaId);
      this.say('observer.renamed_in_folder', { mediaId: here.mediaId, path: twin.path, refused: told.body.error ?? told.status });
    }
  }

  /** The copy is gone: said here at once, and told to the server. */
  private async deletedHere(here: HeldClip, result: LookResult): Promise<void> {
    const at = this.now();

    await this.deps.registry.patch(here.mediaId, { deletedByUserAtIso: at, deletionTold: false });
    result.deleted.push(here.mediaId);

    const stored = this.deps.stored?.(here.mediaId) ?? null;
    const name = here.tag?.displayFilename ?? here.name;

    await this.issue(
      stored === true ? 'warning' : 'error',
      'CLIP_DELETED',
      stored === true
        ? `${name} was deleted from this computer. It is on the server already, so nothing is lost.`
        : stored === false
          ? `${name} was deleted from this computer before it reached the server. The footage is lost unless another copy exists.`
          : `${name} was deleted from this computer. It is not known yet whether it reached the server.`,
      { mediaId: here.mediaId, path: here.localPath, stored },
    );

    await this.tellDeleted({ ...here, deletedByUserAtIso: at, deletionTold: false }, result);
  }

  /** The deletion is told until the server hears; said in the look's answer whether it was */
  private async tellDeleted(here: HeldClip, result: LookResult): Promise<void> {
    if (!result.deleted.includes(here.mediaId)) result.deleted.push(here.mediaId);

    try {
      const answer = await this.deps.api.deleted(here.mediaId, { path: here.localPath, detected_at: here.deletedByUserAtIso! });

      await this.deps.registry.patch(here.mediaId, { deletionTold: true });
      this.say('observer.deletion_told', { mediaId: here.mediaId, stored: answer?.stored ?? null, issueId: answer?.issue_id ?? null, severity: answer?.severity ?? null });
    } catch (caught) {
      const told = refusal(caught);

      if (told && told.status !== 401 && told.status < 500 && told.status !== 429) {
        // The server will not have it (the clip is another's, or this computer holds no copy of it by its word): said once
        await this.deps.registry.patch(here.mediaId, { deletionTold: true });
        this.say('observer.deletion_refused', { mediaId: here.mediaId, reason: told.body.error ?? told.status });

        return;
      }

      // Not reached, or busy: said on the next look
    }
  }

  /** Each file hashed in full and taken in; the server's word on each is kept. */
  private async takeIn(files: Found[], root: string, result: LookResult): Promise<void> {
    const said: Array<{ name: string; path: string; size_bytes: number; sha256: string; mtime: number }> = [];

    for (const file of files) {
      const known = this.hashed.get(file.path);

      try {
        let sha256: string;
        let sizeBytes: number;

        if (known && known.size === file.size && known.mtime === file.mtime) {
          sha256 = known.sha256;
          sizeBytes = known.size;
        } else {
          const hashed = await this.deps.hash(file.path);

          sha256 = hashed.sha256;
          sizeBytes = hashed.sizeBytes;
          this.hashed.set(file.path, { size: sizeBytes, mtime: file.mtime, sha256 });
        }

        said.push({ name: file.path.slice(Math.max(file.path.lastIndexOf('/'), file.path.lastIndexOf('\\')) + 1), path: file.path, size_bytes: sizeBytes, sha256, mtime: file.mtime });
      } catch (error) {
        // Could not be read whole: looked at again on a later look
        this.say('observer.not_read', { path: file.path, reason: (error as Error)?.message ?? String(error) });
      }
    }

    if (said.length === 0) return;

    let answer: any;

    try {
      answer = await this.deps.api.manualCopies(said);
    } catch (caught) {
      const told = refusal(caught);

      if (told?.status === 409 && told.body.error === 'no_active_event') {
        // No meeting is open: the files wait, and are asked for again when one is
        this.say('observer.no_meeting', { files: said.map((file) => file.name) });

        return;
      }

      // Not reached just now: the next look asks again (the hashes are kept)
      return;
    }

    const relative = (file: string) => file.slice(root.length).replace(/\\/g, '/').replace(/^\//, '');
    const now = this.now();

    for (const clip of (Array.isArray(answer?.clips) ? answer.clips : []) as Array<{ media_id?: string; already_copied?: boolean; path?: string; size_bytes?: number; sha256?: string; error?: string; message?: string }>) {
      const file = said.find((here) => here.path === clip.path);

      if (!file) continue;

      if (clip.already_copied) {
        this.duplicates.add(file.path);
        await this.issue('info', 'MANUAL_DUPLICATE', `${file.name} is the same footage as a clip already on this computer, so it was not taken in twice.`, { path: file.path, mediaId: clip.media_id ?? null });

        continue;
      }

      if (clip.error || !clip.media_id) {
        this.refused.add(file.path);
        await this.issue('warning', 'MANUAL_COPY_REFUSED', `${file.name} was put in the folder but the server would not take it in${clip.message ? `: ${clip.message}` : '.'}`, { path: file.path, error: clip.error ?? 'unknown' });

        continue;
      }

      await this.deps.registry.put({
        mediaId: clip.media_id, cardId: null, cardLabel: null, volumeId: '', eventCode: String(answer?.event?.code ?? ''), path: relative(file.path), name: file.name,
        size: file.size_bytes, mtime: file.mtime, localPath: file.path, sha256: file.sha256, sidecars: [], copiedAtIso: now,
      });

      result.takenIn.push(clip.media_id);
      this.say('observer.manual_copy', { mediaId: clip.media_id, path: file.path, sizeBytes: file.size_bytes });

      if (result.takenIn.length === 1) this.deps.takenIn?.();
    }
  }

  private async issue(severity: IssueSeverity, code: string, message: string, data: unknown): Promise<void> {
    if (!this.deps.issues) return;

    // One issue per file and trouble: a trouble already waiting is not said again on every look
    const place = (data as { mediaId?: string; path?: string } | null)?.mediaId ?? (data as { path?: string } | null)?.path ?? null;

    if (place !== null && this.deps.issues.list().some((here) => here.code === code && !here.acknowledged && ((here.data as { mediaId?: string; path?: string } | undefined)?.mediaId ?? (here.data as { path?: string } | undefined)?.path) === place)) return;

    await this.deps.issues.add({ severity, code, message, data });
  }

  private say(action: string, detail: Record<string, unknown>): void {
    this.deps.log?.(action, detail);
  }
}

/** Hashes a file in a thread of its own, as a copy's hashing is done (hashWorker.ts). */
export function hashInWorker(workerFile: string, file: string): Promise<{ sha256: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: { file } });

    worker.once('message', (message: { type: 'done' | 'failed'; result?: { sha256: string; sizeBytes: number }; error?: string }) => {
      if (message.type === 'done' && message.result) resolve(message.result);
      else reject(new Error(message.error ?? 'not hashed'));
    });
    worker.once('error', reject);
    worker.once('exit', (code) => { if (code !== 0) reject(new Error(`the hashing thread stopped (${code})`)); });
  });
}
