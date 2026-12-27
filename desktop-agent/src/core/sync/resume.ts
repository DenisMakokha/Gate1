import { readJson, writeJson } from '../ingest/durable';

// Where each clip's upload stands, kept from one run to the next (04, section 8; 03, section 6):
// the offset the server has, the upload's id and token, and the state. After a restart the
// queue is rebuilt from the registry, and an upload that was under way continues from its
// offset instead of starting over.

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

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<void> {
    this.reading ??= (async () => {
      const found = await readJson<Partial<Kept>>(this.file, { version: 1, uploads: {} });
      const uploads = found.uploads;

      this.uploads = uploads && typeof uploads === 'object' ? Object.fromEntries(Object.entries(uploads).filter(([, record]) => isRecord(record))) : {};
      // An upload that was under way when the app stopped stands where the server has it
      for (const record of Object.values(this.uploads)) if (record.state === 'uploading') record.state = 'queued';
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

  /** Keeps what is said of an upload, and writes it before the answer. */
  async set(mediaId: string, change: Partial<UploadRecord>, now: string): Promise<UploadRecord> {
    await this.load();

    this.uploads[mediaId] = { ...(this.uploads[mediaId] ?? freshRecord(now)), ...change, updatedAtIso: now };
    const kept = { ...this.uploads[mediaId] };

    await this.write();

    return kept;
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
