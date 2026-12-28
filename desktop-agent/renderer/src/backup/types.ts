// What the window knows of the backup disk at this desk (04, section 16): the shapes of
// core/backup/types.ts as the preload brings them.

export type DiskState = 'unknown' | 'unmarked' | 'in_service' | 'lost' | 'needs_check' | 'retired';

export type EndReason = 'finished' | 'disk_removed' | 'stopped' | 'disk_full';

export type RunNumbers = { planned: number; copied: number; failed: number; skipped: number; bytes: number };

export type RunWord = RunNumbers & { percent: number };

export type LastRun = RunNumbers & { reason: EndReason; message: string | null };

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

export type BindAnswer =
  | { ok: true; state: DiskState; disk: { id: number; label: string } }
  | { ok: false; error: 'code_unknown' | 'disk_already_marked' | 'disk_known' | 'disk_retired' | 'offline' | 'not_waiting'; message: string };
