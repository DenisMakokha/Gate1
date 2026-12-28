import React, { useCallback, useEffect, useState, useRef } from 'react';
import { Button, InlineNotice, StatusPill } from '@gate1/ui';
import { t } from './messages';
import OnboardingPage from './onboarding/OnboardingPage';
import { TodayPage } from './today/TodayPage';
import type { Note, OwnCounts } from './today/types';
import { useToday } from './today/useToday';
import { useSync } from './sync/useSync';
import { useBackup } from './backup/useBackup';
import { backupNotice } from './backup/BackupDiskCard';
import { cleanupNotice, type CleanupStatus } from './today/cleanupNotice';
import type { Diagnostics } from './today/types';
import { IssuesPage } from './pages/IssuesPage';
import { SettingsPage } from './pages/SettingsPage';
import { SyncPage } from './pages/SyncPage';
import SignedOutPage from './pages/SignedOutPage';
import { Nav, tabAsked, type TabId } from './shell/Nav';
import { Toasts, type ShellToast } from './shell/Toasts';
import { TaggingPage } from './tagging/TaggingPage';
import { useTagging } from './tagging/useTagging';

/** How often this computer's state is read again: the server, the sign-in, the meeting */
const REFRESH_MS = 5000;
/** The kit's toast's four seconds, and the time its leaving takes */
const TOAST_MS = 4000;

/** What the window is for now: Today and its sections, or the tagging screen, which takes the whole window */
type Workspace = 'today' | 'tagging';

/**
 * The window (docs/upgrade/04-editor-agent.md, section 10; 08, section 8.2): the mark and the
 * server, the way around, and one section at a time. What is shown is decided by what the main
 * process says of this computer: a fresh install sees the first run, one whose sign-in ran out
 * sees why, and the rest see Today. From Today the tagging screen opens (04, section 7), and
 * the window grows to hold a clip and its form.
 */
export default function AppShell() {
  const api = window.gate1;
  const [tab, setTab] = useState<TabId>(() => (import.meta.env.DEV ? tabAsked(window.location.search) : 'today'));
  // While the window is built, the tagging screen can be opened directly: ?tagging
  const [workspace, setWorkspace] = useState<Workspace>(() => (import.meta.env.DEV && new URLSearchParams(window.location.search).has('tagging') ? 'tagging' : 'today'));
  const [status, setStatus] = useState<any>(null);
  const [couldNotRead, setCouldNotRead] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [issues, setIssues] = useState(0);
  // What the server counts for this editor (05, section 3.6), and the notes it has told them that Today still shows
  const [own, setOwn] = useState<OwnCounts | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const shownNotes = useRef(new Set<number>());
  const [toasts, setToasts] = useState<ShellToast[]>([]);
  const today = useToday(api);
  // The queue of clips going to the server, told again with every change: the tab's badge and the Sync screen
  const sync = useSync(api?.sync);
  // The backup disk at this desk (04, section 16): Sync's card, and Today's line when it asks something
  const backup = useBackup(api?.backup);
  const tagging = useTagging(api, workspace === 'tagging');

  const read = useCallback(async () => {
    if (!api?.core?.getStatus) return undefined;

    try {
      const found = await api.core.getStatus();

      setStatus(found);
      setCouldNotRead(false);

      return found;
    } catch {
      // Nothing known yet is a screen of its own; a later miss leaves what was read standing
      setStatus((before: any) => before ?? null);
      setCouldNotRead(true);

      return undefined;
    }
  }, [api]);

  useEffect(() => {
    void read();
    const timer = window.setInterval(() => void read(), REFRESH_MS);

    return () => window.clearInterval(timer);
  }, [read]);

  // What this computer holds and owes (Settings and Sync), read again with the rest
  useEffect(() => {
    if (!api?.ingest?.diagnostics) return undefined;
    let live = true;

    const readDiagnostics = () => api.ingest!.diagnostics().then((found: Diagnostics) => { if (live) setDiagnostics(found); }).catch(() => undefined);

    void readDiagnostics();
    const timer = window.setInterval(() => void readDiagnostics(), REFRESH_MS);

    return () => { live = false; window.clearInterval(timer); };
  }, [api]);

  // What the main process says to the window as it works
  useEffect(() => {
    if (!api?.events?.on) return undefined;
    const unsubs: Array<() => void> = [];
    const say = (kind: string | undefined, text: string) => {
      if (!text) return;

      const id = Date.now() + Math.random();
      const toast: ShellToast = { id, tone: kind === 'success' ? 'success' : kind === 'error' || kind === 'warning' ? 'warning' : 'info', message: text, until: Date.now() + TOAST_MS };

      setToasts((shown) => [...shown.slice(-2), toast]);
      window.setTimeout(() => setToasts((shown) => shown.filter((here) => here.id !== id)), TOAST_MS + 500);
    };

    unsubs.push(api.events.on('ui:toast', (payload: { kind?: string; title?: string; message?: string }) => say(payload?.kind, [payload?.title, payload?.message].filter(Boolean).join(' — '))));
    unsubs.push(api.events.on('issues:updated', (list: any) => setIssues(Array.isArray(list) ? list.filter((issue: any) => !issue?.acknowledged).length : 0)));

    // The person's own numbers as the server counts them, told again on every tick
    unsubs.push(api.events.on('oversight:me', (mine: OwnCounts) => { if (mine?.ok) setOwn(mine); }));

    // A note the server told this person: said at once wherever they are, kept on Today until they dismiss
    // it, and marked read because it was shown. It arrives again on every tick until then, so the shown ones are kept.
    unsubs.push(api.events.on('notify:note', (note: Note) => {
      if (!note || typeof note.id !== 'number' || shownNotes.current.has(note.id)) return;

      shownNotes.current.add(note.id);
      setNotes((kept) => [...kept, note].slice(-3));

      // Shown: told so, so it is marked read and not sent again
      void api.notify?.shown?.({ id: note.id }).catch(() => undefined);
      say(note.severity === 'critical' ? 'warning' : 'info', [note.title, note.body].filter(Boolean).join(' — '));
    }));

    return () => { for (const unsub of unsubs) unsub(); };
  }, [api]);

  useEffect(() => {
    api?.issues?.list?.().then((list: any) => setIssues(Array.isArray(list) ? list.filter((issue: any) => !issue?.acknowledged).length : 0)).catch(() => undefined);
  }, [api]);

  const { open: openTagging, flush: flushTagging } = tagging;

  // Entering the tagging screen, from Today or straight from the address while the window is built:
  // the window grows for it, and the clips waiting for a name are listed
  useEffect(() => {
    if (workspace !== 'tagging') return undefined;

    void api?.ui?.setWorkspace?.({ workspace: 'tagging' }).catch(() => undefined);
    void openTagging();

    return undefined;
  }, [workspace, api, openTagging]);

  const enterTagging = () => setWorkspace('tagging');
  const leaveTagging = () => {
    // What was typed for the clip on screen is written as its draft before the screen goes
    void flushTagging();
    setWorkspace('today');
    void api?.ui?.setWorkspace?.({ workspace: 'today' }).catch(() => undefined);
  };

  if (!api) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-canvas p-6 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-control bg-primary text-label text-surface" aria-hidden="true">G1</span>
        <h1 className="text-title text-ink">{t('shell.noBridge.title')}</h1>
        <p className="max-w-xs text-body text-ink-secondary">{t('shell.noBridge.body')}</p>
      </div>
    );
  }

  const toastDone = (id: number) => setToasts((shown) => shown.filter((here) => here.id !== id));
  const over = <Toasts items={toasts} onDone={toastDone} />;

  // Until this install has said anything about itself, nothing is shown: a screen that is
  // replaced at once looks like a fault
  if (!status && !couldNotRead) return <div className="h-screen bg-canvas" aria-busy="true" />;

  if (!status) {
    return (
      <div className="flex h-screen flex-col bg-canvas">
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <h1 className="text-title text-ink">{t('shell.couldNotRead.title')}</h1>
          <p className="max-w-xs text-body text-ink-secondary">{t('shell.couldNotRead.body')}</p>
          <Button variant="primary" onClick={() => { void read(); }}>{t('shell.couldNotRead.tryAgain')}</Button>
        </main>
        {over}
      </div>
    );
  }

  // A fresh install, or one that has not yet said where its server is, goes through the first run
  if (status.onboarded === false) {
    // While the first run is being built, a screen can be opened directly: ?step=3
    const asked = import.meta.env.DEV ? Number(new URLSearchParams(window.location.search).get('step')) : NaN;

    return (
      <div>
        <OnboardingPage onDone={() => { void read(); }} startAt={asked >= 1 && asked <= 5 ? asked - 1 : 0} />
        <div>{over}</div>
      </div>
    );
  }

  const signedOut = !status.hasToken || status.tokenExpired === true;
  // Signed in, but this computer was never let in: the last screen of the first run is where that waits
  const notLetIn = !signedOut && (!status.device || status.device.state !== 'approved');
  const server: { tone: 'neutral' | 'success' | 'warning'; text: string } = !status.serverUrl
    ? { tone: 'neutral', text: t('shell.server.none') }
    : status.online ? { tone: 'success', text: t('shell.server.online') } : { tone: 'warning', text: t('shell.server.offline') };
  const meeting = status.activeEvent?.name ?? null;

  const page = signedOut
    ? <SignedOutPage reason={status.signedOutReason ?? null} onDone={() => { void read(); }} />
    : notLetIn
      ? <OnboardingPage onDone={() => { void read(); }} startAt={4} />
      : tab === 'today'
        ? <TodayPage today={today} meeting={meeting} undecided={Number(status.undecided ?? 0)} undecidedKnownBy={status.undecidedKnownBy ?? null} own={own} notes={notes} onNoteDismiss={(id) => setNotes((shown) => shown.filter((here) => here.id !== id))} onStartTagging={enterTagging} backupNotice={backupNotice(backup.view)} onGoSync={() => setTab('sync')} cleanupNotice={cleanupNotice(status.cleanup as CleanupStatus | null)} />
        : tab === 'sync'
          ? <SyncPage sync={sync} diagnostics={diagnostics} backup={backup} />
          : tab === 'issues'
            ? <IssuesPage />
            : <SettingsPage coreStatus={status} diagnostics={diagnostics} onSaved={() => { void read(); }} />;

  const header = (
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-primary text-label text-surface" aria-hidden="true">G1</span>
        <span className="leading-tight">
          <span className="block text-label text-ink">{t('brand.name')}</span>
          <span className="block text-caption text-ink-muted">{t('shell.caption')}</span>
        </span>
      </div>
      <div className="flex min-w-0 flex-col items-end gap-1">
        <StatusPill tone={server.tone}>{server.text}</StatusPill>
        {meeting && !signedOut && <span className="max-w-56 truncate text-caption text-ink-secondary">{meeting}</span>}
      </div>
    </header>
  );

  if (signedOut || notLetIn) {
    return (
      <div className="flex h-screen flex-col bg-canvas">
        {header}
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">{page}</main>
        {over}
      </div>
    );
  }

  // The tagging screen has the whole window: no sections around it, just the clips
  if (workspace === 'tagging') {
    return (
      <div className="flex h-screen flex-col bg-canvas">
        <TaggingPage tagging={tagging} platform={String(status.platform ?? '')} onLeave={leaveTagging} />
        {over}
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-canvas">
      {header}
      <Nav value={tab} onChange={setTab} issues={issues} sync={{ failed: sync.view?.counting.failed ?? 0, going: sync.view ? sync.view.counting.uploading + sync.view.counting.queued + sync.view.counting.waiting : 0 }} />
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {status.online === false && (
          <div className="px-4 pt-3">
            <InlineNotice role="status" tone="warning">{t('shell.offline')}</InlineNotice>
          </div>
        )}
        {page}
      </main>
      {over}
    </div>
  );
}
