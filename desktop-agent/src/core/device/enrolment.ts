import type { AxiosError } from 'axios';
import type { ApiClient } from '../apiClient';
import { isIdentityFailure } from '../config/certificatePin';

// This computer joining its server (03, section 2; 04, section 3, the fifth screen).

export type DeviceDescription = {
  /** Stable for this computer; the only field the server requires */
  deviceId: string;
  deviceName: string;
  os: 'windows' | 'macos' | 'linux';
  osVersion: string;
  appVersion: string;
  workingRoot?: string;
  diskType?: 'ssd' | 'hdd' | 'unknown';
  encryptionEnabled?: boolean;
  deviceType?: 'editor' | 'backup_station';
  /** The authority this computer trusts, as its fingerprint: kept with the device by the server */
  pinnedCaFp?: string;
};

export type Enrolment =
  | { state: 'approved'; agentId: string }
  | { state: 'pending'; agentId: string }
  | { state: 'revoked'; agentId: string | null }
  | { state: 'owned-by-another' }
  | { state: 'refused'; reason: 'not-signed-in' | 'unreachable' | 'identity' | 'server'; message: string };

/**
 * The description in the server's own names (03, section 2). The server validates `device_id` and
 * its kind; until 31 December 2026 the agent sent its own camelCase names, so the one field the
 * server requires never arrived and no computer could join any server. The rehearsal on the server
 * wrote the names by hand and never saw it; a real computer on the venue's network showed it.
 * Nothing is sent that is not set: the server keeps what it was told about a disk that is not looked at.
 */
export function enrolmentBody(device: DeviceDescription): Record<string, unknown> {
  const body: Record<string, unknown> = {
    device_id: device.deviceId,
    device_name: device.deviceName,
    os: device.os,
    os_version: device.osVersion,
    app_version: device.appVersion,
  };

  if (device.workingRoot !== undefined) body.working_root = device.workingRoot;
  if (device.diskType !== undefined) body.disk_type = device.diskType;
  if (device.encryptionEnabled !== undefined) body.encryption_enabled = device.encryptionEnabled;
  if (device.deviceType !== undefined) body.device_type = device.deviceType;
  if (device.pinnedCaFp !== undefined) body.pinned_ca_fp = device.pinnedCaFp;

  return body;
}

/**
 * Registers the device, or finds it again. The server answers `approved` or `pending` for a
 * device that joins or is known, 409 for a device that belongs to someone else, 403 for one an
 * administrator has withdrawn. Everything else is a refusal with its reason.
 */
export async function enrol(api: ApiClient, device: DeviceDescription): Promise<Enrolment> {
  try {
    const answer = await api.enrolDevice(enrolmentBody(device));
    const state = answer?.enrollment_state;

    if (state === 'approved' || state === 'pending') {
      return { state, agentId: String(answer.agent_id ?? '') };
    }

    return { state: 'refused', reason: 'server', message: 'The server did not say whether this computer may join.' };
  } catch (error) {
    const failure = error as AxiosError;
    const status = failure?.response?.status;
    const body = failure?.response?.data as { error?: string; agent_id?: string; message?: string } | undefined;

    if (status === 409 && body?.error === 'device_owned_by_other_user') return { state: 'owned-by-another' };
    if (status === 403 && body?.error === 'device_revoked') return { state: 'revoked', agentId: body.agent_id ?? null };
    if (status === 401) return { state: 'refused', reason: 'not-signed-in', message: body?.message ?? 'Sign in first.' };
    if (status === 403) return { state: 'refused', reason: 'server', message: body?.message ?? 'The server refused this computer.' };

    if (!status) {
      if (isIdentityFailure(failure)) return { state: 'refused', reason: 'identity', message: failure.message };

      return { state: 'refused', reason: 'unreachable', message: failure?.message ?? 'The server could not be reached.' };
    }

    return { state: 'refused', reason: 'server', message: body?.message ?? failure?.message ?? 'The server did not answer as it should.' };
  }
}

/**
 * While the device waits for an administrator: asks again until the answer changes or the
 * person gives up. Asking again is the same call: a device is approved when it enrols again
 * after the setting is turned on.
 */
export async function waitForApproval(
  ask: () => Promise<Enrolment>,
  { intervalMs = 10_000, signal, sleep }: { intervalMs?: number; signal?: AbortSignal; sleep?: (ms: number) => Promise<void> },
): Promise<Enrolment> {
  const pause = sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (;;) {
    const answer = await ask();

    if (answer.state !== 'pending') return answer;
    if (signal?.aborted) return { state: 'refused', reason: 'server', message: 'Stopped waiting.' };

    await pause(intervalMs);
  }
}
