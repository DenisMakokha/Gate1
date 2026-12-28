// What the agent says to the server about a backup disk, and what it hears (03, the backup
// disks): each call is a pure reading of the answer, and a refusal comes back as it came, so the
// caller reads it. The marker file on the disk is here too: it is how any computer knows the disk.
import { promises as fs } from 'fs';
import path from 'path';
import type { Drive } from '../drives';
import { refusal } from '../refusal';
import type { BindAnswer, BindRefused, ChecklistCopy, DiskFacts, EndReason, ReadState, RunNumbers, Seen } from './types';

export type BackupApi = { request(params: { method: 'GET' | 'POST'; url: string; data?: unknown }): Promise<unknown> };

/** The folder on a backup disk that is Gate 1's, and the file in it that names the disk */
export const ROOT_FOLDER = 'Gate 1';
export const MARKER_NAME = 'disk.json';

export type Marker = { gate1: 1; token: string; label?: string };

/** What the computer sees of a disk, as the server is asked about it */
export function factsOf(drive: Drive): DiskFacts {
  const key = drive.id.split(':')[0] ?? '';

  return {
    hardware_id: drive.id,
    fs_uuid: key || null,
    label: drive.label,
    capacity_bytes: drive.sizeBytes,
    free_bytes: drive.freeBytes,
    filesystem: drive.fileSystem,
  };
}

export async function readMarker(mountPoint: string): Promise<Marker | null> {
  try {
    const found = JSON.parse(await fs.readFile(path.join(mountPoint, ROOT_FOLDER, MARKER_NAME), 'utf8')) as Partial<Marker> | null;

    return typeof found?.token === 'string' && found.token.length > 0 ? { gate1: 1, token: found.token, label: typeof found.label === 'string' ? found.label : undefined } : null;
  } catch {
    return null;
  }
}

/** Written whole under another name and then given its own, so a disk pulled out meanwhile has either the old one or the new */
export async function writeMarker(mountPoint: string, marker: Marker): Promise<void> {
  const folder = path.join(mountPoint, ROOT_FOLDER);
  const file = path.join(folder, MARKER_NAME);

  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(`${file}.part`, JSON.stringify(marker, null, 2), 'utf8');
  await fs.rename(`${file}.part`, file);
}

const refusedCodes: BindRefused['error'][] = ['code_unknown', 'disk_already_marked', 'disk_known', 'disk_retired'];

export async function seeDisk(api: BackupApi, token: string | null, facts: DiskFacts): Promise<Seen> {
  const answer = await api.request({ method: 'POST', url: '/agent/backup/disk/seen', data: { ...(token ? { token } : {}), ...facts } });

  return answer as Seen;
}

/** The first desk a disk is plugged into marks it with the code a backup lead has. Throws what the server threw; a refusal is read by the caller. */
export async function bindDisk(api: BackupApi, code: string, facts: DiskFacts): Promise<BindAnswer> {
  const word = code.trim().toUpperCase();

  try {
    return (await api.request({ method: 'POST', url: '/agent/backup/disk/bind', data: { code: word, ...facts } })) as Seen;
  } catch (error) {
    const said = refusal(error);

    if (said && refusedCodes.includes(said.body.error)) {
      return { ok: false, error: said.body.error, message: String(said.body.message ?? 'The server would not take that code.') };
    }

    throw error;
  }
}

export async function planOf(api: BackupApi, driveId: number): Promise<Seen['plan'] & { current_for_me?: boolean }> {
  const answer = await api.request({ method: 'GET', url: `/agent/backup/disk/${driveId}/plan` }) as Record<string, unknown>;

  return answer as Seen['plan'] & { current_for_me?: boolean };
}

export async function startRun(api: BackupApi, driveId: number, planned: number, triggered: 'plug' | 'manual'): Promise<{ id: number }> {
  const answer = await api.request({ method: 'POST', url: '/agent/backup/runs', data: { drive_id: driveId, planned, triggered } }) as { run: { id: number } };

  return answer.run;
}

/** The numbers as the computer counts them; the server does not need them to count, so a call that does not arrive is nothing */
export async function tellProgress(api: BackupApi, runId: number, numbers: RunNumbers): Promise<void> {
  try {
    await api.request({ method: 'POST', url: `/agent/backup/runs/${runId}/progress`, data: numbers });
  } catch {
    // Said again with the next file, and at the end
  }
}

export async function readChecklist(api: BackupApi, driveId: number): Promise<ChecklistCopy[]> {
  const answer = await api.request({ method: 'GET', url: `/agent/backup/disk/${driveId}/checklist` }) as { copies: ChecklistCopy[] };

  return Array.isArray(answer.copies) ? answer.copies : [];
}

export async function sayReadBack(api: BackupApi, driveId: number, results: Array<{ media_id: string; state: ReadState }>): Promise<{ problems: number }> {
  const answer = await api.request({ method: 'POST', url: `/agent/backup/disk/${driveId}/checked`, data: { results } }) as { problems?: number };

  return { problems: Number(answer.problems ?? 0) };
}

export type Report = { endpoint: string; payload: Record<string, unknown> };

/** What the computer wrote on the disk, each file with the hash of what it wrote: it goes through the report line, in order, waiting for the server */
export function copiesReport(driveId: number, runId: number, items: Array<{ media_id: string; sha256: string; bytes: number; path: string }>): Report {
  return { endpoint: '/agent/backup/replicas', payload: { drive_id: driveId, run_id: runId, items } };
}

export function endReport(runId: number, reason: EndReason, numbers: RunNumbers, failure: string | null): Report {
  return { endpoint: `/agent/backup/runs/${runId}/end`, payload: { reason, ...numbers, ...(failure ? { failure } : {}) } };
}
