// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IssuesPage } from '../IssuesPage';

afterEach(() => {
  cleanup();
  delete window.gate1;
});

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const open = { id: 'issue-1', createdAtIso: ago(4 * 60_000), severity: 'warning', code: 'INGEST_FILE_FAILED', message: 'FILE0008.MP4 on SD-014 could not be copied (copy_failed: EIO)', data: { cardId: 31, mediaId: 'MED-7', path: 'DCIM/100MEDIA/FILE0008.MP4', reason: 'copy_failed', error: 'EIO' }, acknowledged: false };
const reported = { id: 'issue-2', createdAtIso: ago(40 * 60_000), severity: 'warning', code: 'SHAKY', message: 'Shaky or unusable [Clip: A001_C003_0101AB] — the camera was knocked at the start', data: { clipName: 'A001_C003_0101AB', notes: 'the camera was knocked at the start' }, acknowledged: false };
const reviewed = { id: 'issue-3', createdAtIso: ago(26 * HOUR), severity: 'error', code: 'VIDEO_CORRUPT', message: 'The video is corrupt or will not play [Clip: A001_C002_0112AB]', data: { clipName: 'A001_C002_0112AB' }, acknowledged: true, acknowledgedAtIso: ago(20 * HOUR) };

/** The main process as Issues talks to it, remembering what it was asked */
function bridge(issues: unknown[] = [open, reported, reviewed]) {
  const asked = { acks: [] as string[], reports: [] as Array<Record<string, unknown>>, toasts: [] as Array<{ kind: string; title: string }> };
  let list = issues;

  window.gate1 = {
    issues: {
      list: vi.fn(async () => list),
      ack: vi.fn(async ({ id }: { id: string }) => { asked.acks.push(id); list = list.map((issue: any) => (issue.id === id ? { ...issue, acknowledged: true, acknowledgedAtIso: new Date().toISOString() } : issue)); return true; }),
      clear: vi.fn(async () => ({ ok: true })),
      report: vi.fn(async (payload: Record<string, unknown>) => { asked.reports.push(payload); return { ok: true }; }),
      onUpdated: () => () => undefined,
    },
    ui: { toast: vi.fn(async (payload: { kind: string; title: string }) => { asked.toasts.push(payload); return { ok: true }; }) },
  } as any;

  return { asked };
}

describe('Issues', () => {
  it('lists what is waiting first, in the window’s words, with what Gate 1 found marked as such', async () => {
    bridge();

    render(<IssuesPage />);

    const waiting = (await screen.findByText('2 issues are waiting')).closest('section');
    const rows = within(waiting as HTMLElement).getAllByRole('listitem');

    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('INGEST_FILE_FAILED');
    expect(rows[0]).toHaveTextContent('Found while copying');
    expect(rows[0]).toHaveTextContent('FILE0008.MP4 on SD-014 could not be copied');
    expect(rows[1]).toHaveTextContent('Shaky or unusable');
    expect(rows[1]).toHaveTextContent('A001_C003_0101AB');
    // A report's own words are its notes: its kind and clip are already on the row
    expect(rows[1]).toHaveTextContent('“the camera was knocked at the start”');
    expect(rows[1]).not.toHaveTextContent('[Clip:');
    expect(rows[2]).toHaveTextContent('The video is corrupt or will not play');
    expect(rows[2]).toHaveTextContent(/Reviewed \d{1,2} \w{3}, \d{2}:\d{2}/);
    expect(within(rows[2]).queryByRole('button')).not.toBeInTheDocument();
  });

  it('marks an issue as reviewed, and says so when that could not be done', async () => {
    const { asked } = bridge([open]);

    render(<IssuesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as reviewed' }));

    await waitFor(() => expect(asked.acks).toEqual(['issue-1']));
    expect(await screen.findByText(/Reviewed/)).toBeInTheDocument();

    cleanup();
    window.gate1!.issues!.ack = vi.fn(async () => false);
    window.gate1!.issues!.list = vi.fn(async () => [reported]);
    render(<IssuesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as reviewed' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That could not be marked as reviewed. Try again.');
  });

  it('a report needs what is wrong, and words for "something else"; then it is sent with the clip and its notes', async () => {
    const { asked } = bridge([]);

    render(<IssuesPage uiState={{ context: { currentClip: 'A001_C003_0101AB', currentClipPath: 'D:/DCIM/A001_C003_0101AB.MP4' } }} />);

    expect(await screen.findByText('Nothing is waiting')).toBeInTheDocument();
    expect(screen.getByLabelText('Clip name')).toHaveValue('A001_C003_0101AB');
    expect(screen.getByText('Filled in from the clip that is open')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose what is wrong with the clip.');

    fireEvent.click(screen.getByRole('button', { name: 'Something else' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Say what is wrong, in a few words.');

    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: ' The sound drops out ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));

    await waitFor(() => expect(asked.reports).toHaveLength(1));
    expect(asked.reports[0]).toMatchObject({ severity: 'warning', code: 'OTHER', data: { clipName: 'A001_C003_0101AB', clipPath: 'D:/DCIM/A001_C003_0101AB.MP4', notes: 'The sound drops out' } });
    expect(asked.reports[0].message).toBe('Something else [Clip: A001_C003_0101AB] — The sound drops out');
    expect(asked.toasts).toEqual([{ kind: 'success', title: 'Report sent. It is kept for the quality review.' }]);
    expect(screen.getByRole('button', { name: 'Something else' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a report that could not be saved is said, and the form keeps what was written', async () => {
    const { asked } = bridge([]);

    window.gate1!.issues!.report = vi.fn(async () => { throw new Error('disk full'); });
    render(<IssuesPage />);
    await screen.findByText('Nothing is waiting');

    fireEvent.click(screen.getByRole('button', { name: 'No audio, or bad audio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));

    await waitFor(() => expect(asked.toasts).toEqual([{ kind: 'error', title: 'The report could not be saved. Try again.' }]));
    expect(screen.getByRole('button', { name: 'No audio, or bad audio' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the issues could not be read: said so', async () => {
    bridge();
    window.gate1!.issues!.list = vi.fn(async () => { throw new Error('EACCES'); });

    render(<IssuesPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The issues could not be read. Try again in a moment.');
  });
});
