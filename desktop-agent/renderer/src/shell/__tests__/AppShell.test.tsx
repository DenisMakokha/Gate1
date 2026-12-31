// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppShell from '../../AppShell';
import type { Defaults } from '../../onboarding/types';
import type { SyncQueueView, SyncState } from '../../sync/types';

afterEach(() => {
  cleanup();
  delete window.gate1;
});

const defaults: Defaults = { serverUrl: 'https://gate1.local', serverAlreadyChosen: true, workingFolder: '/Users/mary/Movies/Gate1', computerName: 'Mary’s MacBook Air', platform: 'macos', appVersion: '3.0.0', startAtLogin: true, neededFreeGb: 100 };

/** This computer as the main process would describe it: set up, signed in and let in unless said otherwise */
function status(over: Record<string, unknown> = {}) {
  return {
    onboarded: true, serverUrl: 'https://gate1.local', autoStart: true, appVersion: '3.0.0', hasToken: true, tokenExpired: false, signedOutReason: null,
    agentId: 'EDT-042', device: { agentId: 'EDT-042', state: 'approved' }, online: true, activeEvent: { id: 7, name: 'Nairobi 2027', fetchedAtIso: null }, ...over,
  };
}

const MB = 1024 ** 2;

const OWN = { ok: true, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, updated_at: '2026-12-28T11:02:12.000000Z', counts: { loaded: 30, renamed: 21, undecided: 9, on_nas: 18, sync_queued: 3, syncing: 0, sync_failed: 0, copy_failed: 0, backlog_bytes: 0 }, card: null, alerts: [], presence: 'online' };
const NUDGE = { id: 11, type: 'nudge', severity: 'info', title: 'A nudge from Leader East', body: 'Card SD-014 is needed at camera 4', created_at: '2026-12-28T11:00:00.000000Z', read_at: null };

/** The queue of clips going to the server, with its clips counted */
function queue(...clips: Array<{ state: SyncState; error?: string | null }>): SyncQueueView {
  const counting = { queued: 0, uploading: 0, stored: 0, failed: 0, waiting: 0, skipped: 0 };
  const shown = clips.map((here, at) => {
    counting[here.state] += 1;

    return { mediaId: `MED-${at}`, name: `MARY__C000${at}.mp4`, clipTag: `C000${at}.MP4`, kept: false, state: here.state, offset: here.state === 'stored' ? 100 * MB : 0, totalBytes: 100 * MB, percent: here.state === 'stored' ? 100 : 0, error: here.error ?? null, position: null };
  });

  return { paused: false, counting, clips: shown, online: true, copy: { underWay: false, hardDisk: false } };
}

/** The main process as the window talks to it, remembering what it was asked */
function bridge(answers: { status?: () => unknown; issues?: unknown[]; sync?: SyncQueueView | null } = {}) {
  const asked = { statuses: 0, logins: [] as Array<{ email: string; password: string }> };
  const heard: Record<string, Array<(payload: unknown) => void>> = {};
  const on = (channel: string) => (handler: (payload: unknown) => void) => { heard[channel] = [...(heard[channel] ?? []), handler]; return () => undefined; };
  const say = (channel: string, payload: unknown) => { for (const handler of heard[channel] ?? []) handler(payload); };
  const nothing = async () => [];
  /** A subscription that can be given up: what every `on…` of the preload returns */
  const still = () => () => undefined;

  window.gate1 = {
    core: { getStatus: vi.fn(async () => { asked.statuses += 1; return answers.status ? answers.status() : status(); }) },
    auth: { login: vi.fn(async (payload: { email: string; password: string }) => { asked.logins.push(payload); return { user: { id: 1, name: 'Mary' } }; }), me: vi.fn(async () => ({})), logout: vi.fn(async () => ({ ok: true })) },
    events: { on: (channel: string, handler: (payload: unknown) => void) => on(channel)(handler) },
    issues: { list: vi.fn(async () => answers.issues ?? []), onUpdated: on('issues:updated'), ack: vi.fn(async () => true), clear: vi.fn(async () => ({ ok: true })), report: vi.fn(async () => ({ ok: true })) },
    ui: { toast: vi.fn(async () => ({ ok: true })) },
    onboarding: { defaults: vi.fn(async () => defaults), approval: vi.fn(async () => ({ state: 'approved', agentId: 'EDT-042' })) },
    settings: { setWorkingFolder: vi.fn(async () => ({ ok: true })), setStartAtLogin: vi.fn(async () => ({ ok: true })), signOut: vi.fn(async () => ({ ok: true })) },
    cards: { list: nothing, seen: async () => null, register: async () => ({ ok: false }), relink: async () => ({ ok: false }), lost: async () => true, releaseCheck: async () => ({ ok: false }), clear: async () => ({ ok: false }), onSeen: still, onGone: still, onNamed: still, onRelinked: still, onUnreadable: still, onNotCard: still, onNotCardGone: still, onClearProgress: still, onCleared: still },
    sync: { status: async () => answers.sync ?? null, retry: vi.fn(async () => true), pause: vi.fn(async () => answers.sync ?? null), resume: vi.fn(async () => answers.sync ?? null), onProgress: on('sync:progress') },
    oversight: { onMe: on('oversight:me') },
    notify: { onNote: on('notify:note'), shown: vi.fn(async () => undefined) },
    ingest: { plan: async () => ({ files: 0, bytes: 0, unreadable: 0, skipped: [], estimateSeconds: null }), status: async () => null, diagnostics: vi.fn(async () => ({ rates: [], workingRoot: '/Users/mary/Movies/Gate1', held: 12, reportsWaiting: 0, appVersion: '3.0.0' })), start: async () => ({ ok: false }), pause: async () => true, resume: async () => ({ ok: false }), cancel: async () => true, onProgress: still, onFileVerified: still, onFileFailed: still, onPaused: still, onResumed: still, onFinished: still, onCancelled: still },
  } as any;

  return { asked, say };
}

describe('the window', () => {
  it('for a computer that is set up, signed in and let in: the server, the meeting, the way around, and Today', async () => {
    bridge({ issues: [{ id: 'a', acknowledged: false }, { id: 'b', acknowledged: true }] });

    render(<AppShell />);

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Today');
    expect(screen.getByText('Server reachable')).toBeInTheDocument();
    expect(screen.getByText('Nairobi 2027', { selector: 'header span' })).toBeInTheDocument();
    expect(screen.getByText('All caught up.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issues, 1 waiting' })).toBeInTheDocument();
  });

  it('a sign-in that ran out: why, the form, and no way around until it is signed in again', async () => {
    let signedIn = false;
    const { asked } = bridge({ status: () => status(signedIn ? {} : { hasToken: false, tokenExpired: null, signedOutReason: 'session-expired' }) });

    render(<AppShell />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Sign in');
    expect(screen.getByText('Your sign-in ran out. Sign in again to go on.')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'mary@gate1.local' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a-secret' } });
    // The server has the sign-in from here on: the window reads this computer again as the form is done
    signedIn = true;
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(asked.logins).toEqual([{ email: 'mary@gate1.local', password: 'a-secret' }]));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Today'));
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
  });

  it('a fresh install goes through the first run, and nothing of the day is shown behind it', async () => {
    bridge({ status: () => status({ onboarded: false, serverUrl: null }) });

    render(<AppShell />);

    expect(await screen.findByRole('heading', { name: 'Welcome to Gate 1' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('signed in but never let in: the last screen of the first run is where that waits', async () => {
    bridge({ status: () => status({ device: { agentId: 'EDT-042', state: 'pending' } }) });

    render(<AppShell />);

    expect(await screen.findByText('Step 5 of 5')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'This computer' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('the server away: said once, in the header and in a notice, and the day is still there', async () => {
    bridge({ status: () => status({ online: false }) });

    render(<AppShell />);

    expect(await screen.findByText('Waiting for the server', { selector: 'header span' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('The server cannot be reached right now. A copy under way goes on, and what the server should hear waits here until it is back.');
    expect(screen.getByText('All caught up.')).toBeInTheDocument();
  });

  it('the way around changes the section: Sync says where the clips going to the server stand, and the tab says what needs a look', async () => {
    const { say } = bridge({ sync: queue({ state: 'failed', error: 'hash_mismatch' }, { state: 'uploading' }, { state: 'stored' }) });

    render(<AppShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync, 1 clip needs a look' }));

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Sync');
    expect(screen.getByText('1 of 3 clips')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();

    // Told again as the queue moves: the last two reach the server, and nothing needs a look
    say('sync:progress', queue({ state: 'stored' }, { state: 'stored' }, { state: 'stored' }));

    expect(await screen.findByText('3 of 3 clips')).toBeInTheDocument();
    expect(screen.queryByText('Failed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Settings');
    expect(screen.getByDisplayValue('https://gate1.local')).toBeInTheDocument();
    expect(screen.getByText('Now: /Users/mary/Movies/Gate1')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Start Gate 1 when I sign in' })).toBeChecked();
  });

  it('what the main process says as it works is shown, and goes away', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { say } = bridge();

    render(<AppShell />);
    await screen.findByText('All caught up.');

    await act(async () => { say('ui:toast', { kind: 'success', title: 'Issue recorded', message: 'Saved for QA review.' }); });
    expect(await screen.findByText('Issue recorded — Saved for QA review.')).toBeInTheDocument();

    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(screen.queryByText('Issue recorded — Saved for QA review.')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('what the server counts for this person is on Today, and a nudge is said at once, kept until dismissed, and marked read once', async () => {
    const { say } = bridge();
    const shown = vi.fn(async () => undefined);

    window.gate1!.notify!.shown = shown;
    const opened = render(<AppShell />);

    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByText('Yours in Nairobi 2027')).not.toBeInTheDocument();

    say('oversight:me', OWN);
    expect(await screen.findByText('Yours in Nairobi 2027')).toBeInTheDocument();
    expect(screen.getByText('Still to name').nextElementSibling).toHaveTextContent('9');
    expect(screen.getByText('On the server').nextElementSibling).toHaveTextContent('18');

    // The main process sends a note again until the window says it showed it
    say('notify:note', NUDGE);
    say('notify:note', NUDGE);

    // Said once on Today, in a notice, though sent twice; said in passing once too
    await waitFor(() => expect(screen.getAllByText('A nudge from your leader')).toHaveLength(1));
    expect(screen.getByText('A nudge from your leader').closest('[role="status"]')).toHaveTextContent('A nudge from your leader — Card SD-014 is needed at camera 4');
    const notice = screen.getByText('A nudge from your leader').closest('[role="status"]') as HTMLElement;

    expect(screen.getByText('A nudge from Leader East — Card SD-014 is needed at camera 4')).toBeInTheDocument();
    await waitFor(() => expect(shown).toHaveBeenCalledTimes(1));
    expect(shown).toHaveBeenCalledWith({ id: 11 });

    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('A nudge from your leader')).not.toBeInTheDocument());
    expect(notice).not.toBeInTheDocument();

    say('notify:note', NUDGE);
    // Shown once in this run of the window: not again
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('A nudge from your leader')).not.toBeInTheDocument();

    opened.unmount();
  });

  it('this computer’s state could not be read: said so, and reading is tried again', async () => {
    let readable = false;
    const { asked } = bridge({ status: () => { if (!readable) throw new Error('safeStorage is locked'); return status(); } });

    render(<AppShell />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('This computer’s state could not be read');

    readable = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Today'));
    expect(asked.statuses).toBeGreaterThanOrEqual(2);
  });

  it('without the app behind it, the window says so and shows nothing else', async () => {
    render(<AppShell />);

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('The window opened without the app behind it');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});

describe('the tagging screen', () => {
  const form = {
    required: { full_name: true, age: false, condition: true, region: true, consent: true }, conditions: [{ value: 'stable', label: 'Stable' }], regions: [{ value: 'kisumu', label: 'Kisumu' }],
    discard_reasons: [], filename_template: '{FULLNAME}_{CONDITION}_{REGION}__{CLIPTAG}',
  };
  const clips = [1, 2].map((at) => ({ mediaId: `MED-${at}`, clipTag: `C000${at}`, eventName: 'Nairobi 2027', cardLabel: 'SD-014', status: 'undecided', revision: 1, values: null, displayFilename: null, discard: null, storageState: 'not_queued', localPath: `/copies/C000${at}.MP4`, sizeBytes: 10, originalFilename: `C000${at}.MP4`, hasDraft: false }));
  /** Today's stand-in, with the tagging work and the window's sizes added */
  function withTagging() {
    const { asked, say } = bridge({ status: () => status({ undecided: 2, undecidedKnownBy: 'server', platform: 'darwin' }) });
    const api = window.gate1 as any;

    api.ui.setWorkspace = vi.fn(async () => ({ ok: true }));
    api.tagging = {
      list: vi.fn(async () => ({ ok: true, clips, from: 'server', atIso: '2026-12-28T10:00:00.000Z' })),
      get: vi.fn(async ({ mediaId }: { mediaId: string }) => ({ ok: true, clip: clips.find((here) => here.mediaId === mediaId), form, draft: null, playback: { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' }, src: `gate1-clip://clip/${mediaId}` })),
      draft: vi.fn(async () => ({ ok: true })), dropDraft: vi.fn(async () => ({ ok: true })), save: vi.fn(async () => ({ ok: false, reason: 'unreachable', message: '' })),
      discard: vi.fn(async () => ({ ok: true, clip: clips[0] })), undiscard: vi.fn(async () => ({ ok: true, clip: clips[0] })), openExternal: vi.fn(async () => ({ ok: true })),
    };

    return { asked, api, say };
  }

  it('Start tagging: the window grows for it, the clips are listed, and no sections are around it', async () => {
    const { api } = withTagging();

    render(<AppShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start tagging' }));

    expect(api.ui.setWorkspace).toHaveBeenCalledWith({ workspace: 'tagging' });
    expect(await screen.findByText('SD-014 · Clip 1 of 2')).toBeInTheDocument();
    expect(api.tagging.list).toHaveBeenCalledTimes(1);
    expect(api.tagging.get).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save and next/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus();
  });

  it('Back to Today: what was typed is written as the clip’s draft, and the window is small again', async () => {
    const { api } = withTagging();

    render(<AppShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start tagging' }));
    await screen.findByRole('textbox', { name: 'Full name' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Amina' } });
    fireEvent.click(screen.getByRole('button', { name: '← Back to Today' }));

    await waitFor(() => expect(api.tagging.draft).toHaveBeenCalledWith({ mediaId: 'MED-1', values: { full_name: 'Amina' } }));
    expect(api.ui.setWorkspace).toHaveBeenLastCalledWith({ workspace: 'today' });
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Today');
    expect(screen.getByRole('navigation')).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
  });

  it('the small form beside the player: said so while it is open; when it goes, the clip it was on is read again here', async () => {
    const { api, say } = withTagging();
    const saved = { ...clips[0], status: 'tagged', revision: 2, values: { full_name: 'Amina Otieno' }, displayFilename: 'AMINA_OTIENO__C0001.mp4' };

    render(<AppShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start tagging' }));
    await screen.findByRole('textbox', { name: 'Full name' });

    await act(async () => { say('tagging:floating', { open: true, mediaId: 'MED-1' }); });
    // The clip on screen plays in the window; the form beside the player is for the others, so nothing is said here of it
    expect(window.gate1!.core.getStatus).toHaveBeenCalled();

    api.tagging.get = vi.fn(async ({ mediaId }: { mediaId: string }) => ({ ok: true, clip: mediaId === 'MED-1' ? saved : clips[1], form, draft: null, playback: { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' }, src: '' }));
    await act(async () => { say('tagging:floating', { open: false, mediaId: 'MED-1' }); });

    expect(await screen.findByText('Saved before as AMINA_OTIENO__C0001.mp4. Saving again makes a new version.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Amina Otieno');
  });

  it('while the window is built, the tagging screen opens straight from the address', async () => {
    window.history.replaceState(null, '', '/?preview&tagging=ready');
    const { api } = withTagging();

    try {
      render(<AppShell />);

      expect(await screen.findByText('SD-014 · Clip 1 of 2')).toBeInTheDocument();
      expect(api.tagging.list).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });
});
