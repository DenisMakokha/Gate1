// What Today knows (docs/upgrade/04-editor-agent.md, sections 4 to 6), as the main process says it:
// the shapes of core/drives, core/cards and core/ingest, repeated here for the window's types.

export type Drive = {
  id: string;
  label: string;
  mountPoint: string;
  fileSystem: string;
  sizeBytes: number;
  freeBytes: number | null;
  removable: boolean | null;
  bus: string;
  device: string;
  serial: string | null;
};

export type Card = {
  id: number;
  label: string;
  card_status: 'registered' | 'relinked' | 'received' | 'copying' | 'copied' | 'clear_ready' | 'cleared' | 'removed' | 'quarantined' | 'lost';
  camera_number: number;
  volume_id: string | null;
  capacity_bytes: number | null;
  last_seen_at: string | null;
  last_editor: { id: number; name: string } | null;
  current_event_id: number | null;
};

/** What the server said of a card that came (core/cards/registry.ts) */
export type Seen = {
  drive: Drive;
  sighting: { volume_id: string; label: string; capacity_bytes: number; free_bytes: number | null; mount: string; filesystem: string };
  card: Card | null;
  answer:
    | { status: 'known'; card: Card; open_session: { id: number; state: string } | null }
    | { status: 'relink_suggested'; card: null; relink_candidate: Card; open_session: null }
    | { status: 'unknown'; card: null; relink_candidate: null; open_session: null }
    | { status: 'unanswered'; message: string };
};

export type Answer = { ok: true; card: Card; changed?: boolean } | { ok: false; reason: 'label-taken' | 'volume-taken' | 'card-in-use' | 'refused' | 'unreachable'; message: string };

export type IngestView = {
  sessionId: number;
  cardId: number;
  cardLabel: string;
  volumeId: string;
  mountPoint: string;
  eventName: string | null;
  state: 'copying' | 'paused' | 'finishing' | 'cancelling' | 'done';
  pausedReason?: 'card-removed' | 'person' | 'no-room' | 'engine' | 'app-restarted';
  files: number;
  bytesTotal: number;
  bytesDone: number;
  filesVerified: number;
  filesFailed: number;
  current: { path: string; bytesDone: number; bytesTotal: number } | null;
  rateBytesPerSecond: number | null;
  unsaid: number;
  outcome?:
    | { kind: 'finished'; state: 'completed' | 'partial'; saidToServer: boolean; verified: number; failed: Array<{ media_id: string; path: string; reason: string; error: string }>; seconds: number }
    | { kind: 'cancelled'; saidToServer: boolean; verified: number }
    | { kind: 'closed-elsewhere'; verified: number };
};

export type Plan = { files: number; bytes: number; unreadable: number; skipped: string[]; estimateSeconds: number | null };

export type Room = { ok: boolean; freeBytes: number; neededBytes: number; missingBytes: number };

export type StartAnswer = { ok: true; view: IngestView } | ({ ok: false; reason: string; message: string } & { room?: Room });

export type Blocked = { media_id: string; path?: string | null; reason: string };

export type ClearFile = { mediaId: string; path: string; size: number };

export type ClearRefusal = { ok: false; reason: string; message: string; blocked?: Blocked[] };

export type ClearCheck = ClearRefusal | { ok: true; card: { id: number; label: string }; files: ClearFile[] };

export type ClearResult = {
  ok: true;
  card: { id: number; label: string };
  deleted: Array<{ mediaId: string; path: string; sidecars: string[] }>;
  kept: Array<{ mediaId: string | null; path: string; reason: string }>;
  saidToServer: boolean;
};

export type Diagnostics = {
  rates: Array<{ volumeId: string; bytesPerSecond: number; atIso: string }>;
  workingRoot: string | null;
  held: number;
  reportsWaiting: number;
  appVersion: string;
};

/** The camera number a card's name ends with: SD-014 is camera 14's (core/cards/registry.ts reads it the same way) */
export function cameraNumberIn(label: string): number | null {
  const found = label.trim().match(/(\d+)\s*$/);

  return found ? Number(found[1]) : null;
}

/** The close-out as the server keeps it for this editor (05, section 6): the meeting's state, where their own sign-off stands, and what is still outstanding */
export type Closeout = {
  state: 'not_started' | 'open' | 'in_progress' | 'ready' | 'closed';
  started_at: string | null;
  signoff: 'open' | 'ready' | 'signed_off' | 'exempt' | null;
  undecided: number;
  sync_pending: number;
};

/** What the server counts for this editor (05-oversight, section 3.6), as the agent's main process sends it */
export type OwnCounts = {
  ok: true;
  event: { id: number; code: string; name: string };
  updated_at: string;
  counts: { loaded: number; renamed: number; undecided: number; on_nas: number; sync_queued: number; syncing: number; sync_failed: number; copy_failed: number; backlog_bytes: number };
  card: { label: string; minutes: number; overdue: boolean } | null;
  alerts: string[];
  presence: string;
  closeout?: Closeout | null;
};

/** Something the server told this person: a leader's nudge, an alert of 05 section 5 */
export type Note = {
  id: number;
  type: string;
  severity: string;
  title: string;
  body: string;
  data?: unknown;
  created_at: string;
  read_at?: string | null;
};
