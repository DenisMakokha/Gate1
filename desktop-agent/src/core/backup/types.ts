// What a backup disk is to this computer (docs/upgrade/04-editor-agent.md, section 16): the
// second copy of every renamed clip, made at the editor's desk on a disk the backup team
// registered. The server is the one record: it says which disk this is, what is to go on it and
// what each file must hash to; the computer copies, reads back and reports.

/** A disk as the server says it is */
export type DiskState = 'unknown' | 'unmarked' | 'in_service' | 'lost' | 'needs_check' | 'retired';

export type DiskWord = { id: number; label: string; state: DiskState; free_bytes?: number | null; capacity_bytes?: number | null; token?: string };

/** What the computer sees of a plugged-in disk, as the server is told of it */
export type DiskFacts = {
  /** `<UUID or serial>:<size>`: the same disk the same id, whatever its letter (04, section 4) */
  hardware_id: string;
  fs_uuid: string | null;
  label: string;
  capacity_bytes: number;
  free_bytes: number | null;
  filesystem: string;
};

export type PlanClip = {
  media_id: string;
  clip_tag: string;
  /** The name the master has on the server: the name the copy gets on the disk */
  filename: string;
  /** A clip kept without a name: it goes in its own folder (05, section 6) */
  unnamed: boolean;
  /** What the copy must hash to; null until the server has a hash for the clip */
  sha256: string | null;
  bytes: number;
  renamed_at: string;
};

/** A copy on the disk of a clip a removal request removed (6.5): erased while the disk is at a desk, wherever the desk is */
export type PlanErase = { media_id: string; path: string; bytes: number };

export type Plan = { root: string; meeting_folder: string; editor_folder: string; unnamed_folder: string; clips: PlanClip[]; to_copy: number; bytes: number; erase?: PlanErase[] };

export type Seen = {
  ok: true;
  registered: boolean;
  marked: boolean;
  usable: boolean;
  state: DiskState;
  disk?: DiskWord;
  message?: string;
  /** Whether this is the disk the backup team brings to this editor's desk next */
  current_for_me?: boolean;
  /** Whether the editor has a disk at all: with none, the first one plugged in is theirs */
  has_current?: boolean;
  /** The disk is due to be read back before anything more goes on it */
  verify_due?: boolean;
  plan?: Plan;
};

/** `offline`: the server could not be asked; `not_waiting`: no disk here is waiting for a code */
export type BindRefused = { ok: false; error: 'code_unknown' | 'disk_already_marked' | 'disk_known' | 'disk_retired' | 'offline' | 'not_waiting'; message: string };
export type BindAnswer = Seen | BindRefused;

export type ChecklistCopy = { media_id: string; path: string; sha256: string; bytes: number; editor_id: number };
export type ReadState = 'ok' | 'missing' | 'mismatch' | 'unreadable';

export type EndReason = 'finished' | 'disk_removed' | 'stopped' | 'disk_full';

export type RunNumbers = { planned: number; copied: number; failed: number; skipped: number; bytes: number };

/** A run as it stands, for the window */
export type RunWord = RunNumbers & { percent: number };

export type LastRun = RunNumbers & { reason: EndReason; message: string | null };

/** What the window shows of the backup disk at this desk */
export type BackupView = {
  /** `none`: no backup disk is plugged in; `offline`: one is, and the server has not said which */
  state: 'none' | DiskState | 'offline';
  disk: { id: number | null; label: string | null };
  /** The server's word on a disk that cannot be used now */
  message: string | null;
  online: boolean;
  /** A disk in service that is not the one the team brings to this desk: it waits for the person's word */
  askToStart: boolean;
  /** What there is to go on the disk, as the server said when it was asked: how many clips, and how many bytes */
  plan: { to_copy: number; bytes: number } | null;
  run: RunWord | null;
  /** The last run since the disk was plugged in, once it ended */
  last: LastRun | null;
  /** A read-back under way */
  reading: { done: number; total: number; wrong: number } | null;
};
