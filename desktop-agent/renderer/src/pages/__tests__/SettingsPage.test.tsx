// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPage } from '../SettingsPage';
import type { FolderReport } from '../../onboarding/types';
import type { Diagnostics } from '../../today/types';

afterEach(() => {
  cleanup();
  delete window.gate1;
});

const fine: FolderReport = { folder: '/Volumes/Video/Gate1', exists: true, freeGb: 900, diskType: 'hdd', encryption: 'off', problems: [], warnings: ['hard-disk', 'not-encrypted'], ok: true };
const diagnostics: Diagnostics = { rates: [{ volumeId: '4E3A-1B2C:63986471936', bytesPerSecond: 104_000_000, atIso: '2026-12-27T10:00:00.000Z' }], workingRoot: '/Users/mary/Movies/Gate1', held: 12, reportsWaiting: 0, appVersion: '3.0.0' };

/** The main process as Settings talks to it, remembering what it was asked */
function bridge(answers: { folder?: FolderReport; set?: boolean; said?: boolean; start?: boolean } = {}) {
  const asked = { folders: [] as string[], starts: [] as boolean[], signedOut: 0 };
  const settings = {
    setWorkingFolder: vi.fn(async ({ folder }: { folder: string }) => {
      asked.folders.push(folder);
      if (answers.set === false) return { ok: false, message: 'EACCES: permission denied' };
      if (answers.folder && 'ok' in answers.folder) return { ok: true, folder: answers.folder, kept: answers.folder.ok, said: answers.said ?? true };

      return { ok: true, folder: fine, kept: true, said: true };
    }),
    setStartAtLogin: vi.fn(async ({ enabled }: { enabled: boolean }) => { asked.starts.push(enabled); return { ok: answers.start ?? true }; }),
    signOut: vi.fn(async () => { asked.signedOut += 1; return { ok: true }; }),
  };

  window.gate1 = { settings, onboarding: { chooseFolder: vi.fn(async () => ({ ok: true, cancelled: false, folder: '/Volumes/Video/Gate1' })) } } as any;

  return { asked, settings };
}

const status = { serverUrl: 'https://gate1.local', online: true, device: { agentId: 'EDT-042', state: 'approved' }, autoStart: true, appVersion: '3.0.0' };

describe('Settings', () => {
  it('says where the server is and whether it answers, where copies go, and what is known of copying', async () => {
    bridge();

    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={() => undefined} />);

    expect(screen.getByDisplayValue('https://gate1.local')).toBeInTheDocument();
    expect(screen.getByText('Reachable')).toBeInTheDocument();
    expect(screen.getByText('Now: /Users/mary/Movies/Gate1')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Start Gate 1 when I sign in' })).toBeChecked();
    expect(screen.getByText('Version 3.0.0 · 12 clips on this computer')).toBeInTheDocument();
    expect(screen.getByText('99 MB a second', { exact: false })).toBeInTheDocument();
  });

  it('a server that is away, or no server yet, and a computer waiting to be let in', () => {
    bridge();

    const { rerender } = render(<SettingsPage coreStatus={{ ...status, online: false }} diagnostics={null} onSaved={() => undefined} />);

    expect(screen.getByText('Waiting for the server')).toBeInTheDocument();
    expect(screen.getByText('Version 3.0.0 · 0 clips on this computer')).toBeInTheDocument();
    expect(screen.getByText('No card has been copied on this computer yet. The speed of a card shows here after its first copy.')).toBeInTheDocument();

    rerender(<SettingsPage coreStatus={{ ...status, serverUrl: null, device: { agentId: 'EDT-042', state: 'pending' } }} diagnostics={diagnostics} onSaved={() => undefined} />);
    expect(screen.getByText('No server yet')).toBeInTheDocument();
    expect(screen.getByText('Waiting for an administrator to let this computer in')).toBeInTheDocument();
  });

  it('choosing a folder sets it, says what the disk is, and keeps its warnings in sight', async () => {
    const onSaved = vi.fn();
    const { asked } = bridge({ folder: fine });

    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));

    expect(await screen.findByText('The folder for copies is set.')).toBeInTheDocument();
    expect(asked.folders).toEqual(['/Volumes/Video/Gate1']);
    expect(screen.getByText('hard disk · 900 GB free · not encrypted')).toBeInTheDocument();
    expect(screen.getByText('This disk is a hard disk. Copies will be slower than on an SSD.')).toBeInTheDocument();
    expect(screen.getByText('This disk is not encrypted. Your administrator can see that.')).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
  });

  it('a folder with a problem, or one that could not be set: said, with what to do, and the one before still in use', async () => {
    bridge({ folder: { ...fine, exists: false, freeGb: 18, problems: ['no-room'], warnings: [], ok: false } });

    const { rerender } = render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Only 18 GB free. Choose a disk with at least 100 GB free.');
    expect(screen.getByText('Nothing was changed. Copies still go to /Users/mary/Movies/Gate1.')).toBeInTheDocument();
    expect(screen.queryByText('The folder for copies is set.')).not.toBeInTheDocument();

    cleanup();
    bridge({ set: false });
    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The folder could not be set. EACCES: permission denied');
  });

  it('a folder kept while the server cannot be told of it: said so', async () => {
    bridge({ folder: fine, said: false });

    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));

    expect(await screen.findByText('The folder for copies is set.')).toBeInTheDocument();
    expect(screen.getByText('The folder is set on this computer. The server could not be told of it just now.')).toBeInTheDocument();
  });

  it('a folder dialog closed without a choice changes nothing; start at login follows the tick, and says when it could not', async () => {
    const { asked } = bridge({ start: false });
    const onSaved = vi.fn();

    window.gate1!.onboarding!.chooseFolder = vi.fn(async () => ({ ok: true as const, cancelled: true, folder: null }));
    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose another folder…' }));
    expect(asked.folders).toHaveLength(0);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Start Gate 1 when I sign in' }));

    await waitFor(() => expect(asked.starts).toEqual([false]));
    expect(await screen.findByRole('alert')).toHaveTextContent('That could not be set just now. Try again, or ask your administrator.');
  });

  it('signing out is asked of the main process, and the state is read again', async () => {
    const onSaved = vi.fn();
    const { asked } = bridge();

    render(<SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => expect(asked.signedOut).toBe(1));
    expect(onSaved).toHaveBeenCalled();
  });
});
