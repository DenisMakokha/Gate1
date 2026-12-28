// What the computer asks the server about cleaning it, and what it says of each copy (03, the
// cleanup; 04, section 17): each call is a plain reading of the answer, and a refusal or a
// server that cannot be reached comes back as it came, so the caller reads it.
import type { Answer, Plan, ReportItem } from './types';

export type CleanupApi = { request(params: { method: 'GET' | 'POST'; url: string; data?: unknown }): Promise<unknown> };

export async function planOf(api: CleanupApi): Promise<Plan> {
  const answer = await api.request({ method: 'GET', url: '/agent/cleanup/plan' });

  return normalize(answer as Partial<Plan>);
}

/** What the server said of each copy: anything missing in its answer reads as nothing, never as a crash */
export function normalize(answer: Partial<Plan>): Plan {
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

  return {
    enabled: answer.enabled === true,
    trash_folder: typeof answer.trash_folder === 'string' && answer.trash_folder !== '' ? answer.trash_folder : 'Gate 1 Trash',
    meetings: list(answer.meetings),
    trash: list(answer.trash),
    purge: list(answer.purge),
    put_back: list(answer.put_back),
  };
}

/** Throws what the server threw. The answer says of each item whether it stands. */
export async function reportOf(api: CleanupApi, items: ReportItem[]): Promise<Answer> {
  const answer = (await api.request({ method: 'POST', url: '/agent/cleanup/report', data: { items } })) as Partial<Answer>;

  return {
    answered: Array.isArray(answer.answered) ? answer.answered : [],
    trashed: Number(answer.trashed ?? 0),
    purged: Number(answer.purged ?? 0),
    put_back: Number(answer.put_back ?? 0),
    missing: Number(answer.missing ?? 0),
    failed: Number(answer.failed ?? 0),
  };
}
