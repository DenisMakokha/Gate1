// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OnboardingPage from '../OnboardingPage';
import type { Defaults, Enrolment, FolderReport, ServerCheck, SignInResult } from '../types';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FOLDER = '/Users/mary/Movies/Gate1';
const FINGERPRINT = 'sha256/4k9XrT2mQ8vL5wR1sY4eA6bC0dH8nG2iU7jKlM9pZab=';
const TRUSTED = 'Trusted. Everything Gate 1 sends goes to this server and nowhere else.';
const FOUND = 'SSD · 412 GB free · encrypted';

const fine: FolderReport = { folder: FOLDER, exists: true, freeGb: 412, diskType: 'ssd', encryption: 'on', problems: [], warnings: [], ok: true };
const missing: FolderReport = { ...fine, exists: false, freeGb: null, problems: ['missing'], ok: false };
const defaults: Defaults = { serverUrl: 'https://gate1.local', serverAlreadyChosen: false, workingFolder: FOLDER, computerName: 'Mary’s MacBook Air', platform: 'macos', appVersion: '3.0.0', startAtLogin: true, neededFreeGb: 100 };

type EnrolmentPayload = { name: string; startAtLogin: boolean; workingFolder: string };
type Answers = { report?: FolderReport; enrolment?: Enrolment; signIn?: SignInResult };
type Fake = ReturnType<typeof vi.fn>;

/** The main process as the first run talks to it, remembering what it was asked. */
function bridge(answers: Answers = {}) {
  const asked = {
    checks: [] as string[],
    trusts: [] as Array<{ serverUrl: string; fingerprint: string | null }>,
    signIns: [] as string[],
    inspections: [] as string[],
    creations: [] as string[],
    enrolments: [] as EnrolmentPayload[],
    approvals: 0,
  };

  window.gate1 = {
    onboarding: {
      defaults: vi.fn(async () => defaults),
      checkServer: vi.fn(async ({ serverUrl }: { serverUrl: string }): Promise<ServerCheck> => {
        asked.checks.push(serverUrl);
        // What the main process says of an address (core/device/onboarding.ts)
        if (!serverUrl.trim()) return { ok: false, reason: 'empty' };
        if (/down/.test(serverUrl)) return { ok: false, reason: 'unreachable' };
        if (/public|cloud/.test(serverUrl)) return { ok: true, kind: 'system-trusted' };
        return { ok: true, kind: 'pinned', fingerprint: FINGERPRINT, validTo: 'Dec 27 12:00:00 2027 GMT' };
      }),
      trustServer: vi.fn(async (payload: { serverUrl: string; fingerprint: string | null }) => {
        asked.trusts.push(payload);
        return { ok: true as const };
      }),
      signIn: vi.fn(async ({ email }: { email: string; password: string }): Promise<SignInResult> => {
        asked.signIns.push(email);
        return answers.signIn ?? { ok: true, user: { name: 'Mary', email }, expiresAtIso: new Date().toISOString() };
      }),
      chooseFolder: vi.fn(async () => ({ ok: true as const, cancelled: true, folder: null })),
      inspectFolder: vi.fn(async ({ folder }: { folder: string }) => {
        asked.inspections.push(folder);
        return answers.report ?? fine;
      }),
      createFolder: vi.fn(async ({ folder }: { folder: string }) => {
        asked.creations.push(folder);
        return { ok: true as const, report: fine };
      }),
      enrol: vi.fn(async (payload: EnrolmentPayload) => {
        asked.enrolments.push(payload);
        return { folder: fine, enrolment: answers.enrolment ?? { state: 'approved' as const, agentId: 'EDT-042' } };
      }),
      approval: vi.fn(async (): Promise<Enrolment> => {
        asked.approvals += 1;
        return { state: 'approved', agentId: 'EDT-042' };
      }),
    },
  } as unknown as NonNullable<Window['gate1']>;

  const channels = window.gate1.onboarding!;

  return { asked, channels };
}

/** The screen's title: there once the main process has filled the screen in */
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const button = (name: string) => screen.getByRole('button', { name });
const compare = () => screen.getByRole('checkbox', { name: 'I compared it. It matches.' });
const startAtLogin = () => screen.getByRole('checkbox', { name: 'Start Gate 1 when I sign in' });

/** Opens the first run at a screen and waits for it */
async function open(startAt = 0, answers: Answers = {}) {
  const { asked, channels } = bridge(answers);
  const onDone = vi.fn();

  render(<OnboardingPage onDone={onDone} startAt={startAt} />);
  await screen.findByRole('list', { name: 'Set up Gate 1' });

  return { asked, channels, onDone };
}

/** Signs in with the email and password given */
async function signInWith(email: string, password: string) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(button('Sign in'));
}

describe('the first run', () => {
  it('opens on what Gate 1 does, with its version, and one way on', async () => {
    await open();

    expect(await heading('Welcome to Gate 1')).toBeInTheDocument();
    expect(screen.getByText('Cards in.')).toBeInTheDocument();
    expect(screen.getByText('Clips named.')).toBeInTheDocument();
    expect(screen.getByText('Version 3.0.0')).toBeInTheDocument();
    expect(button('Next')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByText('Step 1 of 5')).toBeInTheDocument();

    fireEvent.click(button('Next'));

    expect(await heading('Where is your server?')).toBeInTheDocument();
    expect(screen.getByText('Step 2 of 5')).toBeInTheDocument();
    expect(button('Back')).toBeInTheDocument();
  });

  describe('the server', () => {
    it('says what is wrong with the address in place, and looks nowhere', async () => {
      const { asked } = await open(1);

      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: '   ' } });
      fireEvent.click(button('Check'));

      expect(await screen.findByRole('alert')).toHaveTextContent('Enter the server’s address.');
      expect(screen.getByLabelText('Server address')).toHaveFocus();
      expect(screen.getByLabelText('Server address')).toHaveAttribute('aria-invalid', 'true');
      expect(asked.checks).toEqual(['   ']);
    });

    it('shows the authority’s fingerprint, and is trusted only once it is said to match', async () => {
      const { asked } = await open(1);

      expect(screen.queryByText('sha256/')).toBeNull();
      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://nas-01' } });
      fireEvent.click(button('Check'));

      expect(await screen.findByText('sha256/')).toBeInTheDocument();
      expect(screen.getByText('4k9XrT2mQ8v')).toBeInTheDocument();
      expect(button('Trust this server')).toBeDisabled();
      expect(asked.trusts).toEqual([]);

      fireEvent.click(compare());

      expect(compare()).toBeChecked();
      expect(button('Trust this server')).toBeEnabled();

      fireEvent.click(button('Trust this server'));

      expect(await heading('Sign in')).toBeInTheDocument();
      expect(asked.trusts).toEqual([{ serverUrl: 'https://nas-01', fingerprint: FINGERPRINT }]);
      expect(screen.getByText(TRUSTED)).toBeInTheDocument();
    });

    it('asks nothing to be compared of a server the computer already trusts', async () => {
      const { asked } = await open(1);

      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://cloud.example' } });
      fireEvent.click(button('Check'));

      expect(await screen.findByText(/nothing to compare/)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(button('Trust this server')).toBeEnabled();

      fireEvent.click(button('Trust this server'));

      expect(await heading('Sign in')).toBeInTheDocument();
      expect(asked.trusts).toEqual([{ serverUrl: 'https://cloud.example', fingerprint: null }]);
    });

    it('forgets what it found once the address is changed, and says when the server cannot be reached', async () => {
      const { asked } = await open(1);

      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://nas-01' } });
      fireEvent.click(button('Check'));
      await screen.findByText('I compared it. It matches.');

      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://down' } });

      expect(screen.queryByText('sha256/')).toBeNull();
      expect(button('Check')).toBeInTheDocument();

      fireEvent.click(button('Check'));

      expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached.');
      expect(screen.getByLabelText('Server address')).not.toHaveAttribute('aria-invalid');
      expect(asked.trusts).toEqual([]);
    });

    it('asks again from the start when the authority changed in between', async () => {
      const { asked, channels } = await open(1);

      fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://nas-01' } });
      fireEvent.click(button('Check'));
      await screen.findByText('I compared it. It matches.');
      (channels.trustServer as unknown as Fake).mockResolvedValue({ ok: false, reason: 'changed' });
      fireEvent.click(compare());
      fireEvent.click(button('Trust this server'));

      expect(await screen.findByRole('alert')).toHaveTextContent('The server’s authority changed while you were looking.');
      expect(screen.queryByText('sha256/')).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(button('Check')).toBeInTheDocument();
      expect(channels.trustServer).toHaveBeenCalledWith({ serverUrl: 'https://nas-01', fingerprint: FINGERPRINT });
    });
  });

  describe('signing in', () => {
    it('starts with the email ready to be typed in', async () => {
      await open(2);

      expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
      expect(screen.getByLabelText('Email')).toHaveFocus();
    });

    it('brings the person back to the email after a wrong one, and says nothing about the account', async () => {
      await open(2, { signIn: { ok: false, reason: 'credentials', message: '' } });

      await signInWith('mary@example.com', 'nope');

      expect(await screen.findByRole('alert')).toHaveTextContent('The email or the password is not right.');
      expect(screen.getByLabelText('Email')).toHaveValue('mary@example.com');
      expect(screen.getByLabelText('Email')).toHaveFocus();
      expect(button('Sign in')).toBeEnabled();
    });

    it('tells a waiting account in the server’s own words', async () => {
      await open(2, { signIn: { ok: false, reason: 'waiting', message: 'Your account is waiting for approval.' } });

      await signInWith('mary@example.com', 'secret');

      expect(await screen.findByRole('alert')).toHaveTextContent('Your account is waiting for approval.');
      expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
    });

    it('says when the server cannot be reached, in its own way', async () => {
      await open(2, { signIn: { ok: false, reason: 'unreachable', message: 'connect ECONNREFUSED' } });

      await signInWith('mary@example.com', 'secret');

      expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached.');
      expect(screen.queryByText('connect ECONNREFUSED')).toBeNull();
    });

    it('goes on to the folder once signed in, saying as whom', async () => {
      const { asked } = await open(2);

      await signInWith('  mary@example.com ', 'secret');

      expect(await heading('Where should copies land?')).toBeInTheDocument();
      expect(screen.getByText('Signed in as Mary.')).toBeInTheDocument();
      expect(asked.signIns).toEqual(['mary@example.com']);
    });
  });

  describe('the folder', () => {
    it('looks at the folder it offers as the screen opens, says what it found, and goes on', async () => {
      const { asked } = await open(3);

      expect(await screen.findByText(FOUND)).toBeInTheDocument();
      expect(screen.getByText(FOLDER)).toBeInTheDocument();
      expect(screen.getByText('Copies wait in this folder while they go to the server. It must be on this computer’s own disk, with at least 100 GB free.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create this folder' })).toBeNull();
      expect(button('Next')).toBeEnabled();

      fireEvent.click(button('Next'));

      expect(await heading('This computer')).toBeInTheDocument();
      expect(asked.inspections).toEqual([FOLDER]);
    });

    it('offers to make a folder that is not there yet, and looks again once it is', async () => {
      const { asked } = await open(3, { report: missing });

      expect(await screen.findByRole('alert')).toHaveTextContent('This folder is not there yet.');
      expect(button('Next')).toBeDisabled();

      fireEvent.click(button('Create this folder'));

      expect(await screen.findByText(FOUND)).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(asked.creations).toEqual([FOLDER]);
      expect(button('Next')).toBeEnabled();
    });

    it('says when the folder could not be made, and still offers another', async () => {
      const { asked, channels } = await open(3, { report: missing });

      (channels.createFolder as unknown as Fake).mockResolvedValue({ ok: false, message: 'EACCES: permission denied' });
      fireEvent.click(await screen.findByRole('button', { name: 'Create this folder' }));

      expect(await screen.findByText('The folder could not be made. EACCES: permission denied')).toBeInTheDocument();
      expect(screen.getByText('This folder is not there yet. Create it, or choose another.')).toBeInTheDocument();
      expect(button('Choose another folder…')).toBeEnabled();
      expect(button('Next')).toBeDisabled();
      expect(channels.createFolder).toHaveBeenCalledWith({ folder: FOLDER });
    });

    it('will not go on from a disk without room, saying how much there is', async () => {
      await open(3, { report: { ...fine, freeGb: 18.2, problems: ['no-room'], ok: false } });

      expect(await screen.findByRole('alert')).toHaveTextContent('Only 18 GB free. Choose a disk with at least 100 GB free.');
      expect(button('Next')).toBeDisabled();
    });

    it('will not go on from a share or a card', async () => {
      await open(3, { report: { ...fine, problems: ['not-local'], ok: false } });

      expect(await screen.findByRole('alert')).toHaveTextContent('This folder is on a shared drive or on a card.');
      expect(button('Next')).toBeDisabled();
    });

    it('warns of a hard disk without encryption, and goes on', async () => {
      await open(3, { report: { ...fine, freeGb: 412.3, diskType: 'hdd', encryption: 'off', warnings: ['hard-disk', 'not-encrypted'] } });

      expect(await screen.findByText('hard disk · 412 GB free · not encrypted')).toBeInTheDocument();
      expect(screen.getByText('This disk is a hard disk. Copies will be slower than on an SSD.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(button('Next')).toBeEnabled();
    });

    it('looks at another folder when one is chosen, and keeps the one offered when the dialog is closed', async () => {
      const { asked, channels } = await open(3, { report: missing });

      await screen.findByRole('alert');
      // The other folder, on a disk that is fine
      (channels.inspectFolder as unknown as Fake).mockImplementation(async ({ folder }: { folder: string }) => {
        asked.inspections.push(folder);
        return folder === FOLDER ? missing : fine;
      });
      fireEvent.click(button('Choose another folder…'));

      // Closed without choosing: nothing changed
      await act(async () => {});
      expect(screen.getByText(FOLDER)).toBeInTheDocument();
      expect(asked.inspections).toEqual([FOLDER]);

      (channels.chooseFolder as unknown as Fake).mockResolvedValue({ ok: true, cancelled: false, folder: '/Volumes/Work/Gate1' });
      fireEvent.click(button('Choose another folder…'));

      expect(await screen.findByText(FOUND)).toBeInTheDocument();
      expect(screen.getByText('/Volumes/Work/Gate1')).toBeInTheDocument();
      expect(asked.inspections).toEqual([FOLDER, '/Volumes/Work/Gate1']);
      expect(button('Next')).toBeEnabled();
    });
  });

  describe('this computer', () => {
    const arrived = async (answers: Answers = {}) => {
      const opened = await open(4, answers);

      await heading('This computer');

      return opened;
    };

    it('joins with the name and the login item as they stand, and starts once it is let in', async () => {
      const { asked, onDone } = await arrived();

      expect(screen.getByLabelText('Computer name')).toHaveValue('Mary’s MacBook Air');
      expect(startAtLogin()).toBeChecked();
      expect(onDone).not.toHaveBeenCalled();

      fireEvent.click(startAtLogin());
      fireEvent.click(button('Join'));

      expect(await screen.findByText('Joined as EDT-042.')).toBeInTheDocument();
      expect(asked.enrolments).toEqual([{ name: 'Mary’s MacBook Air', startAtLogin: false, workingFolder: FOLDER }]);
      expect(onDone).not.toHaveBeenCalled();

      fireEvent.click(button('Start Gate 1'));

      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('will not join without a name', async () => {
      await arrived();

      fireEvent.change(screen.getByLabelText('Computer name'), { target: { value: '   ' } });

      expect(button('Join')).toBeDisabled();
    });

    it('waits for an administrator, asking every ten seconds, and goes on by itself once let in', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { asked, onDone } = await arrived({ enrolment: { state: 'pending', agentId: 'EDT-042' } });

      fireEvent.click(button('Join'));

      expect(await screen.findByText(/Waiting for approval/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
      expect(asked.approvals).toBe(0);

      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });

      expect(await screen.findByText('Joined as EDT-042.')).toBeInTheDocument();
      expect(asked.approvals).toBe(1);
      expect(screen.queryByText(/Waiting for approval/)).toBeNull();
      expect(onDone).not.toHaveBeenCalled();
    });

    it('keeps asking while the answer is still pending, and stops once it came', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { asked, channels } = await arrived({ enrolment: { state: 'pending', agentId: 'EDT-042' } });

      const answers: Enrolment[] = [{ state: 'pending', agentId: 'EDT-042' }, { state: 'pending', agentId: 'EDT-042' }, { state: 'approved', agentId: 'EDT-042' }];

      (channels.approval as unknown as Fake).mockImplementation(async () => {
        asked.approvals += 1;
        return answers[Math.min(asked.approvals, answers.length) - 1];
      });
      fireEvent.click(button('Join'));
      await screen.findByText(/Waiting for approval/);

      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });

      expect(asked.approvals).toBe(2);
      expect(screen.getByText(/Waiting for approval/)).toBeInTheDocument();

      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });

      expect(await screen.findByText('Joined as EDT-042.')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });

      // Asked three times in all; then never again
      expect(asked.approvals).toBe(3);
    });

    it('says who can help when the server refuses, and lets it be tried again', async () => {
      const { asked } = await arrived({ enrolment: { state: 'revoked', agentId: null } });

      fireEvent.click(button('Join'));

      expect(await screen.findByRole('alert')).toHaveTextContent('An administrator withdrew this computer. Ask them to let it in again.');
      expect(button('Try again')).toBeInTheDocument();

      fireEvent.click(button('Try again'));

      expect(asked.enrolments).toHaveLength(2);
    });

    it('says when this computer is already someone else’s', async () => {
      await arrived({ enrolment: { state: 'owned-by-another' } });

      fireEvent.click(button('Join'));

      expect(await screen.findByRole('alert')).toHaveTextContent('This computer is already registered to someone else. Ask your administrator.');
    });

    it('brings back the server’s own words when it said more than no', async () => {
      await arrived({ enrolment: { state: 'refused', reason: 'server', message: 'Devices may join only from the venue’s network.' } });

      fireEvent.click(button('Join'));

      expect(await screen.findByRole('alert')).toHaveTextContent('The server did not let this computer in. Ask your administrator.');
      expect(screen.getByText('Devices may join only from the venue’s network.')).toBeInTheDocument();
    });

    it('says only its own words when the server said only no', async () => {
      await arrived({ enrolment: { state: 'refused', reason: 'unreachable', message: 'connect ECONNREFUSED' } });

      fireEvent.click(button('Join'));

      expect(await screen.findByRole('alert')).toHaveTextContent('The server could not be reached. It will be asked again.');
      expect(screen.queryByText('connect ECONNREFUSED')).toBeNull();
    });

    it('goes back to the folder when it no longer does as this computer joins', async () => {
      const { asked, channels } = await arrived();

      (channels.enrol as unknown as Fake).mockResolvedValue({ folder: missing, enrolment: { state: 'refused', reason: 'server', message: '' } });
      fireEvent.click(button('Join'));

      expect(await heading('Where should copies land?')).toBeInTheDocument();
      expect(screen.queryByText('The server did not let this computer in.')).toBeNull();
      // The folder screen opens as it always does, and looks at the folder for itself
      expect(await screen.findByText(FOUND)).toBeInTheDocument();
      expect(button('Next')).toBeEnabled();
      expect(asked.inspections).toEqual([FOLDER]);
    });
  });

  it('walks the whole way from the welcome to the start', async () => {
    const { asked, onDone } = await open();

    fireEvent.click(button('Next'));
    await heading('Where is your server?');
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: 'https://nas-01' } });
    fireEvent.click(button('Check'));
    await screen.findByText('I compared it. It matches.');
    fireEvent.click(compare());
    fireEvent.click(button('Trust this server'));
    await heading('Sign in');
    await signInWith('mary@example.com', 'secret');
    await heading('Where should copies land?');
    await screen.findByText(FOUND);
    fireEvent.click(button('Next'));
    await heading('This computer');
    fireEvent.click(button('Join'));
    await screen.findByText('Joined as EDT-042.');
    fireEvent.click(button('Start Gate 1'));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(asked.trusts).toEqual([{ serverUrl: 'https://nas-01', fingerprint: FINGERPRINT }]);
    expect(asked.enrolments).toEqual([{ name: 'Mary’s MacBook Air', startAtLogin: true, workingFolder: FOLDER }]);
  });
});
