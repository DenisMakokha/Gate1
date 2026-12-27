import { mkdir } from 'fs/promises';
import type { AxiosError } from 'axios';
import type { ApiClient } from '../apiClient';
import { inspectServerIdentity, isIdentityFailure, pinnedAgent } from '../config/certificatePin';
import type { CertificatePin } from '../config/serverConfig';
import { apiUrlFor, normalizeServerUrl } from '../config/serverConfig';
import type { Gate1Config } from '../store';
import { computerName, platformName, systemVersion, type Platform } from './deviceInfo';
import { enrol, type DeviceDescription, type Enrolment } from './enrolment';
import { NEEDED_FREE_GB, defaultWorkingFolder, inspectWorkingFolder, type Run, type WorkingFolderReport } from './workingFolder';

// The first run (04, section 3): five screens, each with its check before the next. The work of
// each is here, given what it needs, so that it is tried whole; main.ts only answers the window.

export type Settings = { get(): Gate1Config; set(config: Gate1Config): void };

export type OnboardingDeps = {
  api: ApiClient;
  settings: Settings;
  deviceId: () => string;
  appVersion: string;
  platform: NodeJS.Platform;
  home: string;
  /** The version people know the system by, where it differs from the kernel's */
  productVersion?: string | null;
  run: Run;
  /** How a server is read before it is trusted; the real one unless a test stands in */
  inspect?: typeof inspectServerIdentity;
};

export type Defaults = {
  /** What the address field starts with: the venue's server, or the one this install already chose */
  serverUrl: string;
  serverAlreadyChosen: boolean;
  workingFolder: string;
  computerName: string;
  platform: Platform;
  appVersion: string;
  /** On unless the person switched it off */
  startAtLogin: boolean;
  /** The room a working folder must have, so that the screen can say so in its own words */
  neededFreeGb: number;
};

/** What the first screen is filled with. */
export function onboardingDefaults(deps: OnboardingDeps): Defaults {
  const config = deps.settings.get();

  return {
    serverUrl: config.serverUrl ?? 'https://gate1.local',
    serverAlreadyChosen: Boolean(config.serverUrl),
    workingFolder: config.workingRoot ?? defaultWorkingFolder(deps.platform, deps.home),
    computerName: computerName(),
    platform: platformName(deps.platform),
    appVersion: deps.appVersion,
    startAtLogin: config.autoStart !== false,
    neededFreeGb: NEEDED_FREE_GB,
  };
}

export type ServerCheck =
  | { ok: true; kind: 'system-trusted' }
  | { ok: true; kind: 'pinned'; fingerprint: string; validTo: string }
  | { ok: false; reason: 'empty' | 'no-host' | 'not-https' | 'has-credentials' | 'has-path' | 'unreachable' | 'no-certificate' | 'authority-missing' | 'authority-not-issued' };

/** The second screen's check: that the address is an address, and what the server presents there. */
export async function checkServer(deps: OnboardingDeps, typed: string): Promise<ServerCheck> {
  const address = normalizeServerUrl(typed);

  if (!address.ok) return { ok: false, reason: address.reason };

  const identity = await (deps.inspect ?? inspectServerIdentity)(address.url);

  if (!identity.ok) return { ok: false, reason: identity.reason };

  return identity.kind === 'system-trusted'
    ? { ok: true, kind: 'system-trusted' }
    : { ok: true, kind: 'pinned', fingerprint: identity.fingerprint, validTo: identity.validTo };
}

export type TrustResult = { ok: true } | { ok: false; reason: 'changed' | 'unreachable' | Exclude<ServerCheck, { ok: true }>['reason'] };

/**
 * The person's "Trust this server": from here every connection to that server goes through the
 * authority they were shown, and nothing is saved until the server has answered through it.
 * The server is read once more, and refused if the authority changed in between.
 */
export async function trustServer(deps: OnboardingDeps, { serverUrl, fingerprint }: { serverUrl: string; fingerprint: string | null }): Promise<TrustResult> {
  const address = normalizeServerUrl(serverUrl);

  if (!address.ok) return { ok: false, reason: address.reason };

  const identity = await (deps.inspect ?? inspectServerIdentity)(address.url);

  if (!identity.ok) return { ok: false, reason: identity.reason };

  let pin: CertificatePin | undefined;

  if (identity.kind === 'pinned') {
    if (identity.fingerprint !== fingerprint) return { ok: false, reason: 'changed' };

    pin = { caPem: identity.caPem, fingerprint: identity.fingerprint, trustedAtIso: new Date().toISOString() };
  }

  deps.api.setServer(apiUrlFor(address.url), pin ? pinnedAgent(pin.caPem) : undefined);

  if (!(await deps.api.ping()).online) return { ok: false, reason: 'unreachable' };

  deps.settings.set({ ...deps.settings.get(), serverUrl: address.url, certificate: pin });

  return { ok: true };
}

/** The fourth screen's check. */
export async function inspectFolder(deps: OnboardingDeps, folder: string): Promise<WorkingFolderReport> {
  return inspectWorkingFolder({ folder, platform: deps.platform, run: deps.run });
}

export type Session = { token: string; expiresAtMs: number; lifetimeMs: number };

export type SignInResult =
  | { ok: true; user: { name: string; email: string }; expiresAtIso: string }
  | { ok: false; reason: 'credentials' | 'waiting' | 'identity' | 'unreachable' | 'server'; message: string };

/**
 * The third screen: the sign-in, kept by the caller with the system's own safe storage. When the
 * server said why in its own words (an account waiting for approval, or switched off), those
 * words come back: they say what to do.
 */
export async function signIn(
  deps: OnboardingDeps,
  { email, password, keepSession }: { email: string; password: string; keepSession: (session: Session) => Promise<void> },
): Promise<SignInResult> {
  try {
    const answer = await deps.api.login(email.trim(), password);
    const lifetimeMs = answer.authorization.expires_in * 1000;
    const expiresAtMs = Date.now() + lifetimeMs;

    await keepSession({ token: answer.authorization.token, expiresAtMs, lifetimeMs });

    return { ok: true, user: { name: answer.user.name, email: answer.user.email }, expiresAtIso: new Date(expiresAtMs).toISOString() };
  } catch (error) {
    const failure = error as AxiosError<{ message?: string; errors?: { email?: string[] } }>;
    const status = failure?.response?.status;
    const sentence = failure?.response?.data?.errors?.email?.[0] || failure?.response?.data?.message || failure?.message || '';

    if (status === 401 || (status === 422 && /credentials/i.test(sentence))) return { ok: false, reason: 'credentials', message: '' };
    if (status === 403 || status === 422) return { ok: false, reason: 'waiting', message: sentence };
    if (!status) return { ok: false, reason: isIdentityFailure(failure) ? 'identity' : 'unreachable', message: sentence };

    return { ok: false, reason: 'server', message: sentence };
  }
}

/** The folder of the fourth screen made, then looked at like any other. Throws when it could not be made. */
export async function createFolder(deps: OnboardingDeps, folder: string): Promise<WorkingFolderReport> {
  await mkdir(folder, { recursive: true });

  return inspectFolder(deps, folder);
}

/** This computer as it asks to join, with what was found about its disk. */
function describeDevice(deps: OnboardingDeps, { name, workingFolder, folder }: { name: string; workingFolder: string; folder: WorkingFolderReport }): DeviceDescription {
  return {
    deviceId: deps.deviceId(),
    deviceName: name || computerName(),
    os: platformName(deps.platform),
    osVersion: systemVersion(deps.platform, undefined, deps.productVersion),
    appVersion: deps.appVersion,
    workingRoot: workingFolder,
    diskType: folder.diskType,
    encryptionEnabled: folder.encryption === 'unknown' ? undefined : folder.encryption === 'on',
    pinnedCaFp: deps.settings.get().certificate?.fingerprint,
  };
}

export type JoinResult = { folder: WorkingFolderReport; enrolment: Enrolment; device: DeviceDescription };


/**
 * The fifth screen: the folder and the login item are remembered, and this computer joins the
 * server with what was found about it. The server keeps the disk's kind and encryption with
 * the device, so that administrators see them.
 */
export async function joinServer(
  deps: OnboardingDeps,
  { name, startAtLogin, workingFolder, applyAutoStart }: { name: string; startAtLogin: boolean; workingFolder: string; applyAutoStart: (enabled: boolean) => Promise<unknown> },
): Promise<JoinResult> {
  const folder = await inspectFolder(deps, workingFolder);

  deps.settings.set({ ...deps.settings.get(), workingRoot: workingFolder, diskFacts: { type: folder.diskType, encryption: folder.encryption }, autoStart: startAtLogin });
  await applyAutoStart(startAtLogin);

  const device = describeDevice(deps, { name, workingFolder, folder });
  const enrolment = await askAgain(deps, device);

  return { folder, enrolment, device };
}

export type FolderChange = { folder: WorkingFolderReport; kept: boolean; said: boolean };

/**
 * The folder for copies changed from Settings (04, section 10). It is looked at as the first run
 * looked at it, and kept only when nothing is the matter with it. The server is told with the
 * device, which is where it keeps the disk's kind and encryption; `said` is false when it could
 * not be, and the folder is kept all the same.
 */
export async function changeWorkingFolder(deps: OnboardingDeps, workingFolder: string, look: typeof createFolder = createFolder): Promise<FolderChange> {
  const folder = await look(deps, workingFolder);

  if (!folder.ok) return { folder, kept: false, said: false };

  deps.settings.set({ ...deps.settings.get(), workingRoot: workingFolder, diskFacts: { type: folder.diskType, encryption: folder.encryption } });
  const enrolment = await askAgain(deps, describeDevice(deps, { name: '', workingFolder, folder }));

  return { folder, kept: true, said: enrolment.state === 'approved' || enrolment.state === 'pending' };
}

/**
 * While an administrator has not said yes: the same request again, which is how a device is
 * approved (core/device/enrolment.ts).
 */
export async function askAgain(deps: OnboardingDeps, device: DeviceDescription): Promise<Enrolment> {
  const enrolment = await enrol(deps.api, device);

  if ((enrolment.state === 'approved' || enrolment.state === 'pending') && enrolment.agentId) {
    deps.api.setDevice(enrolment.agentId);
  }

  return enrolment;
}
