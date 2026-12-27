import type { ApiClient } from '../apiClient';
import { inspectServerIdentity, pinnedAgent } from '../config/certificatePin';
import type { CertificatePin } from '../config/serverConfig';
import { apiUrlFor, normalizeServerUrl } from '../config/serverConfig';
import type { Gate1Config } from '../store';
import { computerName, platformName, systemVersion, type Platform } from './deviceInfo';
import { enrol, type Enrolment } from './enrolment';
import { defaultWorkingFolder, inspectWorkingFolder, type Run, type WorkingFolderReport } from './workingFolder';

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

export type JoinResult = { folder: WorkingFolderReport; enrolment: Enrolment };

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
  const config = deps.settings.get();

  deps.settings.set({ ...config, workingRoot: workingFolder, autoStart: startAtLogin });
  await applyAutoStart(startAtLogin);

  const enrolment = await enrol(deps.api, {
    deviceId: deps.deviceId(),
    deviceName: name || computerName(),
    os: platformName(deps.platform),
    osVersion: systemVersion(deps.platform, undefined, deps.productVersion),
    appVersion: deps.appVersion,
    workingRoot: workingFolder,
    diskType: folder.diskType,
    encryptionEnabled: folder.encryption === 'unknown' ? undefined : folder.encryption === 'on',
    pinnedCaFp: config.certificate?.fingerprint,
  });

  if ((enrolment.state === 'approved' || enrolment.state === 'pending') && enrolment.agentId) {
    deps.api.setDevice(enrolment.agentId);
  }

  return { folder, enrolment };
}
