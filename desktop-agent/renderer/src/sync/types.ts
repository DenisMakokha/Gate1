// What the window knows of the queue of clips going to the server (04, section 8): the shapes
// of core/sync/uploadQueue.ts as the preload brings them.

export type SyncState = 'queued' | 'uploading' | 'stored' | 'failed' | 'waiting' | 'skipped';

export type SyncView = {
  mediaId: string;
  /** The name the clip was given, or the camera's own for one kept without a name */
  name: string;
  /** The clip's own name on the card: C0001.MP4 */
  clipTag: string;
  /** The clip goes up without a name, as an administrator decided (05, section 6) */
  kept: boolean;
  state: SyncState;
  /** The bytes the server has of the file */
  offset: number;
  totalBytes: number;
  /** 0 to 100, whole */
  percent: number;
  /** The server's word on a failure or a skip: `hash_mismatch`, `clip_discarded`, … */
  error: string | null;
  /** The place in the server's queue while it waits for a slot */
  position: number | null;
};

export type SyncCounting = Record<SyncState, number>;

export type SyncQueueView = {
  /** The person said nothing more goes, until they say go on */
  paused: boolean;
  counting: SyncCounting;
  /** The oldest renamed first */
  clips: SyncView[];
  /** Whether the server can be reached */
  online: boolean;
  /** Whether a copy is under way, and whether this computer's folder is a hard disk (then nothing goes until the copy ends) */
  copy: { underWay: boolean; hardDisk: boolean };
};
