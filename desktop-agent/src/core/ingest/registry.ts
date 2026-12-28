// What this computer holds of the cards it copied (04, section 12): the clip
// registry. One file, written atomically, about two hundred bytes a clip. A
// clip is in it from the moment its copy read back as the card gave it, and
// stays after it is cleared from its card: the copy is the editor's to tag and
// upload. Clearing (04, section 6) deletes from a card only what is in here.
import { readJson, writeJson } from './durable';

export type HeldSidecar = { path: string; localPath: string };

export type HeldClip = {
  mediaId: string;
  /** The card the copy was made from; null for a copy the person put in the folder (04, section 9) */
  cardId: number | null;
  cardLabel: string | null;
  /** The volume the copy was made from: a card is cleared only when it is that volume still; empty for a copy put in the folder */
  volumeId: string;
  eventCode: string;
  /** From the root of the card, with forward slashes */
  path: string;
  name: string;
  size: number;
  mtime: number;
  localPath: string;
  sha256: string;
  sidecars: HeldSidecar[];
  copiedAtIso: string;
  /** When the file was deleted from its card; the copy stays */
  clearedFromCardAtIso?: string;
  /**
   * When the copy was deleted from this computer by the person (04, section 7.5; core/observe):
   * the clip is not on the computer from then, and nothing more goes up from it.
   * `deletionTold`: whether the server heard of it.
   */
  deletedByUserAtIso?: string;
  deletionTold?: boolean;
  /**
   * The copy was moved to the computer's trash by the cleanup after its meeting closed, and
   * where it went (04, section 17; core/cleanup); `purgedAtIso`: the trash copy is gone for good.
   * While it is in the trash it is not on the computer, and can be put back.
   */
  trashedAtIso?: string;
  trashPath?: string;
  /** What travelled with the copy to the trash, and where each came from */
  trashSidecars?: Array<{ trashPath: string; originalPath: string }>;
  purgedAtIso?: string;
  /**
   * What the person did with the copy here, as the server last said of it (core/tagging). Not
   * there until the clip was saved or set aside from this computer, or the server said an
   * administrator kept it without a name.
   */
  tag?: HeldTag;
}

export type HeldTag = {
  /** `untagged`: an administrator kept the clip without a name (05, section 6), as the server last said of it; never written from a save here */
  status: 'tagged' | 'discarded' | 'untagged';
  revision: number;
  displayFilename?: string;
  /** The values of the last save, as this computer sent them: what the form shows when the server is away */
  values?: Record<string, unknown>;
  /**
   * Whether the server was told where the copy is now that it carries the clip's name. Not there
   * until a rename was reported; false from one whose telling did not arrive, until the rename
   * work says it (core/tagging/queue.ts, `settle`).
   */
  reported?: boolean;
  atIso: string;
};

/** Whether the copy is on the computer, where the work finds it: not deleted by a hand, not in the trash, not purged. */
export const onComputer = (clip: HeldClip): boolean => !clip.deletedByUserAtIso && !clip.trashedAtIso && !clip.purgedAtIso;

type Kept = { version: 1; clips: HeldClip[] };

export class ClipRegistry {
  private file: string;
  private clips: HeldClip[] = [];
  private writing: Promise<void> = Promise.resolve();
  /** Read once, whoever asks first; a second ask waits for the same read */
  private reading: Promise<void> | null = null;

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<void> {
    this.reading ??= (async () => {
      const found = await readJson<Partial<Kept>>(this.file, { version: 1, clips: [] });

      this.clips = Array.isArray(found.clips) ? found.clips.filter((clip) => typeof clip?.mediaId === 'string' && typeof clip?.localPath === 'string') : [];
    })();

    await this.reading;
  }

  all(): HeldClip[] {
    return this.clips;
  }

  size(): number {
    return this.clips.length;
  }

  get(mediaId: string): HeldClip | undefined {
    return this.clips.find((clip) => clip.mediaId === mediaId);
  }

  /** A clip whose copy is verified. Said once: the second time changes nothing. */
  async put(clip: HeldClip): Promise<void> {
    await this.load();

    const at = this.clips.findIndex((held) => held.mediaId === clip.mediaId);

    if (at >= 0) this.clips[at] = clip;
    else this.clips.push(clip);

    await this.persist();
  }

  /** Changes what is kept of a clip: where its copy is now that it was renamed, or what was done with it. */
  async patch(mediaId: string, change: Partial<Omit<HeldClip, 'mediaId'>>): Promise<void> {
    await this.load();

    const held = this.clips.find((clip) => clip.mediaId === mediaId);

    if (!held) return;

    this.clips[this.clips.indexOf(held)] = { ...held, ...change };

    await this.persist();
  }

  /** How many copies are on the computer, as Today's number says it: the trash and what was purged are not there. */
  onComputer(): number {
    return this.clips.filter(onComputer).length;
  }

  /** The files were deleted from their card; the copies stay. */
  async markCleared(mediaIds: string[], atIso: string): Promise<void> {
    await this.load();

    for (const clip of this.clips) if (mediaIds.includes(clip.mediaId)) clip.clearedFromCardAtIso = atIso;

    await this.persist();
  }

  private async persist(): Promise<void> {
    // One write at a time, each of the registry as it is when its turn comes
    const kept: Kept = { version: 1, clips: this.clips };

    this.writing = this.writing.then(() => writeJson(this.file, kept)).catch(() => undefined);
    await this.writing;
  }
}
