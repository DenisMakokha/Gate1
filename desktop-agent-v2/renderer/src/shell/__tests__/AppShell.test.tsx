// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppShell from '../../AppShell';
import type { Defaults } from '../../onboarding/types';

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

/** The main process as the window talks to it, remembering what it was asked and able to say things */
function bridge(answers: { status?: () => unknown; issues?: unknown[] } = {}) {
  const asked = { statuses: 0, logins: [] as Array<{ email: string; password: string }>, decisions: [] as Array<{ reason: string; decision: string }> };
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
    attention: { decision: vi.fn(async (payload: { reason: string; decision: string }) => { asked.decisions.push(payload); return { ok: true }; }), dismiss: vi.fn(async () => ({ ok: true })) },
    issues: { list: vi.fn(async () => answers.issues ?? []), onUpdated: on('issues:updated'), ack: vi.fn(async () => true), clear: vi.fn(async () => ({ ok: true })), report: vi.fn(async () => ({ ok: true })) },
    ui: { toast: vi.fn(async () => ({ ok: true })) },
    onboarding: { defaults: vi.fn(async () => defaults), approval: vi.fn(async () => ({ state: 'approved', agentId: 'EDT-042' })) },
    settings: { setWorkingFolder: vi.fn(async () => ({ ok: true })), setStartAtLogin: vi.fn(async () => ({ ok: true })), signOut: vi.fn(async () => ({ ok: true })) },
    cards: { list: nothing, seen: async () => null, register: async () => ({ ok: false }), relink: async () => ({ ok: false }), lost: async () => true, releaseCheck: async () => ({ ok: false }), clear: async () => ({ ok: false }), onSeen: still, onGone: still, onNamed: still, onRelinked: still, onUnreadable: still, onClearProgress: still, onCleared: still },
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

  it('the way around changes the section: Sync says what this computer holds and owes', async () => {
    bridge();

    render(<AppShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync' }));

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Sync');
    expect(screen.getByText('12 clips are on this computer.')).toBeInTheDocument();
    expect(screen.queryByText(/waiting for the server$/)).not.toBeInTheDocument();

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

  it('a decision the main process stopped for is asked, and the answer is taken down', async () => {
    const { asked, say } = bridge();

    render(<AppShell />);
    await screen.findByText('All caught up.');

    await act(async () => { say('attention:required', { reason: 'NO_ACTIVE_EVENT', data: { card: 'SD-014' } }); });

    const asking = await screen.findByRole('dialog', { name: 'No meeting is open' });

    expect(asking).toHaveTextContent('NO_ACTIVE_EVENT');
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));

    await waitFor(() => expect(asked.decisions).toEqual([{ reason: 'NO_ACTIVE_EVENT', decision: 'acknowledged' }]));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a reason the window has no words for is still asked, by its name', async () => {
    const { say } = bridge();

    render(<AppShell />);
    await screen.findByText('All caught up.');

    await act(async () => { say('attention:required', { reason: 'SOMETHING_NEW' }); });

    expect(await screen.findByRole('dialog', { name: 'Gate 1 needs a decision' })).toHaveTextContent('SOMETHING_NEW');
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
