import { readJson, writeJson } from '../ingest/durable';

// Where each clip's upload stands, kept from one run to the next (04, section 8; 03, section 6):
// the offset the server has, the upload's id and token, and the state. After a restart the
// queue is rebuilt from the registry, and an upload that was under way continues from the
// server's offset instead of starting over. Written in full each time, so only a change of state
// is written at once (where the bytes stand waits for it), and a clip on the server, or one not
// going, is kept for a month and then dropped: the server's list says of it again while the
// meeting is open.

export type SyncState = 'queued' | 'uploading' | 'stored' | 'failed' | 'waiting' | 'skipped';

export type UploadRecord = {
  state: SyncState;
  /** The bytes the server has of the file */
  offset: number;
  uploadId: number | null;
  /** The upload's token, as the server gave it; the server keeps only its hash */
  token: string | null;
  /** The server's word on a failure or a skip: `hash_mismatch`, `file_changed_since_copy`, … */
  error: string | null;
  /** The place in the server's queue while it waits for a slot */
  position: number | null;
  updatedAtIso: string;
};

type Kept = { version: 1; uploads: Record<string, UploadRecord> };

export const freshRecord = (now: string): UploadRecord => ({ state: 'queued', offset: 0, uploadId: null, token: null, error: null, position: null, updatedAtIso: now });

const states: SyncState[] = ['queued', 'uploading', 'stored', 'failed', 'waiting', 'skipped'];
/** How long a record of a clip that is on the server, or not going, is kept */
export const KEPT_FOR_DAYS = 30;
const KEPT_FOR_MS = KEPT_FOR_DAYS * 24 * 3_600 * 1_000;

function isRecord(value: unknown): value is UploadRecord {
  if (!value || typeof value !== 'object') return false;

  const record = value as Partial<UploadRecord>;

  return typeof record.state === 'string' && states.includes(record.state as SyncState) && typeof record.offset === 'number';
}

export class Uploads {
  private file: string;
  private uploads: Record<string, UploadRecord> = {};
  private reading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();

  /** `now` is the time the dropping of old records is measured from (for the tests) */
  constructor(file: string, private now: () => number = () => Date.now()) {
    this.file = file;
  }

  async load(): Promise<void> {
    this.reading ??= (async () => {
      const found = await readJson<Partial<Kept>>(this.file, { version: 1, uploads: {} });
      const uploads = found.uploads;

      this.uploads = uploads && typeof uploads === 'object' ? Object.fromEntries(Object.entries(uploads).filter(([, record]) => isRecord(record))) : {};
      // An upload that was under way when the app stopped stands where the server has it
      for (const record of Object.values(this.uploads)) if (record.state === 'uploading') record.state = 'queued';
      if (this.dropOld()) await this.write().catch(() => undefined);
    })();

    await this.reading;
  }

  async get(mediaId: string): Promise<UploadRecord | null> {
    await this.load();

    return this.uploads[mediaId] ? { ...this.uploads[mediaId] } : null;
  }

  async all(): Promise<Record<string, UploadRecord>> {
    await this.load();

    return Object.fromEntries(Object.entries(this.uploads).map(([mediaId, record]) => [mediaId, { ...record }]));
  }

  /**
   * Keeps what is said of an upload, and writes the file before the answer, unless told that only
   * where the bytes stands was said: that is kept in memory and written with the next change of state.
   */
  async set(mediaId: string, change: Partial<UploadRecord>, now: string, options: { write?: boolean } = {}): Promise<UploadRecord> {
    await this.load();

    this.uploads[mediaId] = { ...(this.uploads[mediaId] ?? freshRecord(now)), ...change, updatedAtIso: now };
    const kept = { ...this.uploads[mediaId] };

    if (options.write !== false) await this.write();

    return kept;
  }

  /** Lets go of what was kept of clips on the server, or not going, for long enough */
  private dropOld(): boolean {
    const before = this.now() - KEPT_FOR_MS;
    let dropped = false;

    for (const [mediaId, record] of Object.entries(this.uploads)) {
      if ((record.state === 'stored' || record.state === 'skipped') && Date.parse(record.updatedAtIso) < before) {
        delete this.uploads[mediaId];
        dropped = true;
      }
    }

    return dropped;
  }

  async remove(mediaId: string): Promise<void> {
    await this.load();

    delete this.uploads[mediaId];

    await this.write();
  }

  /** One write at a time, each with the whole file as it stands when its turn comes */
  private write(): Promise<void> {
    this.writing = this.writing.then(() => writeJson(this.file, { version: 1, uploads: this.uploads } satisfies Kept));

    return this.writing;
  }
}
