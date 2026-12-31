// What the tagging screen knows (docs/upgrade/04-editor-agent.md, section 7), as the main process
// says it: the shapes of core/tagging, repeated here for the window's types.

export type Field = 'full_name' | 'age' | 'condition' | 'region';

export type Option = { value: string; label: string };

/** The five settings of the form, as a device is told them */
export type TagForm = {
  required: Record<Field | 'consent', boolean>;
  /** What each field is called, and whether the two with lists are typed into (kind typed) or chosen (kind chosen); since 31 December 2026 */
  fields: Record<Field | 'consent', { label: string; kind?: 'typed' | 'chosen' }>;
  conditions: Option[];
  regions: Option[];
  discard_reasons: Option[];
  filename_template: string;
};

/** What the form asks; each with something in it, or not there */
export type TagValues = {
  full_name?: string | number | null;
  age?: string | number | null;
  condition?: string | null;
  region?: string | null;
  consent_status?: string | null;
  consent_note?: string | null;
  notes?: string | null;
  [other: string]: unknown;
};

/** What is wrong with a save, field by field, as the server answers a refused form */
export type FieldErrors = Record<string, string[]>;

/** `untagged`: an administrator kept the clip without a name (05, section 6); it is not waiting for this editor and cannot be named here */
export type ClipStatus = 'undecided' | 'tagged' | 'discarded' | 'failed' | 'untagged';

export type ClipView = {
  mediaId: string;
  clipTag: string | null;
  eventName: string | null;
  cardLabel: string | null;
  status: ClipStatus;
  revision: number;
  /** The values of the latest save, or of the draft when none was saved yet */
  values: TagValues | null;
  /** The values the file's name carries, read by the tag form's template, for a clip not saved yet: the form opens with them, for the editor to confirm (since 31 December 2026) */
  proposed: TagValues | null;
  displayFilename: string | null;
  discard: { reason: string | null; note: string | null } | null;
  storageState: string;
  /** Where the copy is on this computer; null when this computer does not hold it */
  localPath: string | null;
  sizeBytes: number;
  originalFilename: string | null;
  /** Something is typed for this clip that was not saved yet */
  hasDraft: boolean;
  /** The clip was named, and its file on this computer is not under that name (the person renamed it in the folder) */
  needsName: boolean;
};

export type NameFileAnswer = { ok: true; clip: ClipView } | { ok: false; reason: 'unknown' | 'taken'; message: string };

export type Playback =
  | { how: 'window'; container: 'mp4' | 'mov'; video: string; audio: string | null }
  | { how: 'system'; container: string | null; video: string | null; audio: string | null; reason: 'video' | 'audio' | 'container' | 'unreadable' };

export type ListAnswer =
  | { ok: true; clips: ClipView[]; from: 'server' | 'this-computer'; atIso: string }
  | { ok: false; reason: 'unreachable'; message: string };

export type ClipAnswer =
  | { ok: true; clip: ClipView; form: TagForm; draft: TagValues | null; playback: Playback; src: string }
  | { ok: false; reason: 'unknown' | 'unreachable'; message: string };

export type SaveAnswer =
  | { ok: true; clip: ClipView; renamed: 'yes' | 'already' | 'no'; renameProblem?: string }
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
