import { promises as fs } from 'fs';
import path from 'path';
import { onComputer, type ClipRegistry, type HeldClip, type HeldSidecar } from '../ingest/registry';
import { refusal } from '../refusal';
import { Drafts } from './drafts';
import { renameClip } from './rename';
import { validate, validateDiscard, type FieldErrors, type TagForm, type TagValues, settled, readName } from './template';

// Tagging the clips this computer holds (04, section 7; 03, section 5): the list of them, what is
// typed for one before it is saved, a save with the revision it was made against (after which the
// copy takes the name the server made for it), a clip set aside and taken back. The server
// decides every save; this computer keeps what it can so that nothing typed is lost, and can
// still say what it holds when the server is away.

/** One clip as the server says of it (GET /agent/clips) */
export type ServerClip = {
  media_id: string;
  clip_tag?: string | null;
  event?: { id: number; code?: string | null; name?: string | null } | null;
  card?: { id: number; label: string | null } | null;
  status: string;
  revision: number;
  values?: TagValues | null;
  /** Since 31 December 2026: the values the file's name carries, for a clip not saved yet whose file is already named as the tag form names a clip (03, the device's list) */
  proposed?: { values?: TagValues | null; clip_tag?: string | null; tag_matches?: boolean } | null;
  display_filename?: string | null;
  discard?: { reason: string | null; note: string | null } | null;
  ingest_state?: string;
  storage_state?: string;
  local_path?: string | null;
  size_bytes?: number | string | null;
  sha256?: string | null;
  original_filename?: string | null;
  copied_at?: string | null;
};

/** `untagged`: an administrator kept the clip without a name (05, section 6). It is not waiting for this editor, cannot be named here, and still may be set aside by them. */
export type ClipStatus = 'undecided' | 'tagged' | 'discarded' | 'failed' | 'untagged';

/** One clip as the tagging screen shows it */
export type ClipView = {
  mediaId: string;
  clipTag: string | null;
  eventName: string | null;
  cardLabel: string | null;
  status: ClipStatus;
  revision: number;
  /** The values of the latest save, or of the draft when none was saved yet */
  values: TagValues | null;
  /** The values the file's name carries, read by the tag form's template, for a clip not saved yet and not typed into: the form opens with them, for the editor to confirm */
  proposed: TagValues | null;
  displayFilename: string | null;
  discard: { reason: string | null; note: string | null } | null;
  storageState: string;
  /** Where the copy is on this computer; null when this computer does not hold it */
  localPath: string | null;
  sidecars: HeldSidecar[];
  sizeBytes: number;
  originalFilename: string | null;
  /** Something is typed for this clip that was not saved yet */
  hasDraft: boolean;
  /** The clip was named, and its file on this computer is not under that name (the person renamed it in the folder: 04, section 9) */
  needsName: boolean;
};

export type NameFileAnswer = { ok: true; clip: ClipView } | { ok: false; reason: 'unknown' | 'taken'; message: string };

/**
 * The values a clip's file name carries, for the form to open with: the server's word when it gave
 * one (it reads the name by the tag form's template, 02 section 3), else the name read here from
 * the copy's path. Only the values; nothing when the file carries no name of the form's.
 */
function proposedFrom(form: TagForm, clip: ServerClip | null, localPath: string | null): TagValues | null {
  if (clip?.proposed?.values && typeof clip.proposed.values === 'object') return clip.proposed.values;

  const name = String(localPath ?? '').replaceAll('\\', '/').split('/').pop();

  if (!name) return null;

  const read = readName(form, name);

  return read ? { full_name: read.full_name, age: read.age, condition: read.condition, region: read.region } : null;
}

export type ListAnswer =
  | { ok: true; clips: ClipView[]; /** Who knows the list: the server now, or this computer because the server is away */ from: 'server' | 'this-computer'; atIso: string }
  | { ok: false; reason: 'unreachable'; message: string };

export type SaveAnswer =
  | { ok: true; clip: ClipView; /** The copy was given its name, already had it, or could not be */ renamed: 'yes' | 'already' | 'no'; renameProblem?: string }
  | { ok: false; reason: 'invalid'; errors: FieldErrors }
  | { ok: false; reason: 'conflict'; message: string; currentRevision: number; currentValues: TagValues | null }
  | { ok: false; reason: 'closed' | 'not-copied' | 'not-yours' | 'untagged' | 'unreachable' | 'unknown'; message: string };

export type DiscardAnswer =
  | { ok: true; clip: ClipView }
  | { ok: false; reason: 'invalid'; errors: FieldErrors }
  | { ok: false; reason: 'closed' | 'stored' | 'unreachable' | 'unknown'; message: string };

export type UndiscardAnswer =
  | { ok: true; clip: ClipView }
  | { ok: false; reason: 'closed' | 'not-discarded' | 'unreachable' | 'unknown'; message: string };

/** The server's calls of section 5, as the API client makes them; each throws the server's refusal */
export type TaggingApi = {
  clips: (params: { event_id?: number }) => Promise<ServerClip[]>;
  tag: (mediaId: string, payload: { revision: number; values: TagValues; reason?: string | null }) => Promise<{ revision: number; display_filename: string }>;
  discard: (mediaId: string, payload: { reason: string; note?: string | null }) => Promise<unknown>;
  undiscard: (mediaId: string) => Promise<unknown>;
  renamed: (mediaId: string, payload: { filename: string; local_path: string }) => Promise<unknown>;
};

/** What a person has to look at (core/issueEngine): the rename work keeps one issue per clip and trouble */
export type TaggingIssues = {
  list(): Array<{ code: string; acknowledged: boolean; data?: unknown }>;
  add(issue: { severity: 'info' | 'warning' | 'error'; code: string; message: string; data?: unknown }): Promise<unknown>;
};

export type TaggingDeps = {
  registry: ClipRegistry;
  drafts: Drafts;
  api: TaggingApi;
  /** Where what a person has to look at is kept; without it, a trouble is only logged */
  issues?: TaggingIssues;
  /** The form as the server last told it to this device */
  form: () => TagForm;
  /** The meeting in progress, by its number, when there is one */
  eventId?: () => number | null;
  now?: () => string;
};

const UNREACHABLE = 'The server could not be reached. Nothing was changed; what you typed is kept on this computer.';

/** Whether the file on this computer carries the clip's name: a name the person gave the file in the folder is not it */
function needsName(displayFilename: string | null | undefined, localPath: string | null): boolean {
  if (!displayFilename || !localPath) return false;

  const file = localPath.slice(Math.max(localPath.lastIndexOf('/'), localPath.lastIndexOf('\\')) + 1);

  return file !== displayFilename;
}

const statusOf = (clip: { status?: string; ingest_state?: string }): ClipStatus => {
  if (clip.status === 'tagged' || clip.status === 'discarded' || clip.status === 'failed' || clip.status === 'untagged') return clip.status;

  return 'undecided';
};

export class Tagging {
  private deps: TaggingDeps;
  /** The clips as they were last known, the whole list of them */
  private held: ClipView[] = [];
  private knownAt: string | null = null;
  private knownFrom: 'server' | 'this-computer' = 'server';
  private listing: Promise<ListAnswer> | null = null;
  private now: () => string;

  constructor(deps: TaggingDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  form(): TagForm {
    return this.deps.form();
  }

  /** The clips still waiting for this editor, as they were last known; 0 before anything was known */
  undecided(): number {
    return this.held.filter((clip) => clip.status === 'undecided').length;
  }

  /** When the list was last known */
  knownSince(): string | null {
    return this.knownAt;
  }

  /** Who knows the list as it stands: the server, or this computer because the server is away */
  knownBy(): 'server' | 'this-computer' {
    return this.knownFrom;
  }

  /** Asks again for the list; a second ask while one is under way waits for that one. */
  list(): Promise<ListAnswer> {
    this.listing ??= this.readList().finally(() => { this.listing = null; });

    return this.listing;
  }

  private async readList(): Promise<ListAnswer> {
    const drafts = await this.deps.drafts.all();
    const eventId = this.deps.eventId?.() ?? null;

    try {
      const told = await this.deps.api.clips(eventId === null ? {} : { event_id: eventId });

      this.held = (Array.isArray(told) ? told : []).map((clip) => this.viewOf(clip, drafts));
      this.knownAt = this.now();
      this.knownFrom = 'server';

      // What the server says of a clip kept without a name is written down here too, so that the queue and this screen know it while the server is away
      for (const clip of this.held) if (clip.status === 'untagged') await this.keepUnnamed(clip);

      return { ok: true, clips: this.held.map((clip) => ({ ...clip })), from: 'server', atIso: this.knownAt };
    } catch {
      // The server is away: what this computer keeps of its clips, as it last knew them
      const kept = (await this.deps.registry.all()).filter(onComputer);

      this.held = kept.map((held) => this.viewOfHeld(held, drafts));
      this.knownAt = this.now();
      this.knownFrom = 'this-computer';

      return { ok: true, clips: this.held.map((clip) => ({ ...clip })), from: 'this-computer', atIso: this.knownAt };
    }
  }

  /** One clip, the form and what was typed for it: what the screen opens with. Asks the server first, so that the values are the latest. */
  async open(mediaId: string): Promise<{ ok: true; clip: ClipView; form: TagForm; draft: TagValues | null } | { ok: false; reason: 'unknown'; message: string }> {
    const listed = await this.list();

    if (!listed.ok) return { ok: false, reason: 'unknown', message: listed.message };

    const clip = this.held.find((here) => here.mediaId === mediaId);

    if (!clip) return { ok: false, reason: 'unknown', message: 'This clip is not on this computer.' };

    return { ok: true, clip, form: this.form(), draft: await this.deps.drafts.get(mediaId) };
  }

  /** Keeps what was typed for a clip. Sends nothing. */
  async keepDraft(mediaId: string, values: TagValues): Promise<void> {
    await this.deps.drafts.set(mediaId, values);

    const clip = this.held.find((here) => here.mediaId === mediaId);

    if (clip) {
      clip.hasDraft = true;
      // The form shows the draft until the clip is saved
      if (clip.status !== 'tagged') clip.values = values;
    }
  }

  /** The draft is dropped without saving: the person chose to leave the clip undecided. */
  async dropDraft(mediaId: string): Promise<void> {
    await this.deps.drafts.clear(mediaId);

    const clip = this.held.find((here) => here.mediaId === mediaId);

    if (clip && clip.status !== 'tagged') {
      clip.hasDraft = false;
      clip.values = null;
    }
  }

  /**
   * Saves the values with the revision they were made against, and why if the person said so
   * (a correction, or saving over what someone else saved). The copy here then takes the name
   * the server made for it.
   */
  async save(mediaId: string, values: TagValues, revision: number, reason: string | null = null): Promise<SaveAnswer> {
    const form = this.form();
    // Sent as the server keeps them: trimmed, and spelled as the list spells a value that is on it
    const settledValues = settled(form, values);
    const errors = validate(form, settledValues);

    if (Object.keys(errors).length > 0) return { ok: false, reason: 'invalid', errors };

    let answer: { revision: number; display_filename: string };

    try {
      answer = await this.deps.api.tag(mediaId, { revision, values: settledValues, ...(reason ? { reason } : {}) });
    } catch (error) {
      const refused = refusal(error);

      if (!refused) return { ok: false, reason: 'unreachable', message: UNREACHABLE };
      if (refused.status === 422) return { ok: false, reason: 'invalid', errors: refused.body.errors ?? {} };
      if (refused.status === 409 && refused.body.error === 'revision_conflict') {
        return { ok: false, reason: 'conflict', message: String(refused.body.message ?? ''), currentRevision: Number(refused.body.current_revision ?? revision), currentValues: refused.body.current_values ?? null };
      }
      if (refused.status === 423) return { ok: false, reason: 'closed', message: String(refused.body.message ?? '') };

      // Kept without a name since this list was read: the list is read again, so that the screen says of the clip what the server does
      if (refused.status === 409 && refused.body.error === 'clip_untagged') {
        await this.readList();

        return { ok: false, reason: 'untagged', message: String(refused.body.message ?? '') };
      }

      const reason = refused.status === 409 ? 'not-copied' : refused.status === 403 ? 'not-yours' : 'unknown';

      return { ok: false, reason, message: String(refused.body.message ?? '') };
    }

    // Saved. The copy here takes the name the server made for it, and the server is told where it is now.
    const before = this.held.find((here) => here.mediaId === mediaId) ?? null;
    const held = await this.deps.registry.get(mediaId);
    const from = held?.localPath ?? before?.localPath ?? null;
    const asTheyWere = held?.sidecars ?? before?.sidecars ?? [];
    let localPath = from;
    let sidecars = asTheyWere;
    // A copy this computer does not hold has no name to take here, and nothing to tell
    let renamed: 'yes' | 'already' | 'no' = from ? 'no' : 'already';
    let renameProblem: string | undefined;
    // Whether the server knows where the copy is now; when it does not, the rename work says it again (3.3)
    let reported = !from;

    if (from) {
      const result = await renameClip(from, answer.display_filename, asTheyWere);

      if (result.ok) {
        renamed = result.changed ? 'yes' : 'already';
        localPath = result.path;
        sidecars = result.sidecars;
        reported = (await this.tellRename(mediaId, answer.display_filename, result.path)).told;
      } else {
        renameProblem = result.message;
      }
    }

    const atIso = this.now();

    if (held) {
      await this.deps.registry.patch(mediaId, {
        localPath: localPath ?? held.localPath,
        sidecars,
        tag: { status: 'tagged', revision: answer.revision, displayFilename: answer.display_filename, values, reported, atIso },
      });
    }

    await this.deps.drafts.clear(mediaId);

    const clip: ClipView = {
      ...(before ?? this.emptyView(mediaId)),
      status: 'tagged',
      revision: answer.revision,
      values,
      displayFilename: answer.display_filename,
      discard: null,
      localPath,
      sidecars,
      hasDraft: false,
    };

    this.replace(clip);

    return renameProblem ? { ok: true, clip: { ...clip }, renamed, renameProblem } : { ok: true, clip: { ...clip }, renamed };
  }

  /**
   * Tells the server where the copy is now. The server's word stands: when it says the clip has
   * another name, that name is the clip's here, and the copy takes it. A server that will not
   * hear of the copy (it holds none, the clip is another's, the meeting is closed) is answered
   * as told: there is nothing more to say.
   */
  private async tellRename(mediaId: string, filename: string, localPath: string): Promise<{ told: boolean; expected?: string }> {
    try {
      await this.deps.api.renamed(mediaId, { filename, local_path: localPath });

      return { told: true };
    } catch (error) {
      const refused = refusal(error);

      if (!refused) return { told: false };
      if (refused.status === 409 && refused.body.error === 'filename_mismatch') return { told: false, expected: typeof refused.body.expected === 'string' ? refused.body.expected : undefined };

      return { told: true };
    }
  }

  /**
   * The rename work (3.3): for every copy this computer named and could not tell the server of,
   * the name is made so if it is not (a file the computer would not rename, a player having it
   * open), and the telling is tried again. The server's word stands for the name. What a person
   * has to look at is kept as one issue per clip and trouble; the work goes on asking meanwhile.
   */
  async settle(): Promise<{ settled: number; owed: number }> {
    const owed = (await this.deps.registry.all()).filter((here) => here.tag?.status === 'tagged' && here.tag.reported === false);
    let settled = 0;

    for (const here of owed) {
      if (await this.settleOne(here)) settled += 1;
    }

    return { settled, owed: owed.length - settled };
  }

  private async settleOne(here: HeldClip): Promise<boolean> {
    const tag = here.tag!;

    if (!tag.displayFilename) {
      // Nothing was named: nothing to say
      await this.deps.registry.patch(here.mediaId, { tag: { ...tag, reported: true } });

      return true;
    }

    let localPath = here.localPath;
    let sidecars = here.sidecars;
    let displayName = tag.displayFilename;

    // The copy is gone, named so or not: nothing left to name, and a person should know
    if (!(await fs.stat(localPath).then((found) => found.isFile(), () => false))) {
      await this.trouble('error', 'RENAME_COPY_MISSING', 'The file is not on this computer any more. The clip was named ' + displayName + ' here.', here, displayName);
      await this.deps.registry.patch(here.mediaId, { tag: { ...tag, reported: true } });

      return true;
    }

    // At most twice: the server may name the clip otherwise, and then the copy takes that name
    for (let round = 0; round < 2; round += 1) {
      const renamed = await renameClip(localPath, displayName, sidecars);

      if (!renamed.ok) {
        if (renamed.reason === 'taken') {
          await this.trouble('warning', 'RENAME_NAME_TAKEN', `${renamed.message} The clip keeps the name ${path.basename(localPath)}; rename or move the other file, and this one takes its name.`, here, displayName);
        }

        // Taken or refused: the work goes on asking, and nothing is told until the name is so
        return false;
      }

      localPath = renamed.path;
      sidecars = renamed.sidecars;

      const telling = await this.tellRename(here.mediaId, displayName, localPath);

      if (telling.expected && telling.expected !== displayName) {
        displayName = telling.expected;
        await this.deps.registry.patch(here.mediaId, { localPath, sidecars, tag: { ...tag, displayFilename: displayName, reported: false } });

        continue;
      }

      await this.deps.registry.patch(here.mediaId, { localPath, sidecars, tag: { ...tag, displayFilename: displayName, reported: telling.told } });

      return telling.told;
    }

    await this.deps.registry.patch(here.mediaId, { localPath, sidecars, tag: { ...tag, displayFilename: displayName, reported: false } });

    return false;
  }

  /** One issue per clip and trouble: a trouble already waiting is not said again every half minute */
  private async trouble(severity: 'warning' | 'error', code: string, message: string, here: HeldClip, displayName: string): Promise<void> {
    const issues = this.deps.issues;

    if (!issues) return;
    if (issues.list().some((issue) => issue.code === code && !issue.acknowledged && (issue.data as { mediaId?: string } | undefined)?.mediaId === here.mediaId)) return;

    await issues.add({ severity, code, message, data: { mediaId: here.mediaId, clipTag: here.name, localPath: here.localPath, displayName } });
  }

  /** Sets the clip aside with a reason from the list: the file stays on this computer and is never uploaded. */
  async discard(mediaId: string, reason: string, note?: string | null): Promise<DiscardAnswer> {
    const errors = validateDiscard(this.form(), reason, note ?? null);

    if (Object.keys(errors).length > 0) return { ok: false, reason: 'invalid', errors };

    try {
      await this.deps.api.discard(mediaId, { reason, note: note ?? null });
    } catch (error) {
      const refused = refusal(error);

      if (!refused) return { ok: false, reason: 'unreachable', message: UNREACHABLE };
      if (refused.status === 422) return { ok: false, reason: 'invalid', errors: refused.body.errors ?? {} };
      if (refused.status === 423) return { ok: false, reason: 'closed', message: String(refused.body.message ?? '') };

      return { ok: false, reason: refused.status === 409 ? 'stored' : 'unknown', message: String(refused.body.message ?? '') };
    }

    const before = this.held.find((here) => here.mediaId === mediaId) ?? this.emptyView(mediaId);
    const atIso = this.now();
    const held = await this.deps.registry.get(mediaId);

    if (held) {
      await this.deps.registry.patch(mediaId, { tag: { ...(held.tag ?? { revision: before.revision }), status: 'discarded', atIso } });
    }

    await this.deps.drafts.clear(mediaId);

    const clip: ClipView = { ...before, status: 'discarded', discard: { reason, note: note ?? null }, hasDraft: false };

    this.replace(clip);

    return { ok: true, clip: { ...clip } };
  }

  /** Takes the clip back: it is undecided again, with its values kept for the next save. */
  async undiscard(mediaId: string): Promise<UndiscardAnswer> {
    try {
      await this.deps.api.undiscard(mediaId);
    } catch (error) {
      const refused = refusal(error);

      if (!refused) return { ok: false, reason: 'unreachable', message: UNREACHABLE };
      if (refused.status === 423) return { ok: false, reason: 'closed', message: String(refused.body.message ?? '') };

      return { ok: false, reason: refused.status === 409 ? 'not-discarded' : 'unknown', message: String(refused.body.message ?? '') };
    }

    const before = this.held.find((here) => here.mediaId === mediaId) ?? this.emptyView(mediaId);
    const held = await this.deps.registry.get(mediaId);

    if (held) {
      await this.deps.registry.patch(mediaId, { tag: held.tag?.status === 'tagged' ? held.tag : undefined });
    }

    const clip: ClipView = { ...before, status: 'undecided', discard: null };

    this.replace(clip);

    return { ok: true, clip: { ...clip } };
  }

  private replace(clip: ClipView): void {
    const at = this.held.findIndex((here) => here.mediaId === clip.mediaId);

    if (at >= 0) this.held[at] = clip;
    else this.held.push(clip);
  }

  private emptyView(mediaId: string): ClipView {
    return { mediaId, clipTag: null, eventName: null, cardLabel: null, status: 'undecided', revision: 1, values: null, proposed: null, displayFilename: null, discard: null, storageState: 'not_queued', localPath: null, sidecars: [], sizeBytes: 0, originalFilename: null, hasDraft: false, needsName: false };
  }

  /** Writes down that an administrator kept the clip without a name; said once, as the server last said it */
  private async keepUnnamed(clip: ClipView): Promise<void> {
    const held = this.deps.registry.get(clip.mediaId);

    if (!held || held.tag?.status === 'untagged') return;

    await this.deps.registry.patch(clip.mediaId, { tag: { status: 'untagged', revision: clip.revision, atIso: this.now() } });
  }

  /** A clip as this computer keeps it, for the window: where the copy is, and whether a draft waits */
  private viewOf(clip: ServerClip, drafts: Record<string, { values: TagValues }>): ClipView {
    const mediaId = String(clip.media_id ?? '');
    const held = this.deps.registry.get(mediaId);
    const draft = drafts[mediaId]?.values ?? null;
    const undecided = statusOf(clip) === 'undecided';

    return {
      mediaId,
      clipTag: clip.clip_tag ?? null,
      eventName: clip.event?.name ?? null,
      cardLabel: clip.card?.label ?? null,
      status: statusOf(clip),
      revision: Number(clip.revision ?? 1),
      // What the form shows: the latest save, or what was typed since for a clip not saved yet, or what the file's name carries
      values: undecided && draft ? draft : clip.values ?? null,
      proposed: undecided && draft === null && clip.values == null ? proposedFrom(this.form(), clip, held?.localPath ?? clip.local_path ?? null) : null,
      displayFilename: clip.display_filename ?? null,
      discard: clip.status === 'discarded' ? { reason: clip.discard?.reason ?? null, note: clip.discard?.note ?? null } : null,
      storageState: clip.storage_state ?? 'not_queued',
      // Where the copy is: this computer wrote it down when it made the copy; the server's word stands in when that was lost
      localPath: held?.localPath ?? clip.local_path ?? null,
      sidecars: held?.sidecars ?? [],
      sizeBytes: Number(clip.size_bytes ?? 0),
      originalFilename: clip.original_filename ?? null,
      hasDraft: mediaId in drafts,
      needsName: needsName(clip.display_filename, held?.localPath ?? clip.local_path ?? null),
    };
  }

  /**
   * The person renamed the clip's file in the folder to a name of another kind (04, section 9):
   * the copy takes the clip's name again, and the server is told. Offered from the screen.
   */
  async nameFile(mediaId: string): Promise<NameFileAnswer> {
    const held = this.deps.registry.get(mediaId);
    const name = held?.tag?.displayFilename;

    if (!held?.localPath || !name) return { ok: false, reason: 'unknown', message: 'This clip has no name on this computer to give its file.' };

    const renamed = await renameClip(held.localPath, name, held.sidecars);

    if (!renamed.ok) return { ok: false, reason: 'taken', message: renamed.message };

    const telling = await this.tellRename(mediaId, name, renamed.path);

    await this.deps.registry.patch(mediaId, { localPath: renamed.path, sidecars: renamed.sidecars, tag: { ...held.tag!, reported: telling.told } });

    const again = await this.readList();
    const clip = again.ok ? again.clips.find((here) => here.mediaId === mediaId) ?? null : null;

    return clip ? { ok: true, clip } : { ok: false, reason: 'unknown', message: 'The clip is not on the list any more.' };
  }

  /** A clip as this computer alone knows it, while the server is away (04, section 8: tagging goes on, nothing is lost) */
  private viewOfHeld(held: HeldClip, drafts: Record<string, { values: TagValues }>): ClipView {
    const draft = drafts[held.mediaId]?.values ?? null;
    const tagged = held.tag?.status === 'tagged';
    const discarded = held.tag?.status === 'discarded';
    const kept = held.tag?.status === 'untagged';

    return {
      mediaId: held.mediaId,
      clipTag: null,
      eventName: null,
      cardLabel: held.cardLabel,
      status: discarded ? 'discarded' : tagged ? 'tagged' : kept ? 'untagged' : 'undecided',
      revision: held.tag?.revision ?? 1,
      values: tagged ? (held.tag?.values as TagValues | undefined) ?? null : draft,
      // While the server is away the name is read here, by the same rule
      proposed: !tagged && !kept && draft === null ? proposedFrom(this.form(), null, held.localPath) : null,
      displayFilename: held.tag?.displayFilename ?? null,
      discard: discarded ? { reason: null, note: null } : null,
      storageState: 'not_queued',
      localPath: held.localPath,
      sidecars: held.sidecars,
      sizeBytes: held.size,
      originalFilename: held.name,
      hasDraft: draft !== null,
      needsName: needsName(held.tag?.displayFilename, held.localPath),
    };
  }
}
