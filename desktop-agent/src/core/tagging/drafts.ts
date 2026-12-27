import { readJson, writeJson } from '../ingest/durable';
import type { TagValues } from './template';

// What an editor typed for a clip and has not saved yet (04, section 7). Every keystroke is
// kept on this computer, so a crash loses nothing. A draft is not a revision, and sends nothing.

export type Draft = { values: TagValues; updatedAt: string };

type Kept = { version: 1; drafts: Record<string, Draft> };

export class Drafts {
  private file: string;
  private drafts: Record<string, Draft> = {};
  /** Read once, whoever asks first; a second ask waits for the same read */
  private reading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<void> {
    this.reading ??= (async () => {
      const found = await readJson<Partial<Kept>>(this.file, { version: 1, drafts: {} });
      const drafts = found.drafts;

      this.drafts = drafts && typeof drafts === 'object' ? Object.fromEntries(Object.entries(drafts).filter(([, draft]) => !!draft && typeof draft === 'object' && !!draft.values && typeof draft.values === 'object')) : {};
    })();

    await this.reading;
  }

  /** What was typed for a clip and not saved; null when nothing was. */
  async get(mediaId: string): Promise<TagValues | null> {
    await this.load();

    return this.drafts[mediaId]?.values ?? null;
  }

  /** The clips with a draft waiting. */
  async all(): Promise<Record<string, Draft>> {
    await this.load();

    return { ...this.drafts };
  }

  /** Keeps what was typed. The draft is kept at once; the file follows in one write, whatever comes while one is under way joining the next. */
  async set(mediaId: string, values: TagValues): Promise<void> {
    await this.load();

    this.drafts[mediaId] = { values, updatedAt: new Date().toISOString() };

    await this.persist();
  }

  /** The clip was saved, so its draft has done its work. */
  async clear(mediaId: string): Promise<void> {
    await this.load();

    if (!(mediaId in this.drafts)) return;

    delete this.drafts[mediaId];

    await this.persist();
  }

  private async persist(): Promise<void> {
    // One write at a time, each of the drafts as they are when its turn comes
    const kept: Kept = { version: 1, drafts: this.drafts };

    this.writing = this.writing.then(() => writeJson(this.file, kept)).catch(() => undefined);
    await this.writing;
  }
}
