/** What the server answers to one batch of copied files. */
export type BatchSyncResponse = {
  synced?: number;
  warnings?: number;
  errors?: number;
  duplicates?: number;
  results?: Array<{
    filename?: string;
    status?: string;
    recorded?: boolean;
    message?: string;
  }>;
};

export type BatchSyncOutcome = {
  /** Files the server has on record after this batch, flagged ones included. */
  saved: number;
  duplicates: number;
  /** Files on record whose name needs a person's attention. */
  flagged: string[];
  /** Files the server could not record at all; nobody can see these. */
  notRecorded: Array<{ filename: string; message: string }>;
};

/**
 * Reads the server's answer. A server that predates per-file results answers
 * with counts only.
 */
export function summarizeBatchSync(response: unknown): BatchSyncOutcome {
  const answer = (response ?? {}) as BatchSyncResponse;
  const results = Array.isArray(answer.results) ? answer.results : [];

  if (results.length > 0) {
    const isFlagged = (result: { status?: string }) => result.status === 'warning' || result.status === 'error';

    return {
      saved: results.filter((result) => result.recorded !== false).length,
      duplicates: results.filter((result) => result.status === 'duplicate').length,
      flagged: results.filter((result) => result.recorded !== false && isFlagged(result)).map((result) => result.filename ?? ''),
      notRecorded: results
        .filter((result) => result.recorded === false)
        .map((result) => ({ filename: result.filename ?? '', message: result.message ?? '' })),
    };
  }

  return {
    saved: (answer.synced ?? 0) + (answer.warnings ?? 0) + (answer.errors ?? 0),
    duplicates: answer.duplicates ?? 0,
    flagged: [],
    notRecorded: [],
  };
}
