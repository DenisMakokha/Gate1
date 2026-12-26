import { describe, expect, it } from 'vitest';
import { summarizeBatchSync } from '../mediaSync';

// The server answers with counts and one result per file, in the order sent.
describe('summarizeBatchSync', () => {
  const answer = {
    synced: 2,
    warnings: 1,
    errors: 2,
    duplicates: 1,
    results: [
      { filename: 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', status: 'synced', recorded: true },
      { filename: 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4', status: 'duplicate', recorded: true },
      { filename: 'MARY WANJIKU_34_ASTHMA_NAIROBI.mp4', status: 'warning', recorded: true },
      { filename: 'FILE0001.MP4', status: 'error', recorded: true },
      { filename: 'JOHN_61_FLU_KISUMU.mp4', status: 'error', recorded: false, message: 'The file record is incomplete or invalid.' },
      { filename: 'BAD.mp4', status: 'error', recorded: false, message: 'The file could not be recorded.' },
    ],
  };

  it('counts the files the server has on record', () => {
    expect(summarizeBatchSync(answer).saved).toBe(4);
  });

  it('lists the files on record whose name needs attention', () => {
    expect(summarizeBatchSync(answer).flagged).toEqual([
      'MARY WANJIKU_34_ASTHMA_NAIROBI.mp4',
      'FILE0001.MP4',
    ]);
  });

  it('lists the files nobody can see, with the reason', () => {
    expect(summarizeBatchSync(answer).notRecorded).toEqual([
      { filename: 'JOHN_61_FLU_KISUMU.mp4', message: 'The file record is incomplete or invalid.' },
      { filename: 'BAD.mp4', message: 'The file could not be recorded.' },
    ]);
  });

  it('counts recordings the server already had', () => {
    expect(summarizeBatchSync(answer).duplicates).toBe(1);
  });

  it('reads an answer from a server without per-file results', () => {
    const outcome = summarizeBatchSync({ synced: 5, warnings: 1, errors: 0, duplicates: 2 });

    expect(outcome).toEqual({ saved: 6, duplicates: 2, flagged: [], notRecorded: [] });
  });

  it('does not fail on an empty or malformed answer', () => {
    const outcome = summarizeBatchSync(null);

    expect(outcome).toEqual({ saved: 0, duplicates: 0, flagged: [], notRecorded: [] });
    expect(summarizeBatchSync({ results: 'nope' }).saved).toBe(0);
  });
});
