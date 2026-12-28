// Cleaning this computer after a meeting closes (docs/upgrade/04-editor-agent.md, section 17):
// what the server says and what the computer answers. The server decides what may be cleaned
// and when, from its records; the computer moves the copy to its trash, purges it there when
// its days are over, and puts it back when the server says the clip is no longer safe elsewhere.

/** Why a copy is cleaned: the meeting closed and the clip is safe elsewhere; nobody kept it; a removal asked for it (6.5) */
export type Why = 'closed' | 'unkept' | 'removed';

export type PlanMeeting = {
  id: number;
  code: string;
  name: string;
  closed_at: string | null;
  /** When the copies of this meeting may go to the trash; null while its cleanup is held */
  trash_from: string | null;
  purge_after_days: number;
  held: boolean;
};

/** A copy the server named, as this computer knows it: by the clip's id, with where the server believes it is */
export type PlanItem = {
  media_id: string;
  copy_id?: number;
  event_id?: number;
  clip_tag?: string | null;
  filename?: string | null;
  /** Where the copy is on the computer, as the server was last told */
  path?: string | null;
  /** Where the copy is in the trash, as the computer said */
  trash_path?: string | null;
  bytes?: number;
  why?: Why;
  /** A removal's copy (6.5) does not wait in the trash for its days: purged in the same breath as it is trashed */
  purge_at_once?: boolean;
};

export type Plan = {
  enabled: boolean;
  /** The folder under the working folder where the copies go, which the computer keeps */
  trash_folder: string;
  meetings: PlanMeeting[];
  trash: PlanItem[];
  purge: PlanItem[];
  put_back: PlanItem[];
};

export type ReportAction = 'trashed' | 'purged' | 'put_back' | 'missing' | 'failed';

export type ReportItem = {
  media_id: string;
  action: ReportAction;
  trash_path?: string;
  path?: string;
  error?: string;
};

/** The server's word on each item: it stands, or what to do instead */
export type Answer = {
  answered: Array<{ media_id: string | null; action: string; ok: boolean; state?: string; error?: string; trash_path?: string | null; path?: string | null; purge_at?: string }>;
  trashed: number;
  purged: number;
  put_back: number;
  missing: number;
  failed: number;
};

/** What this computer shows of its cleanup: the counts are its own, from what it keeps of its clips */
export type CleanupView = {
  running: boolean;
  /** Copies in the computer's trash, each of which can still be put back */
  inTrash: number;
  inTrashBytes: number;
  /** Copies purged from the trash for good */
  purged: number;
  purgedBytes: number;
  /** When the earliest copy in the trash is purged, as the server's plan said; null until it has */
  nextPurgeIso: string | null;
  /** When the copies still on the computer of a closed meeting go to the trash, as the plan said; null until it has */
  nextTrashIso: string | null;
  /** Copies that could not be moved, purged or put back at the last try, and what went wrong */
  failed: number;
  lastError: string | null;
  lastRunIso: string | null;
  /** The trash folder under the working folder; null until there is a working folder */
  trashFolder: string | null;
};
