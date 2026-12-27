// What the first run's channels answer, as core/device/onboarding.ts shapes them. Written out
// here because the window does not read the main process's modules; the two are kept alike by
// the tests of each side (core/__tests__/onboarding.test.ts, onboarding/__tests__).

export type ServerProblem =
  | 'empty' | 'no-host' | 'not-https' | 'has-credentials' | 'has-path'
  | 'unreachable' | 'no-certificate' | 'authority-missing' | 'authority-not-issued' | 'changed';

/** What is wrong with what was typed, as against what was found at the server */
export const ADDRESS_PROBLEMS: ServerProblem[] = ['empty', 'no-host', 'not-https', 'has-credentials', 'has-path'];

export type TrustResult = { ok: true } | { ok: false; reason: ServerProblem };

export type ServerCheck =
  | { ok: true; kind: 'system-trusted' }
  | { ok: true; kind: 'pinned'; fingerprint: string; validTo: string }
  | { ok: false; reason: ServerProblem };

export type SignInResult =
  | { ok: true; user: { name: string; email: string }; expiresAtIso: string }
  | { ok: false; reason: 'credentials' | 'waiting' | RefusalReason; message: string };

export type FolderProblem = 'missing' | 'not-local' | 'no-room';
export type FolderWarning = 'hard-disk' | 'not-encrypted';
export type RefusalReason = 'not-signed-in' | 'unreachable' | 'identity' | 'server';

// The reasons in the order they are thought of; the window has words for each (messages/en.ts),
// and a test holds that true
export const SERVER_PROBLEMS: ServerProblem[] = [...ADDRESS_PROBLEMS, 'unreachable', 'no-certificate', 'authority-missing', 'authority-not-issued', 'changed'];
export const FOLDER_PROBLEMS: FolderProblem[] = ['missing', 'not-local', 'no-room'];
export const FOLDER_WARNINGS: FolderWarning[] = ['hard-disk', 'not-encrypted'];

export type FolderReport = {
  folder: string;
  exists: boolean;
  freeGb: number | null;
  diskType: 'ssd' | 'hdd' | 'unknown';
  encryption: 'on' | 'off' | 'unknown';
  problems: FolderProblem[];
  warnings: FolderWarning[];
  ok: boolean;
};

export type Enrolment =
  | { state: 'approved'; agentId: string }
  | { state: 'pending'; agentId: string }
  | { state: 'revoked'; agentId: string | null }
  | { state: 'owned-by-another' }
  | { state: 'refused'; reason: RefusalReason; message: string };

export type Defaults = {
  serverUrl: string;
  serverAlreadyChosen: boolean;
  workingFolder: string;
  computerName: string;
  platform: 'windows' | 'macos' | 'linux';
  appVersion: string;
  startAtLogin: boolean;
  /** The room a working folder must have, in GB */
  neededFreeGb: number;
};

/** How often the fifth screen asks whether this computer was let in (04, section 3) */
export const APPROVAL_INTERVAL_MS = 10_000;
