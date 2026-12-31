import { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, protocol, shell, type IpcMainInvokeEvent, dialog, screen, safeStorage } from 'electron';
import os from 'os';
import path from 'path';
import { existsSync, promises as fs } from 'fs';
import { APP_NAME } from './core/constants';
import { apiUrlFor, settleServerUrl } from './core/config/serverConfig';
import { pinnedAgent } from './core/config/certificatePin';
import { applyStartAtLogin } from './core/device/autoStart';
import { claimSingleInstance } from './core/device/singleInstance';
import {
  askAgain,
  changeWorkingFolder,
  checkServer,
  createFolder,
  inspectFolder,
  joinServer,
  onboardingDefaults,
  signIn,
  trustServer,
  type OnboardingDeps,
} from './core/device/onboarding';
import type { DeviceDescription, Enrolment } from './core/device/enrolment';
import { DriveWatcher, listDrives, type Drive } from './core/drives';
import { Clearing, ClipRegistry, Ingest, sweepParts, workerRunner } from './core/ingest';
import { Cards, type Present as PresentCard } from './core/cards';
import type { Run } from './core/device/workingFolder';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { store } from './core/store';
import { getOrCreateDeviceId } from './core/deviceId';
import { ApiClient } from './core/apiClient';
import { clearToken, configureTokenStorage, fileSession, getToken, isTokenExpired, setToken } from './core/secureToken';
import { TokenRefresher, classifyRenewalError, type TokenState } from './core/tokenRefresh';
import { isFinalRejection, OfflineQueue } from './core/offlineQueue';
import { AuditLogger } from './core/auditLogger';
import { ConnectivityMonitor } from './core/connectivityMonitor';
import { DeviceConfig } from './core/config/deviceConfig';
import { DeviceHeartbeat, HEARTBEAT_EVERY_MS, type HeartbeatReport } from './core/device/heartbeat';
import { Cleanup, TRASH_FOLDER } from './core/cleanup';
import { systemVersion } from './core/device/deviceInfo';
import { IssueEngine, type Issue } from './core/issueEngine';
import { Drafts } from './core/tagging/drafts';
import { Tagging, type ClipView } from './core/tagging/queue';
import { playbackOf } from './core/tagging/playback';
import { readForm, extensionOf } from './core/tagging/template';
import { fileResponse } from './core/tagging/serve';
import { WORKSPACES, workspaceBounds, type Workspace } from './core/tagging/window';
import { UploadQueue, policyOf } from './core/sync/uploadQueue';
import { activityOf, sayLeaving } from './core/presence';
import { Uploads } from './core/sync/resume';
import { Backup, workerVerifier } from './core/backup';
import { ReportLine } from './core/ingest/reports';
import { Observation, hashInWorker } from './core/observe/observation';
import { OwnOversight } from './core/oversight/own';
import { DEFAULT_EXTENSIONS } from './core/ingest/listFiles';
import { FLOATING_FORM, floatingBounds } from './core/tagging/floating';

// The clips the window plays come through a way of the agent's own (core/tagging/serve.ts): the
// window asks for a clip by its id and never reads the disk itself. Said before the app is ready,
// as a way has to be.
protocol.registerSchemesAsPrivileged([{ scheme: 'gate1-clip', privileges: { standard: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
// A clip starts playing when the tagging screen opens it (04, section 7.2), without a click first
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWindow: BrowserWindow | null = null;
let mascotWindow: BrowserWindow | null = null;
let messageWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let api: ApiClient;
let heartbeatTimer: NodeJS.Timeout | null = null;
/** Cleaning this computer after a meeting closes (core/cleanup; 04, section 17), and whether the server's last heartbeat said it could touch this computer */
let cleanup: Cleanup | null = null;
let cleanupDue = false;
let queueDrainTimer: NodeJS.Timeout | null = null;
let isQuitting = false;

let offlineQueue: OfflineQueue;
let audit: AuditLogger;
let tokenRefresher: TokenRefresher;
let connectivity: ConnectivityMonitor;
let lastQueueDrainAtIso: string | null = null;
let lastOnline: boolean | null = null;

/** What the server tells this device, and the loop that says the device is there (core/config/deviceConfig, core/device/heartbeat) */
let deviceConfig: DeviceConfig;
let deviceHeartbeat: DeviceHeartbeat;
/** One round of the thirty seconds at a time: rounds never overlap */
let ticking = false;

const wasAutoStarted = process.argv.includes('--autostart');
/** The version people know the system by, where it differs from the kernel's: asked once at start */
let productVersion: string | null = null;

// One running instance (core/device/singleInstance.ts): a later launch quits after this one
// is brought forward. Claimed as early as possible, as Electron asks.
const isTheOne = claimSingleInstance(app, () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
});

/** What this install has told the window about itself, for the first run (core/device/onboarding.ts). */
/** Runs a command of the system and answers what it wrote */
const runCommand: Run = async (command, args) => (await promisify(execFile)(command, args)).stdout;

/** A card's move is written to the audit log and told to the window */
function tellOfCard(action: string, here: PresentCard, event: string): void {
  audit.info(action, { mountPoint: here.drive.mountPoint, label: here.sighting.label, cardId: here.card?.id ?? null, answer: here.answer.status });
  mainWindow?.webContents?.send(event, here);
}

/** Whether two paths name the same place, as a system writes it either way */
function samePlace(a: string, b: string): boolean {
  const fold = (value: string) => {
    const plain = process.platform === 'win32' ? value.toLowerCase() : value;

    return plain.replace(/[\\/]+$/, '').replace(/\\/g, '/');
  };

  return fold(a) === fold(b);
}

/** The mounted volumes of this computer, with their room (core/drives) */
function drivesOfThisComputer() {
  return listDrives({ platform: process.platform, run: runCommand, stat: (target) => fs.statfs(target) });
}

function onboardingDeps(): OnboardingDeps {
  return {
    api,
    settings: { get: () => store.get('config'), set: (config) => store.set('config', config) },
    deviceId: getOrCreateDeviceId,
    appVersion: app.getVersion(),
    platform: process.platform,
    home: app.getPath('home'),
    productVersion,
    run: runCommand,
  };
}

/** This computer as it last asked to join, so that the fifth screen can ask again while it waits. */
let joiningDevice: DeviceDescription | null = null;

/**
 * This computer has joined, or is waiting to: remembered here, and once it is let in the
 * agent's work starts, as it did after the old registration.
 */
function deviceJoined(enrolment: Enrolment): void {
  if ((enrolment.state !== 'approved' && enrolment.state !== 'pending') || !enrolment.agentId) return;

  const { agentId, state } = enrolment;

  store.set('agentId', agentId);
  store.set('device', { agentId, state, joinedAtIso: store.get('device')?.joinedAtIso ?? new Date().toISOString() });
  audit.info(state === 'approved' ? 'device.joined' : 'device.waiting_for_approval', { agentId });

  if (state !== 'approved') return;

  void drainQueueOnce();
  void deviceConfig.refresh();
  updateMascotConnectivity();
}

/** The first run's channels (04, section 11). Each does one screen's work and answers with its result. */
function registerOnboardingIpc() {
  ipcMain.handle('onboarding:defaults', () => onboardingDefaults(onboardingDeps()));
  ipcMain.handle('onboarding:check-server', (_evt: IpcMainInvokeEvent, payload: { serverUrl: string }) => checkServer(onboardingDeps(), payload?.serverUrl ?? ''));
  ipcMain.handle('onboarding:trust-server', (_evt: IpcMainInvokeEvent, payload: { serverUrl: string; fingerprint: string | null }) => trustServer(onboardingDeps(), payload));
  ipcMain.handle('onboarding:sign-in', (_evt: IpcMainInvokeEvent, payload: { email: string; password: string }) => signIn(onboardingDeps(), {
    email: payload?.email ?? '',
    password: payload?.password ?? '',
    keepSession: keepSignIn,
  }));
  ipcMain.handle('onboarding:inspect-folder', (_evt: IpcMainInvokeEvent, payload: { folder: string }) => inspectFolder(onboardingDeps(), payload?.folder ?? ''));
  ipcMain.handle('onboarding:create-folder', async (_evt: IpcMainInvokeEvent, payload: { folder: string }) => {
    try {
      return { ok: true, report: await createFolder(onboardingDeps(), payload?.folder ?? '') };
    } catch (error) {
      return { ok: false, message: (error as Error)?.message ?? 'The folder could not be made.' };
    }
  });

  ipcMain.handle('onboarding:choose-folder', async (_evt: IpcMainInvokeEvent, payload: { current?: string } = {}) => {
    const options: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose the working folder',
      defaultPath: payload?.current || undefined,
    };
    const chosen = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);

    if (chosen.canceled || chosen.filePaths.length === 0) return { ok: true, cancelled: true, folder: null };

    return { ok: true, cancelled: false, folder: chosen.filePaths[0] };
  });

  ipcMain.handle('onboarding:enrol', async (_evt: IpcMainInvokeEvent, payload: { name: string; startAtLogin: boolean; workingFolder: string }) => {
    const result = await joinServer(onboardingDeps(), {
      ...payload,
      applyAutoStart: (enabled) => app.isPackaged
        ? applyStartAtLogin({ app, platform: process.platform, enabled, appName: APP_NAME, execPath: process.execPath })
        : Promise.resolve({ ok: true as const }),
    });

    joiningDevice = result.device;
    deviceJoined(result.enrolment);

    return result;
  });

  ipcMain.handle('onboarding:approval', async () => {
    if (!joiningDevice) return { state: 'refused', reason: 'server', message: 'This computer has not asked to join.' };

    const enrolment = await askAgain(onboardingDeps(), joiningDevice);

    deviceJoined(enrolment);

    return enrolment;
  });
}

/** The server's API as this install has it, or null until a server is chosen: nothing is sent before that. */
function currentApiUrl(): string | null {
  const set = store.get('config')?.serverUrl;

  return set ? apiUrlFor(set) : null;
}
let lastTrayStatusLabel: string | null = null;

type CoreUiState =
  | 'IDLE'
  | 'SD_DETECTED'
  | 'SESSION_ACTIVE'
  | 'COPYING_IN_PROGRESS'
  | 'ATTENTION_REQUIRED'
  | 'ISSUE_RECORDED'
  | 'SD_REMOVAL_CHECK'
  | 'EARLY_REMOVAL_CONFIRMED'
  | 'BACKUP_IN_PROGRESS'
  | 'SESSION_CLOSED'
  | 'RETENTION_PENDING';

let uiState: CoreUiState = 'IDLE';
let uiStatePrev: CoreUiState = 'IDLE';
let uiStateAutoRevertTimer: NodeJS.Timeout | null = null;
let lastNotifiedCriticalIssueId: string | null = null;

function getCurrentActivity(): string {
  // What is under way now, in the window's own terms (core/presence.ts); the mascot's states are moments of
  // notice, not what the person is doing
  return activityOf({
    session: ingest?.view() ?? null,
    uploading: sync?.view().counting.uploading ?? 0,
    toName: tagging?.undecided() ?? 0,
  });
}

let lastMascotNet: boolean | null = null;
let lastNetBubbleAtMs = 0;
/** What the last bubble said, so that the one it replaces is not hidden by a later call with other words */
let pendingBubbleReason: string | null = null;

function setMascotState(state: CoreUiState): void {
  if (!mascotWindow) return;
  void mascotWindow.webContents.executeJavaScript(
    `try { document.documentElement.dataset.state = ${JSON.stringify(state)}; } catch {}`,
    true
  );
}

function setMascotLoopPulse(kind: 'none' | 'copying' | 'backup'): void {
  if (!mascotWindow) return;
  void mascotWindow.webContents.executeJavaScript(
    `try { document.documentElement.dataset.loop = ${JSON.stringify(kind === 'none' ? '' : kind)}; } catch {}`,
    true
  );
}

/** The mascot's state, a bubble of a few seconds, and a way back to the state before. Nothing stops for a decision now: the window asks in its own screens (2.9). */
function setUiState(next: CoreUiState, opts?: { bubbleTitle?: string; bubbleSub?: string; bubbleMs?: number; autoOpenWindow?: boolean; revertToPrevMs?: number }) {
  if (uiStateAutoRevertTimer) {
    clearTimeout(uiStateAutoRevertTimer);
    uiStateAutoRevertTimer = null;
  }

  uiStatePrev = uiState;
  uiState = next;

  setMascotState(uiState);
  setMascotAttention(false);
  setMascotLoopPulse('none');

  if (opts?.bubbleTitle || opts?.bubbleSub) {
    showMessageBubble(opts?.bubbleTitle ?? '', opts?.bubbleSub ?? '', opts?.bubbleMs ?? null);
  }

  if (opts?.autoOpenWindow && mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }

  if (opts?.revertToPrevMs != null) {
    uiStateAutoRevertTimer = setTimeout(() => {
      uiStateAutoRevertTimer = null;
      uiState = uiStatePrev;
      setMascotState(uiState);
    }, opts.revertToPrevMs);
  }
}

async function sendCriticalIssueToServer(issue: Issue): Promise<'sent' | 'queued_offline' | 'queued_retry' | 'skipped'> {
  if (issue.severity !== 'error') return 'skipped';
  const deviceId = getOrCreateDeviceId();
  const ping = connectivity.getSnapshot();

  const serverPayload = {
    device_id: deviceId,
    issue_id: issue.id,
    severity: issue.severity,
    code: issue.code,
    message: issue.message,
    data: issue.data ?? null,
    created_at_iso: issue.createdAtIso,
    // The earlier agent's report of an issue named the copy it belonged to; a card's copy is the ingest's now
    server_session_id: null,
    event_id: null,
  };

  const endpoint = '/issues/report';

  if (!ping.online) {
    offlineQueue.enqueue({ endpoint, method: 'POST', payload: serverPayload });
    audit.warn('issues.critical_queued_offline', { issueId: issue.id });
    return 'queued_offline';
  }

  try {
    await api.reportIssue(serverPayload);
    audit.info('issues.critical_sent', { issueId: issue.id });
    return 'sent';
  } catch (e: any) {
    offlineQueue.enqueue({ endpoint, method: 'POST', payload: serverPayload });
    audit.warn('issues.critical_failed_queued', { issueId: issue.id, reason: e?.message ?? 'unknown' });
    return 'queued_retry';
  }
}

/** What is plugged in, on every system (core/drives) */
let driveWatcher: DriveWatcher | null = null;
/** The copy session under way, or the last one (core/ingest) */
let ingest: Ingest | null = null;
/** Clearing a card once its copies are verified here (core/ingest/clear.ts) */
let clearing: Clearing | null = null;
/** The clip registry (04, section 12): what this computer holds */
let clips: ClipRegistry | null = null;
/** Tagging those clips: the list, the drafts, a save (core/tagging) */
let tagging: Tagging | null = null;
/** The clips going to the server (core/sync/uploadQueue.ts; 04, section 8): named copies, the oldest renamed first */
let sync: UploadQueue | null = null;
/** The working folder watched (core/observe/observation.ts; 04, section 9): what appears in it, what is renamed, what is gone */
let observation: Observation | null = null;
/** What the server counts for this editor and what it has told them (core/oversight/own.ts; 05, sections 3.6 and 5) */
let own: OwnOversight | null = null;
/** The small form beside the system's player (core/tagging/floating.ts): one at a time; the form says when it is done */
let floatingForm: BrowserWindow | null = null;
let floatingFormClip: string | null = null;
/** Which of them are camera cards, as the server knows them (core/cards) */
let cards: Cards | null = null;

/** A backup disk at this desk (core/backup; 04, section 16) */
let backup: Backup | null = null;

let issueEngine: IssueEngine | null = null;

function toggleMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

function setMascotAttention(active: boolean): void {
  if (!mascotWindow) return;
  void mascotWindow.webContents.executeJavaScript(
    `try {
      document.documentElement.dataset.attn = ${active ? `'1'` : `''`};
      const m = document.getElementById('m');
      const src = ${active ? 'window.__mascot?.attn' : 'window.__mascot?.normal'};
      if (m && src) m.src = src;
    } catch {}`,
    true
  );
}

function pulseMascot(kind: 'copy' | 'heartbeat' | 'sd' | 'binding' | 'issues'): void {
  if (!mascotWindow) return;
  void mascotWindow.webContents.executeJavaScript(
    `try {
      const k = ${JSON.stringify(kind)};
      document.documentElement.dataset.pulse = k;
      setTimeout(() => { try { if (document.documentElement.dataset.pulse === k) document.documentElement.dataset.pulse=''; } catch {} }, 420);
    } catch {}`,
    true
  );
}

function setMascotOnlineState(online: boolean | null): void {
  if (!mascotWindow) return;
  const v = online === null ? '' : online ? 'online' : 'offline';
  void mascotWindow.webContents.executeJavaScript(
    `try { document.documentElement.dataset.net = ${JSON.stringify(v)}; } catch {}`,
    true
  );
}

function updateMascotConnectivity(): void {
  const ping = connectivity?.getSnapshot?.();
  const online = ping ? !!ping.online : null;
  setMascotOnlineState(online);

  // Transition bubbles (throttled)
  const nowMs = Date.now();
  if (online !== null && lastMascotNet !== null && online !== lastMascotNet && nowMs - lastNetBubbleAtMs > 12_000) {
    lastNetBubbleAtMs = nowMs;
    if (!online) {
      showMessageBubble('Offline.', 'Saving locally until internet returns.', 4200);
    } else {
      showMessageBubble('Back online.', 'Syncing now.', 3500);
    }
  }
  lastMascotNet = online;
}

function ensureMascotWindow(): void {
  const force = process.env.FORCE_FLOATING_MASCOT === '1';
  if (process.platform !== 'win32' && !force) return;
  if (mascotWindow) return;

  const size = 96;
  mascotWindow = new BrowserWindow({
    width: size,
    height: size,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: true,
    focusable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  
  // Set to screen-saver level to stay on top of all windows including fullscreen
  mascotWindow.setAlwaysOnTop(true, 'screen-saver');

  const mascotSvgNormal = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#111827"/>
      <stop offset="1" stop-color="#4f46e5"/>
    </linearGradient>
    <linearGradient id="g2" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#a5b4fc"/>
      <stop offset="1" stop-color="#60a5fa"/>
    </linearGradient>
  </defs>
  <path d="M140 210c0-64 52-116 116-116s116 52 116 116v86c0 64-52 116-116 116s-116-52-116-116v-86z" fill="url(#g1)"/>
  <circle cx="212" cy="240" r="22" fill="#ffffff"/>
  <circle cx="300" cy="240" r="22" fill="#ffffff"/>
  <circle cx="212" cy="240" r="10" fill="#111827"/>
  <circle cx="300" cy="240" r="10" fill="#111827"/>
  <path d="M206 304c18 18 42 28 70 28 28 0 52-10 70-28" fill="none" stroke="#ffffff" stroke-width="14" stroke-linecap="round"/>
  <path d="M154 196c10-28 28-48 54-60" fill="none" stroke="url(#g2)" stroke-width="14" stroke-linecap="round"/>
  <path d="M358 196c-10-28-28-48-54-60" fill="none" stroke="url(#g2)" stroke-width="14" stroke-linecap="round"/>
</svg>`;

  const mascotSvgAttn = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7c2d12"/>
      <stop offset="1" stop-color="#f97316"/>
    </linearGradient>
    <linearGradient id="g2" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#fdba74"/>
      <stop offset="1" stop-color="#fb7185"/>
    </linearGradient>
  </defs>
  <path d="M140 210c0-64 52-116 116-116s116 52 116 116v86c0 64-52 116-116 116s-116-52-116-116v-86z" fill="url(#g1)"/>
  <circle cx="212" cy="240" r="22" fill="#ffffff"/>
  <circle cx="300" cy="240" r="22" fill="#ffffff"/>
  <circle cx="212" cy="240" r="10" fill="#111827"/>
  <circle cx="300" cy="240" r="10" fill="#111827"/>
  <path d="M206 304c18 18 42 28 70 28 28 0 52-10 70-28" fill="none" stroke="#ffffff" stroke-width="14" stroke-linecap="round"/>
  <path d="M154 196c10-28 28-48 54-60" fill="none" stroke="url(#g2)" stroke-width="14" stroke-linecap="round"/>
  <path d="M358 196c-10-28-28-48-54-60" fill="none" stroke="url(#g2)" stroke-width="14" stroke-linecap="round"/>
</svg>`;

  const svgDataUrlNormal = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(mascotSvgNormal)}`;
  const svgDataUrlAttn = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(mascotSvgAttn)}`;
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <script>
      window.__mascot = { normal: ${JSON.stringify(svgDataUrlNormal)}, attn: ${JSON.stringify(svgDataUrlAttn)} };
    </script>
    <style>
      html, body { width: 100%; height: 100%; margin: 0; background: transparent; }
      .wrap { width: 100%; height: 100%; display: grid; place-items: center; cursor: pointer; }
      img { width: 88px; height: 88px; filter: drop-shadow(0 10px 14px rgba(0,0,0,0.25)); user-select: none; -webkit-user-drag: none; }

      /* idle float */
      @keyframes floaty { 0% { transform: translateY(0px); } 50% { transform: translateY(-3px); } 100% { transform: translateY(0px); } }
      #m { animation: floaty 2.6s ease-in-out infinite; }

      /* Connectivity color rule:
         - blue default
         - green when live + online
         - red when offline
      */
      html[data-net="offline"] #m { filter: drop-shadow(0 0 16px rgba(239,68,68,0.95)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html[data-net="online"][data-live="1"] #m { filter: drop-shadow(0 0 16px rgba(34,197,94,0.95)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html[data-net="online"]:not([data-live="1"]) #m { filter: drop-shadow(0 0 14px rgba(59,130,246,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }

      /* authoritative state tints (suppressed by attention which swaps src and adds its own glow) */
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="IDLE"] #m { filter: drop-shadow(0 10px 14px rgba(0,0,0,0.25)) saturate(0.95); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="SD_DETECTED"] #m { filter: drop-shadow(0 0 14px rgba(59,130,246,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="SESSION_ACTIVE"] #m { filter: drop-shadow(0 0 12px rgba(59,130,246,0.75)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="COPYING_IN_PROGRESS"] #m { filter: drop-shadow(0 0 14px rgba(245,158,11,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="BACKUP_IN_PROGRESS"] #m { filter: drop-shadow(0 0 14px rgba(168,85,247,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="SD_REMOVAL_CHECK"] #m { filter: drop-shadow(0 0 14px rgba(249,115,22,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="EARLY_REMOVAL_CONFIRMED"] #m { filter: drop-shadow(0 0 16px rgba(239,68,68,0.9)) drop-shadow(0 10px 16px rgba(0,0,0,0.25)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="SESSION_CLOSED"] #m { filter: drop-shadow(0 0 14px rgba(34,197,94,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }
      html:not([data-attn="1"]):not([data-net="offline"]):not([data-live="1"])[data-state="RETENTION_PENDING"] #m { filter: drop-shadow(0 0 14px rgba(234,179,8,0.85)) drop-shadow(0 10px 14px rgba(0,0,0,0.22)); }

      /* quick pulses */
      @keyframes pop { 0% { transform: scale(1); } 35% { transform: scale(1.06); } 100% { transform: scale(1); } }
      html[data-pulse="copy"] #m { animation: pop 0.42s ease-out 1; }
      html[data-pulse="heartbeat"] #m { animation: pop 0.42s ease-out 1; }
      html[data-pulse="sd"] #m { animation: pop 0.42s ease-out 1; }
      html[data-pulse="binding"] #m { animation: pop 0.42s ease-out 1; }
      html[data-pulse="issues"] #m { animation: pop 0.42s ease-out 1; }

      /* slow loop pulses for ongoing work */
      @keyframes slowPulse { 0% { transform: scale(1); } 50% { transform: scale(1.03); } 100% { transform: scale(1); } }
      html[data-loop="copying"] #m { animation: slowPulse 1.25s ease-in-out infinite; }
      html[data-loop="backup"] #m { animation: slowPulse 1.6s ease-in-out infinite; }

      /* attention wiggle + glow */
      @keyframes wiggle { 0% { transform: translateY(0px) rotate(0deg); } 25% { transform: translateY(-2px) rotate(-2deg); } 50% { transform: translateY(0px) rotate(2deg); } 75% { transform: translateY(-2px) rotate(-2deg); } 100% { transform: translateY(0px) rotate(0deg); } }
      html[data-attn="1"] #m { animation: wiggle 0.55s ease-in-out infinite; filter: drop-shadow(0 0 14px rgba(249,115,22,0.95)) drop-shadow(0 10px 16px rgba(0,0,0,0.25)); }
    </style>
  </head>
  <body>
    <div class="wrap" onclick="window.gate1?.ui?.toggleMainWindow?.()">
      <img id="m" src="${svgDataUrlNormal}" alt="Gate1" />
    </div>
  </body>
</html>`;

  void mascotWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  try {
    mascotWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }

  const position = () => {
    const display = screen.getPrimaryDisplay();
    const wa = display.workArea;
    const margin = 12;
    const x = wa.x + wa.width - size - margin;
    const y = wa.y + wa.height - size - margin;
    mascotWindow?.setPosition(x, y, false);
    if (messageWindow) {
      // message bubble above mascot
      const msgW = 260;
      const msgH = 72;
      const msgX = wa.x + wa.width - msgW - margin;
      const msgY = y - msgH - 10;
      messageWindow.setBounds({ x: msgX, y: msgY, width: msgW, height: msgH }, false);
    }
  };

  position();
  screen.on('display-metrics-changed', position);
  screen.on('display-added', position);
  screen.on('display-removed', position);

  mascotWindow.on('closed', () => {
    mascotWindow = null;
  });

  ensureMessageWindow();

  // Heartbeat tint (lightweight polling)
  const pingTimer = setInterval(() => {
    if (!mascotWindow) return;
    updateMascotConnectivity();
    pulseMascot('heartbeat');
  }, 2500);

  mascotWindow.on('closed', () => {
    clearInterval(pingTimer);
  });
}

function ensureMessageWindow(): void {
  const force = process.env.FORCE_FLOATING_MASCOT === '1';
  if (process.platform !== 'win32' && !force) return;
  if (messageWindow) return;

  messageWindow = new BrowserWindow({
    width: 260,
    height: 72,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      html, body { width: 100%; height: 100%; margin: 0; background: transparent; }
      .bubble { height: 100%; width: 100%; display: flex; align-items: center; gap: 10px; padding: 10px 12px; box-sizing: border-box;
        border-radius: 18px; border: 1px solid rgba(229,231,235,0.9); background: rgba(255,255,255,0.92);
        box-shadow: 0 18px 40px rgba(0,0,0,0.22); cursor: pointer; }
      .dot { width: 10px; height: 10px; border-radius: 999px; background: #f97316; box-shadow: 0 0 0 4px rgba(249,115,22,0.18); }
      .t { font-family: Arial, sans-serif; font-weight: 800; color: #111827; line-height: 1.1; }
      .s { font-family: Arial, sans-serif; font-size: 12px; color: #6b7280; margin-top: 2px; }
    </style>
  </head>
  <body>
    <div class="bubble" onclick="window.gate1?.ui?.toggleMainWindow?.()">
      <div class="dot"></div>
      <div>
        <div class="t" id="title">Attention</div>
        <div class="s" id="sub">Click to open</div>
      </div>
    </div>
  </body>
</html>`;

  void messageWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  messageWindow.webContents.on('did-finish-load', () => {
    if (!messageWindow) return;
    if (pendingBubbleReason) {
      // update title/sub then show
      void messageWindow.webContents.executeJavaScript(
        `try { const t=document.getElementById('title'); const s=document.getElementById('sub'); if(t) t.textContent='Attention'; if(s) s.textContent=${JSON.stringify(pendingBubbleReason)}; } catch {}`,
        true
      );
      messageWindow.show();
    }
  });

  try {
    messageWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }

  // initial position will be set by mascot window positioner if available
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const margin = 12;
  const msgX = wa.x + wa.width - 260 - margin;
  const msgY = wa.y + wa.height - 72 - 96 - 22;
  messageWindow.setPosition(msgX, msgY, false);

  messageWindow.on('closed', () => {
    messageWindow = null;
  });
}

function showMessageBubble(title: string, sub: string, autoHideMs: number | null): void {
  pendingBubbleReason = sub;
  if (!messageWindow) {
    ensureMessageWindow();
    // will show on did-finish-load
    return;
  }
  void messageWindow.webContents.executeJavaScript(
    `try { const t=document.getElementById('title'); const s=document.getElementById('sub'); if(t) t.textContent=${JSON.stringify(title)}; if(s) s.textContent=${JSON.stringify(sub)}; } catch {}`,
    true
  );

  // show reliably (showInactive can be unreliable on mac)
  messageWindow.show();

  if (autoHideMs != null && autoHideMs > 0) {
    setTimeout(() => {
      if (!messageWindow) return;
      if (pendingBubbleReason === sub) hideMessageBubble();
    }, autoHideMs);
  }
}

function hideMessageBubble(): void {
  messageWindow?.hide();
  pendingBubbleReason = null;
}

/** What the device says of itself with every heartbeat (03, section 2): its disk and its versions, and what it is doing. */
async function heartbeatReport(): Promise<HeartbeatReport> {
  const workingRoot = store.get('config')?.workingRoot;
  let freeMb: number | undefined;

  if (workingRoot) {
    try {
      const space = await fs.statfs(workingRoot);
      freeMb = Math.floor((space.bavail * space.bsize) / 1_000_000);
    } catch {
      // Nothing is said of a disk that cannot be asked; the server keeps what it was told
    }
  }

  // What was found about the disk when the folder was chosen (core/device/onboarding.ts)
  const facts = store.get('config')?.diskFacts;

  return {
    disk: { type: facts?.type, free_mb: freeMb },
    encryption_enabled: !facts || facts.encryption === 'unknown' ? undefined : facts.encryption === 'on',
    app_version: app.getVersion(),
    os_version: systemVersion(process.platform, os.release(), productVersion ?? undefined),
    latency_ms: connectivity.getSnapshot().latencyMs ?? undefined,
    // Copies under way, clips going up, and clips waiting to (the queue's count as it stands)
    counts: {
      copying: ingest?.view()?.state === 'copying' ? 1 : 0,
      uploading: sync?.view().counting.uploading ?? 0,
      queued_uploads: (({ queued, waiting }) => queued + waiting)(sync?.view().counting ?? { queued: 0, waiting: 0 }),
    },
  };
}

/**
 * What the agent does every thirty seconds while it runs (03, section 2): the sign-in is kept
 * fresh, the mascot and the log follow the connection, and a device that is signed in, let in
 * and online says it is there. The answer carries the version of what the server tells devices;
 * one that differs from the answer kept asks for it again.
 */
async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;

  try {
    // The sign-in token is replaced here once it is past half its life
    await tokenRefresher.ensureFresh();

    // Keep mascot connectivity state fresh even when the main window isn't open.
    updateMascotConnectivity();

    const ping = connectivity.getSnapshot();

    if (lastOnline === null) {
      lastOnline = ping.online;
    } else if (!lastOnline && ping.online) {
      lastOnline = true;
      audit.info('connectivity.reconnected');
      void drainQueueOnce();
    } else if (lastOnline && !ping.online) {
      lastOnline = false;
      audit.warn('connectivity.offline');
    }

    const token = await getToken();
    if (!ping.online || !token || isTokenExpired(token.expiryIso) || store.get('device')?.state !== 'approved') return;

    await deviceHeartbeat.beat();

    // What is still waiting for this editor, so that Today's number is never half a minute old
    const listed = await tagging?.list();

    // Copies named here whose telling did not arrive, or whose name is not so yet (3.3)
    void tagging?.settle();

    // The working folder looked at: a file put in, a file renamed in the folder, a copy gone (3.5)
    void observation?.look();

    // What the server says may be cleaned on this computer is done, when it says anything may (04, section 17)
    if (cleanupDue) void cleanup?.due();

    // The person's own numbers as the server counts them (05, section 3.6), and a leader's nudge shown at once
    void own?.refresh();

    // The queue of what goes up follows the server's list of the meeting's clips (a clip it has is
    // stored, one it no longer queues goes for nothing), and is woken: what waits is asked for again
    if (listed?.ok && listed.from === 'server') {
      sync?.rebuild(listed.clips.map((clip) => ({ mediaId: clip.mediaId, status: clip.status, storageState: clip.storageState })), deviceConfig.meeting()?.code ?? null);
    }

    // Whether the person is at work and at what, for the dashboard's lists of who is online (Groups,
    // Shifts, the day's productivity), which the server judges from this word within five minutes
    try {
      await api.userHeartbeat({ activity: getCurrentActivity() });
    } catch {
      // The next round says it again
    }
  } catch (e) {
    audit.warn('core.tick_failed', { reason: (e as { message?: string })?.message ?? 'unknown' });
  } finally {
    ticking = false;
  }
}

async function drainQueueOnce(): Promise<void> {
  const ping = connectivity.getSnapshot();
  if (!ping.online) return;

  // What a copy session still owes the server goes first, in its order
  void ingest?.flush();

  // A backup disk that is here is asked about again, and what its run wrote is sent
  void backup?.back();

  // The cleanup asks for its plan again at the next word
  cleanup?.back();

  // And what waits to go up is asked for again
  sync?.kick();

  // What is left in the queue is the earlier agent's own reports (a critical issue, its heartbeat)
  const result = await offlineQueue.drain({
    isOnline: () => true,
    maxProcessed: 20,
    timeBudgetMs: 1200,
    onDropped: (item, error) => {
      const status = (error as any)?.response?.status ?? null;
      audit.warn('queue.item_dropped', { endpoint: item.endpoint, id: item.id, attempts: item.attempts, status });
    },
    send: async (item) => {
      await api.request({ method: item.method, url: item.endpoint, data: item.payload, headers: item.headers, timeoutMs: 20000 });
      audit.info('queue.item_sent', { endpoint: item.endpoint, id: item.id });
    },
  });

  if (result.processed > 0) {
    lastQueueDrainAtIso = new Date().toISOString();
  }
}

/** The window's size for what it shows (core/tagging/window.ts): small beside the work, or room for a player and a form. */
function setWorkspace(workspace: Workspace): void {
  if (!mainWindow) return;

  const made = WORKSPACES[workspace];
  const workArea = screen.getDisplayMatching(mainWindow.getBounds()).workArea;

  // Resizable first, since some systems keep a fixed window's size fixed
  mainWindow.setResizable(true);
  mainWindow.setMinimumSize(made.minWidth, made.minHeight);
  mainWindow.setBounds(workspaceBounds(workspace, mainWindow.getBounds(), workArea), true);
  mainWindow.setResizable(made.resizable);
}

/**
 * The small form beside the system's player (04, section 7.3), opened for a clip the window's own
 * player cannot play. One at a time: asked for again, it is shown and goes to that clip. When it
 * goes, the window is told which clip it was on, and takes the work up from there.
 */
function openFloatingForm(mediaId: string): void {
  if (floatingForm) {
    floatingFormClip = mediaId;
    floatingForm.webContents.send('floating:show', { mediaId });
    floatingForm.show();
    floatingForm.focus();

    return;
  }

  const display = mainWindow ? screen.getDisplayMatching(mainWindow.getBounds()) : screen.getPrimaryDisplay();
  const query = { floating: 'tagging', clip: mediaId };

  floatingFormClip = mediaId;
  floatingForm = new BrowserWindow({
    ...floatingBounds(display.workArea),
    minWidth: FLOATING_FORM.minWidth,
    minHeight: FLOATING_FORM.minHeight,
    title: `${APP_NAME} — Tagging`,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Above the player, a fullscreen one too
  floatingForm.setAlwaysOnTop(true, 'floating');
  floatingForm.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const devUrl = process.env.VITE_DEV_SERVER_URL;

  if (devUrl) void floatingForm.loadURL(`${devUrl.replace(/\/$/, '')}/?floating=tagging&clip=${encodeURIComponent(mediaId)}`);
  else void floatingForm.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query });

  floatingForm.once('ready-to-show', () => floatingForm?.show());
  floatingForm.on('closed', () => {
    floatingForm = null;

    const wasOn = floatingFormClip;

    floatingFormClip = null;
    mainWindow?.webContents.send('tagging:floating', { open: false, mediaId: wasOn });
  });
  mainWindow?.webContents.send('tagging:floating', { open: true, mediaId });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    ...WORKSPACES.today,
    resizable: false,
    show: process.platform !== 'win32',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    console.log(`[ui] loading dev renderer: ${devUrl}`);
    void mainWindow.loadURL(devUrl);
  } else {
    console.log('[ui] loading prod renderer file');
    void mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  }

  mainWindow.on('close', (e) => {
    const cfg = store.get('config');
    const minimizeToTray = cfg?.minimizeToTray !== false;

    if (minimizeToTray && !isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function getTrayStatusLabel(): string {
  const snap = connectivity?.getSnapshot();
  const online = snap?.online ?? false;
  const latency = snap?.latencyMs;
  const q = offlineQueue?.size?.() ?? 0;

  if (!online) return `${APP_NAME} — Offline — Queue: ${q}`;
  if (latency == null) return `${APP_NAME} — Online — Queue: ${q}`;
  return `${APP_NAME} — Online (${latency}ms) — Queue: ${q}`;
}

function updateTrayMenu(): void {
  if (!tray) return;

  const label = getTrayStatusLabel();
  if (label === lastTrayStatusLabel) return;
  lastTrayStatusLabel = label;

  const contextMenu = Menu.buildFromTemplate([
    { label, enabled: false },
    { type: 'separator' },
    {
      label: 'Show',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: 'Hide',
      click: () => {
        mainWindow?.hide();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function ensureTray() {
  if (tray) return;

  // Reuse existing repo asset for dev; packaging will ship a dedicated icon later.
  // This keeps the agent usable without adding new binary assets yet.
  const iconCandidates = [
    path.join(app.getAppPath(), '..', 'desktop-agent', 'assets', 'tray-icon.png'),
    path.join(app.getAppPath(), 'assets', 'tray-icon.png'),
    path.join(process.cwd(), 'desktop-agent', 'assets', 'tray-icon.png'),
  ];

  let icon = nativeImage.createEmpty();
  for (const p of iconCandidates) {
    try {
      if (existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) {
          icon = img;
          break;
        }
      }
    } catch {
      // ignore
    }
  }

  tray = new Tray(icon);
  tray.setToolTip(APP_NAME);

  updateTrayMenu();

  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.hide();
    else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

/**
 * Keeps a sign-in token where the rest of the agent finds it: in the system
 * keychain, with its life, and in the header of every request.
 */
async function keepSignIn(state: TokenState): Promise<void> {
  await setToken(state.token, new Date(state.expiresAtMs).toISOString());
  store.set('tokenLifetimeSec', Math.round(state.lifetimeMs / 1000));
  api.setToken(state.token);
}

/**
 * The server will not take this sign-in any more, so nothing can be sent
 * until the person signs in again. They are told in the window and by the
 * mascot, which is visible even when the window is closed.
 */
async function endSignIn(reason: string): Promise<void> {
  await clearToken();
  api.setToken(null);
  updateMascotConnectivity();
  // Kept until the person signs in again, so the window can say why whenever it is opened
  store.set('signedOutReason', reason);
  audit.warn('auth.signed_out', { reason });
  showMessageBubble('Signed out', 'Open Gate 1 to sign in again.', 8000);
}

async function initCore() {
  // The sign-in is kept with the operating system's own safe storage, in one file (core/secureToken.ts)
  const sessions = configureTokenStorage({ safe: safeStorage, file: fileSession(path.join(app.getPath('userData'), 'session')) });

  // Where the server is (core/config/serverConfig.ts): the address set before, else the cloud
  // for an install that was at work there before addresses became settings, until the first
  // run asks. Such an install is known by its sign-in or by the agent it registered as, and
  // never sees the first run. Every connection believes the authority the person trusted, and no other.
  store.set('config', settleServerUrl(store.get('config'), Boolean(await getToken()) || Boolean(store.get('agentId'))));
  const settings = store.get('config');
  const pin = settings.certificate;

  api = new ApiClient(settings.serverUrl ? apiUrlFor(settings.serverUrl) : null, undefined, pin ? { httpsAgent: pinnedAgent(pin.caPem) } : {});

  // What the server tells this device, kept from one run to the next. Every heartbeat's answer
  // says whether it changed; then it is asked for again (core/config/deviceConfig, core/device/heartbeat)
  deviceConfig = new DeviceConfig({
    fetch: () => api.deviceConfig(),
    read: () => store.get('deviceConfig'),
    keep: (answer) => store.set('deviceConfig', answer),
    onFailure: (error) => audit.warn('device.config_unheard', { reason: (error as { message?: string })?.message ?? String(error) }),
  });
  deviceHeartbeat = new DeviceHeartbeat({
    send: (report) => api.deviceHeartbeat(report),
    report: heartbeatReport,
    heard: (version, answer) => {
      if (deviceConfig.stale(version)) void deviceConfig.refresh();

      // Whether the cleanup could touch this computer comes with the answer, so a plan is asked for only when it may (04, section 17)
      const due = answer?.cleanup_due === true;

      if (due !== cleanupDue) {
        cleanupDue = due;
        if (due) cleanup?.back();
      }
    },
    log: (action, detail) => audit.warn(action, detail),
  });

  // The sign-in token is replaced before it runs out, and once more when the
  // server refuses it, so that a session in progress never stops syncing.
  tokenRefresher = new TokenRefresher({
    read: async () => {
      const saved = await getToken();
      if (!saved) return null;

      return {
        token: saved.token,
        expiresAtMs: Date.parse(saved.expiryIso),
        lifetimeMs: (store.get('tokenLifetimeSec') ?? 3600) * 1000,
      };
    },
    renew: async (token) => {
      try {
        const authorization = await api.renewSignIn(token);

        audit.info('auth.token_renewed', { expiresInSec: authorization.expires_in });

        return {
          token: authorization.token,
          expiresAtMs: Date.now() + authorization.expires_in * 1000,
          lifetimeMs: authorization.expires_in * 1000,
        };
      } catch (err: any) {
        return classifyRenewalError(err);
      }
    },
    save: (state) => keepSignIn(state),
    signedOut: (reason) => endSignIn(reason),
  });
  api.renewToken = () => tokenRefresher.afterUnauthorized();

  if (process.platform === 'darwin') {
    try {
      productVersion = (await promisify(execFile)('sw_vers', ['-productVersion'])).stdout.trim();
    } catch {
      // Not said, and not needed: the kernel's version is named instead
    }
  }

  // Start at login, on by default, on every system (core/device/autoStart.ts). Only once the
  // agent is packaged: a developer's Electron must not be made a login item.
  const autoStart = app.isPackaged
    ? await applyStartAtLogin({
      app,
      platform: process.platform,
      enabled: settings.autoStart !== false,
      appName: APP_NAME,
      execPath: process.execPath,
    })
    : { ok: true as const };

  const dataDir = path.join(app.getPath('userData'), 'data');
  audit = new AuditLogger({ dir: dataDir });
  await audit.init();

  // Without a safe place the sign-in lasts this run only, and the person is asked again next time
  if (sessions.keptIn === 'memory') audit.warn('auth.session_in_memory_only');

  if (settings.autoStart === false) audit.info('runtime.autostart_off');
  else if (autoStart.ok) audit.info('runtime.autostart_enabled');
  else audit.warn('runtime.autostart_failed', { reason: autoStart.reason });
  offlineQueue = new OfflineQueue({ dir: dataDir, isFinalRejection });
  await offlineQueue.init();

  issueEngine = new IssueEngine({ dir: dataDir });
  await issueEngine.init();
  issueEngine.on('updated', (list: Issue[]) => {
    mainWindow?.webContents?.send('issues:updated', list);
    pulseMascot('issues');

    // Mascot-level: notify on *new* unacknowledged critical issue (severity=error)
    const newestCritical = (Array.isArray(list) ? list : []).find((i) => i?.severity === 'error' && !i?.acknowledged);
    if (newestCritical && newestCritical.id !== lastNotifiedCriticalIssueId) {
      lastNotifiedCriticalIssueId = newestCritical.id;
      setUiState(
        'ISSUE_RECORDED',
        { bubbleTitle: 'Critical issue detected.', bubbleSub: String(newestCritical.message ?? ''), bubbleMs: 4500, revertToPrevMs: 4600 }
      );
    }
  });

  const deviceId = getOrCreateDeviceId();
  audit.info('core.start', { deviceId, apiUrl: currentApiUrl() });

  // What the earlier agent kept, and nothing reads any more: keys of an earlier shape of the settings
  const earlier = store as unknown as { delete(key: string): void };
  for (const key of ['agentConfig', 'activeSdSession', 'eventPolicyCipher', 'activeEventId', 'activeEventName', 'activeEventFetchedAtIso', 'lastKnownActiveEventId', 'lastKnownActiveEventAtIso', 'lastBackupSummary']) earlier.delete(key);
  for (const key of ['watchedFolders', 'backupEnabled', 'backupDestination', 'backupDestinations', 'updateUrl']) earlier.delete(`config.${key}`);

  // Until the first run has chosen a server, nothing is sent anywhere
  connectivity = new ConnectivityMonitor(() => (store.get('config').serverUrl ? api.ping() : Promise.resolve({ online: false, latencyMs: null })));
  connectivity.start(10_000);

  // Drain queue immediately on startup (best-effort), then periodically.
  void drainQueueOnce();

  // keep tray label fresh but very cheap
  setInterval(() => {
    updateTrayMenu();
  }, 2000);

  // What is plugged in, on every system: the window is told as a drive comes and goes
  driveWatcher = new DriveWatcher({
    list: drivesOfThisComputer,
    onError: (error) => audit.warn('drives.look_failed', { reason: (error as Error)?.message ?? 'unknown' }),
  });
  driveWatcher.on('added', (drive: Drive) => {
    audit.info('drive.added', { id: drive.id, label: drive.label, mountPoint: drive.mountPoint, bus: drive.bus, fileSystem: drive.fileSystem });
    // A copy that waited for this card goes on
    void ingest?.cardArrived(drive);
  });
  driveWatcher.on('removed', (drive: Drive) => {
    audit.info('drive.removed', { id: drive.id, label: drive.label, mountPoint: drive.mountPoint });
    // A copy in hand waits for the card
    void ingest?.cardLeft(drive);
  });
  driveWatcher.start();

  // Camera cards among them (core/cards): asked about as they come, and told of
  cards = new Cards({
    api,
    // A drive registered for backup is never a card (04, section 4)
    isBackupDrive: (drive) => (store.get('config')?.boundBackupDrives ?? []).some((bound) => samePlace(bound.drivePath, drive.mountPoint)),
    onError: (error) => audit.warn('cards.error', { reason: (error as Error)?.message ?? 'unknown' }),
  });
  cards.attach(driveWatcher);
  // A disk that is in, can leave the computer, and is not a camera's card as far as this computer can
  // tell: the window says so, with the way to copy it all the same (until 31 December 2026 it was
  // dropped here without a word)
  cards.on('unrecognised', ({ drive }: { drive: Drive }) => {
    audit.info('card.not_card', { mountPoint: drive.mountPoint, label: drive.label, bus: drive.bus, fileSystem: drive.fileSystem });
    mainWindow?.webContents?.send('card:not-card', { drive });
  });
  // ...and taken out: what was said of it goes
  cards.on('unrecognised-gone', ({ drive }: { drive: Drive }) => {
    mainWindow?.webContents?.send('card:not-card-gone', { drive });
  });
  cards.on('seen', (here: PresentCard) => tellOfCard('card.seen', here, 'card:seen'));
  cards.on('gone', (here: PresentCard) => tellOfCard('card.gone', here, 'card:gone'));
  cards.on('named', (here: PresentCard) => tellOfCard('card.named', here, 'card:named'));
  cards.on('relinked', (here: PresentCard) => tellOfCard('card.relinked', here, 'card:relinked'));
  cards.on('unreadable', (here: { drive: Drive; card: { id: number; label: string }; said: boolean }) => {
    audit.warn('card.unreadable', { cardId: here.card.id, label: here.card.label, mountPoint: here.drive.mountPoint, said: here.said });
    mainWindow?.webContents?.send('card:unreadable', here);
  });
  // Copy sessions (core/ingest): the copy in its own thread, its reports in order, its
  // record of what is under way kept beside the audit log
  // What this computer holds of the cards it copied (04, section 12)
  clips = new ClipRegistry(path.join(dataDir, 'clips.json'));

  await clips.load();

  tagging = new Tagging({
    registry: clips,
    drafts: new Drafts(path.join(dataDir, 'tagging-drafts.json')),
    api: {
      clips: (params) => api.agentClips(params),
      tag: (mediaId, payload) => api.agentTag(mediaId, payload),
      discard: (mediaId, payload) => api.agentDiscard(mediaId, payload),
      undiscard: (mediaId) => api.agentUndiscard(mediaId),
      renamed: (mediaId, payload) => api.agentRenamed(mediaId, payload),
    },
    // The form is part of what the server tells this device (02, section 3), so a change reaches here within half a minute
    form: () => readForm(deviceConfig.get()?.tag_form),
    eventId: () => deviceConfig.meeting()?.id ?? null,
    issues: issueEngine ?? undefined,
  });

  ingest = new Ingest({
    dataDir,
    registry: clips,
    workingRoot: () => store.get('config')?.workingRoot,
    // What is a clip and what travels with it is the meeting's setting (03, section 2)
    policies: () => deviceConfig.policies().ingest ?? {},
    api: {
      ingestStart: (payload) => api.ingestStart(payload),
      ingestProgress: (sessionId, payload) => api.ingestProgress(sessionId, payload),
    },
    send: (report) => api.request({ method: 'POST', url: report.endpoint, data: report.payload, timeoutMs: 8000 }),
    online: () => connectivity.getSnapshot().online,
    runner: workerRunner(path.join(__dirname, 'core', 'ingest', 'worker.js')),
    log: (action, detail) => audit.info(action, detail),
  });
  for (const [event, channel] of [['progress', 'ingest:progress'], ['file-verified', 'ingest:file-verified'], ['file-failed', 'ingest:file-failed'], ['paused', 'ingest:paused'], ['resumed', 'ingest:resumed'], ['finished', 'ingest:finished'], ['cancelled', 'ingest:cancelled']] as const) {
    ingest.on(event, (payload: unknown) => mainWindow?.webContents?.send(channel, payload));
  }

  // Clips going to the server (core/sync; 04, section 8): the named copies, the oldest renamed
  // first, as the device is told (02, section 3), one at a time and slower while a copy is under
  // way, and nothing while a copy is under way on a hard disk. Where each upload stands is kept
  // beside the registry, so that after a restart it goes on from the bytes the server has.
  sync = new UploadQueue({
    api: {
      init: (mediaId, payload) => api.uploadInit(mediaId, payload),
      chunk: (mediaId, payload) => api.uploadChunk(mediaId, payload),
      complete: (mediaId, payload) => api.uploadComplete(mediaId, payload),
      cancel: (mediaId, payload) => api.uploadCancel(mediaId, payload),
    },
    registry: clips,
    uploads: new Uploads(path.join(dataDir, 'sync-uploads.json')),
    policy: () => policyOf(deviceConfig.policies().upload),
    // What was found about the disk when the folder was chosen (core/device/onboarding.ts)
    copy: () => ({ underWay: ingest?.view()?.state === 'copying', hardDisk: store.get('config')?.diskFacts?.type === 'hdd' }),
    online: () => connectivity.getSnapshot().online,
  });
  sync.on('change', (view) => mainWindow?.webContents?.send('sync:progress', view));
  sync.on('trouble', (here) => audit.warn('sync.trouble', { mediaId: here.mediaId, reason: here.message ?? 'unknown' }));
  await sync.load();

  // A backup disk at this desk (core/backup; 04, section 16): plugged in, asked about, and taking
  // what is new of the named copies, each file held against the server's hash. What it wrote is
  // said through a line of its own, in order, and waits on this computer while the server is away.
  const backupReports = new ReportLine({
    file: path.join(dataDir, 'backup-reports.json'),
    send: (report) => api.request({ method: 'POST', url: report.endpoint, data: report.payload, timeoutMs: 8000 }),
  });
  await backupReports.load();
  backup = new Backup({
    api: { request: (params) => api.request({ method: params.method, url: params.url, data: params.data, timeoutMs: 8000 }) },
    held: async () => clips?.all() ?? [],
    reports: backupReports,
    // The copy and the read-back in threads of their own, as a card's copy is
    runner: workerRunner(path.join(__dirname, 'core', 'ingest', 'worker.js')),
    verifier: workerVerifier(path.join(__dirname, 'core', 'backup', 'verifyWorker.js')),
    copying: () => ingest?.view()?.state === 'copying',
    log: (action, detail) => audit.info(action, detail),
    onError: (error, what) => audit.warn(what, { reason: (error as Error)?.message ?? 'unknown' }),
  });
  backup.on('changed', (view) => mainWindow?.webContents?.send('backup:changed', view));
  backup.on('done', (here) => audit.info('backup.done', { disk: here.seen?.disk?.label ?? here.drive.label, ...here.last }));
  // Asked about as it comes, among the other volumes; a disk already in at the start is seen by the first look
  backup.attach(driveWatcher);

  // The working folder watched (core/observe; 04, sections 7.5 and 9): on every tick a look at
  // what is there against what this computer holds. A file a person put in is hashed in a thread
  // of its own and taken in; a copy gone is raised among the issues at once and told to the server
  observation = new Observation({
    registry: clips,
    workingRoot: () => store.get('config')?.workingRoot ?? null,
    extensions: () => deviceConfig.policies().ingest?.extensions ?? DEFAULT_EXTENSIONS,
    // The computer's trash is not looked into: what is in it is not a copy the person put in (core/cleanup)
    skipFolders: () => [TRASH_FOLDER],
    copying: () => ingest?.view()?.state === 'copying',
    hash: (file) => hashInWorker(path.join(__dirname, 'core', 'observe', 'hashWorker.js'), file),
    api: {
      manualCopies: (files) => api.manualCopies(files),
      renamed: (mediaId, payload) => api.agentRenamed(mediaId, { ...payload }),
      deleted: (mediaId, payload) => api.agentDeleted(mediaId, payload),
    },
    // Whether a deleted clip's bytes are on the server, as the queue knows: a loss is said as one
    stored: (mediaId) => sync?.stateOf(mediaId) === 'stored',
    issues: issueEngine ?? undefined,
    // A clip taken in waits for a name: Today's number and the tagging screen read the list again
    takenIn: () => { void tagging?.list(); },
    log: (action, detail) => audit.info(action, detail),
  });

  // Cleaning this computer after a meeting closes (core/cleanup; 04, section 17): what the server
  // says may go to the trash, be purged and put back, done file by file and said back
  cleanup = new Cleanup({
    api: { request: (params) => api.request({ method: params.method, url: params.url, data: params.data, timeoutMs: 8000 }) },
    registry: clips,
    workingRoot: () => store.get('config')?.workingRoot ?? null,
    copying: () => ingest?.view()?.state === 'copying',
    log: (action, detail) => audit.info(action, detail),
    onError: (error, what) => audit.warn(what, { reason: (error as Error)?.message ?? 'unknown' }),
  });

  // The person's own numbers, counted by the server from the records, and what the server has told
  // them since the window last showed a note (core/oversight/own.ts; 05, sections 3.6 and 5)
  own = new OwnOversight({
    api: { oversightMe: () => api.oversightMe(), notifications: () => api.notifications(), notificationRead: (id) => api.notificationRead(id) },
    send: (channel, payload) => mainWindow?.webContents?.send(channel, payload),
    lastShownNoteId: store.get('lastShownNoteId') ?? 0,
    onShown: (id) => store.set('lastShownNoteId', id),
    windowOpen: () => Boolean(mainWindow && !mainWindow.isDestroyed()),
    log: { warn: (action, detail) => audit.warn(String(action), detail) },
  });
  // A copy starting or ending changes what the queue may do (one at a time, slower, or held): the
  // queue is asked for its turn when that changes, not on every piece of the copy
  let copying = ingest.view()?.state === 'copying';

  ingest.on('progress', () => {
    const now = ingest?.view()?.state === 'copying';

    if (now !== copying) {
      copying = now;
      sync?.kick();
    }
  });
  // A clip that could not be copied is kept with the issues, where the window sends the editor
  // to look; the server hears of it through the session's last word, not from here
  ingest.on('file-failed', (payload: { cardId: number; sessionId: number; mediaId: string; path: string; reason: string; error: string }) => {
    void issueEngine?.add({
      severity: 'warning',
      code: 'INGEST_FILE_FAILED',
      message: `${path.basename(payload.path)} on ${ingest?.view()?.cardLabel ?? 'the card'} could not be copied (${payload.reason}: ${payload.error})`,
      data: payload,
    });
  });

  // What an interrupted copy left is swept before anything else is copied (04, section 5.3)
  const workingRoot = store.get('config')?.workingRoot;

  if (workingRoot) {
    const swept = await sweepParts([workingRoot]);

    if (swept.length > 0) audit.info('ingest.swept_parts', { count: swept.length });
  }

  await ingest.restore();

  if (ingest.view()) audit.info('ingest.restored', { sessionId: ingest.view()!.sessionId, state: ingest.view()!.state, pausedReason: ingest.view()!.pausedReason ?? null });

  // Clearing (04, section 6): only with the server's word and the administrator's switch
  clearing = new Clearing({
    clearEnabled: () => deviceConfig.policies().clear_card_enabled === true,
    api: { releaseCheck: (cardId) => api.cardReleaseCheck(cardId) },
    online: () => connectivity.getSnapshot().online,
    reports: ingest.reports,
    registry: clips!,
    log: (action, detail) => audit.info(action, detail),
  });
  clearing.on('progress', (step: unknown) => mainWindow?.webContents?.send('card:clear-progress', step));
  clearing.on('cleared', (result: unknown) => {
    const cleared = result as { card: { id: number }; kept: unknown[] };

    // What this computer says of the card follows the server's word, before the window hears of it
    cards?.cleared(cleared.card.id, cleared.kept.length);
    mainWindow?.webContents?.send('card:cleared', result);
  });

  cards.on('unsaid', (here: { card: { id: number; label: string }; type: string }) => {
    audit.warn('card.custody_unsaid', { cardId: here.card.id, label: here.card.label, type: here.type });
  });

  // A saved sign-in is picked up again. One that ran out while the agent was
  // closed is exchanged for a new one when the server can be reached.
  const saved = await getToken();
  if (saved) {
    api.setToken(saved.token);

    if (await tokenRefresher.ensureFresh()) {
      audit.info('auth.token_restored', { expiresAt: (await getToken())?.expiryIso ?? null });
    } else if (await getToken()) {
      // Still signed in, but the server could not be reached; the next heartbeat tries again
      audit.warn('auth.token_restore_pending', { reason: 'server_unreachable' });
    } else {
      audit.warn('auth.token_expired_cleared');
    }
  }

  // The queue is made once the sign-in is back: what this computer holds of named clips goes up
  // from here, the oldest renamed first, unless the server's list (on the tick) says otherwise
  void sync?.rebuild(null);

  // Every thirty seconds (03, section 2), and once now
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => { void tick(); }, HEARTBEAT_EVERY_MS);
  void tick();

  // Queue draining loop (small batches, non-blocking)
  if (queueDrainTimer) clearInterval(queueDrainTimer);
  queueDrainTimer = setInterval(async () => {
    await drainQueueOnce();
  }, 5_000);

}

function registerIpc() {
  ipcMain.handle('ui:pick-folder', async () => {
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select folder',
    };

    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled) return { ok: true, canceled: true, path: null };
    const p = Array.isArray(res.filePaths) && res.filePaths.length > 0 ? res.filePaths[0] : null;
    return { ok: true, canceled: false, path: p };
  });

  ipcMain.handle('ui:toggle-main-window', async () => {
    toggleMainWindow();
    return { ok: true };
  });

  ipcMain.handle('ui:toast', async (_evt: IpcMainInvokeEvent, payload: { kind: string; title: string; message?: string }) => {
    mainWindow?.webContents?.send('ui:toast', payload);
    return { ok: true };
  });

  ipcMain.handle('core:get-status', async () => {
    const cfg = store.get('config');
    const deviceId = getOrCreateDeviceId();
    const token = await getToken();
    const ping = connectivity.getSnapshot();

    return {
      apiUrl: currentApiUrl(),
      deviceId,
      agentId: store.get('agentId') || null,
      // The first run asks for the server's address; once it has one, this install is onboarded
      onboarded: Boolean(cfg?.serverUrl),
      serverUrl: cfg?.serverUrl ?? null,
      autoStart: cfg?.autoStart !== false,
      appVersion: app.getVersion(),
      device: store.get('device') ?? null,
      hasToken: !!token,
      tokenExpired: token ? isTokenExpired(token.expiryIso) : null,
      signedOutReason: store.get('signedOutReason') ?? null,
      online: ping.online,
      latencyMs: ping.latencyMs,
      lastPingAtIso: ping.checkedAtIso,
      offlineQueueSize: offlineQueue.size(),
      lastQueueDrainAtIso,
      // The meeting in progress, as the server last told this device
      activeEvent: deviceConfig.meeting(),
      // The clips still waiting for this editor to tag, as last known, and by whom
      undecided: tagging?.undecided() ?? 0,
      undecidedKnownBy: tagging?.knownBy() ?? null,
      undecidedKnownAtIso: tagging?.knownSince() ?? null,
      minimizeToTray: cfg?.minimizeToTray !== false,
      platform: os.platform(),
      // What this computer shows of its cleanup: its trash, what was purged, what went wrong (04, section 17)
      cleanup: cleanup?.status() ?? null,
    };
  });

  // Tagging (core/tagging; 04, section 7). Each answers the work's own answer, or says that the
  // work is not there.
  const noTagging = { ok: false as const, reason: 'unreachable' as const, message: 'Tagging is not ready. Try again in a moment.' };
  const clipHere = async (mediaId: string): Promise<ClipView | null> => {
    const listed = await tagging?.list();

    return listed?.ok ? listed.clips.find((clip) => clip.mediaId === mediaId) ?? null : null;
  };

  ipcMain.handle('tagging:list', async () => tagging?.list() ?? noTagging);

  // Sync (core/sync; 04, section 8). The queue's view comes with every change as `sync:progress`,
  // and is asked for here when the screen opens.
  ipcMain.handle('sync:status', async () => sync?.view() ?? null);
  // The window has shown a note: it is marked read and not sent again (core/oversight/own.ts)
  ipcMain.handle('notify:shown', async (_evt: IpcMainInvokeEvent, { id }: { id: number }) => { await own?.shown(Number(id)); });
  ipcMain.handle('sync:retry', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => sync?.retry(mediaId) ?? false);
  ipcMain.handle('sync:pause', async () => { sync?.pause(); return sync?.view() ?? null; });
  ipcMain.handle('sync:resume', async () => { sync?.resume(); return sync?.view() ?? null; });
  // The backup disk at this desk (core/backup): where it stands, its code, and the person's word to start or stop
  ipcMain.handle('backup:status', async () => backup?.view() ?? null);
  ipcMain.handle('backup:bind', async (_evt: IpcMainInvokeEvent, { code }: { code: string }) => {
    try {
      return await backup?.bind(String(code ?? '')) ?? { ok: false, error: 'not_waiting', message: 'No disk is waiting for a code.' };
    } catch {
      return { ok: false, error: 'offline', message: 'The server cannot be reached right now. The code can be given again once it is back.' };
    }
  });
  ipcMain.handle('backup:start', async () => backup?.start() ?? false);
  ipcMain.handle('backup:stop', async () => backup?.stop() ?? false);
  ipcMain.handle('tagging:get', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => {
    if (!tagging) return noTagging;

    const opened = await tagging.open(mediaId);

    if (!opened.ok) return opened;

    // Whether the window's own player can play the copy, and where the player asks for its bytes
    const playback = opened.clip.localPath ? await playbackOf(opened.clip.localPath, extensionOf(opened.clip.localPath)) : { how: 'system' as const, container: null, video: null, audio: null, reason: 'unreadable' as const };

    return { ...opened, playback, src: `gate1-clip://clip/${encodeURIComponent(mediaId)}` };
  });
  ipcMain.handle('tagging:draft', async (_evt: IpcMainInvokeEvent, { mediaId, values }: { mediaId: string; values: Record<string, unknown> }) => {
    if (!tagging) return noTagging;

    await tagging.keepDraft(mediaId, values);

    return { ok: true as const };
  });
  ipcMain.handle('tagging:drop-draft', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => {
    if (!tagging) return noTagging;

    await tagging.dropDraft(mediaId);

    return { ok: true as const };
  });
  ipcMain.handle('tagging:save', async (_evt: IpcMainInvokeEvent, { mediaId, values, revision, reason }: { mediaId: string; values: Record<string, unknown>; revision: number; reason?: string | null }) => (
    tagging?.save(mediaId, values, revision, reason ?? null) ?? noTagging
  ));
  ipcMain.handle('tagging:discard', async (_evt: IpcMainInvokeEvent, { mediaId, reason, note }: { mediaId: string; reason: string; note?: string | null }) => (
    tagging?.discard(mediaId, reason, note ?? null) ?? noTagging
  ));
  ipcMain.handle('tagging:undiscard', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => tagging?.undiscard(mediaId) ?? noTagging);
  // A clip whose file the person renamed in the folder (04, section 9): the file takes the clip's name again
  ipcMain.handle('tagging:name-file', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => tagging?.nameFile(mediaId) ?? { ok: false as const, reason: 'unknown' as const, message: 'Tagging is not ready. Try again in a moment.' });
  ipcMain.handle('tagging:open-external', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => {
    const clip = await clipHere(mediaId);

    if (!clip?.localPath) return { ok: false, reason: 'missing', message: 'The file is not on this computer any more.' };

    const complaint = await shell.openPath(clip.localPath);

    return complaint ? { ok: false, reason: 'failed', message: complaint } : { ok: true };
  });
  ipcMain.handle('ui:set-workspace', async (_evt: IpcMainInvokeEvent, { workspace }: { workspace: Workspace }) => {
    setWorkspace(workspace);

    return { ok: true as const };
  });

  // The small form beside the system's player (core/tagging/floating.ts): the window opens it with
  // the clip in the player; the form says when it is done, and on which clip it was
  ipcMain.handle('floating:open', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string }) => {
    const clip = await clipHere(mediaId);

    if (!clip?.localPath) return { ok: false as const, reason: 'missing' as const, message: 'The file is not on this computer any more.' };

    const complaint = await shell.openPath(clip.localPath);

    if (complaint) return { ok: false as const, reason: 'failed' as const, message: complaint };

    openFloatingForm(mediaId);

    return { ok: true as const };
  });
  ipcMain.handle('floating:done', async (_evt: IpcMainInvokeEvent, { mediaId }: { mediaId: string | null }) => {
    // Which clip the form was on, for the window to take up; then the window's closing says so
    floatingFormClip = mediaId ?? null;
    floatingForm?.close();

    return { ok: true as const };
  });

  ipcMain.handle('issues:list', async () => {
    return issueEngine?.list() ?? [];
  });

  ipcMain.handle('issues:ack', async (_evt: IpcMainInvokeEvent, payload: { id: string }) => {
    const ok = await issueEngine?.acknowledge(payload.id);
    return { ok: !!ok };
  });

  ipcMain.handle('issues:clear', async () => {
    await issueEngine?.clear();
    return { ok: true };
  });

  ipcMain.handle(
    'issues:report',
    async (
      _evt: IpcMainInvokeEvent,
      payload: { severity: 'info' | 'warning' | 'error'; code?: string; message: string; data?: unknown }
    ) => {
      const sev = payload?.severity ?? 'warning';
      const code = (payload?.code && payload.code.trim().length ? payload.code.trim() : 'USER_REPORTED').toUpperCase();
      const message = payload?.message?.trim() ?? '';
      if (!message) return { ok: false, reason: 'missing_message' };

      const local = await issueEngine!.add({
        severity: sev,
        code,
        message,
        data: payload?.data ?? null,
      });

      const status = await sendCriticalIssueToServer(local);
      pulseMascot('issues');
      setUiState(
        'ISSUE_RECORDED',
        { bubbleTitle: 'Issue recorded successfully.', bubbleSub: '', bubbleMs: 2500, revertToPrevMs: 2600 }
      );
      return { ok: true, issue: local, status: status === 'skipped' ? 'local_only' : status };
    }
  );

  // Cards (core/cards): the window names one the person confirmed, joins a label to its new
  // volume on their word, says one is lost, or asks about a volume itself
  ipcMain.handle('cards:list', () => cards?.all() ?? []);
  ipcMain.handle('cards:seen', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const drive = driveWatcher?.mounted().find((at) => at.mountPoint === mountPoint);
    return drive && cards ? cards.ask(drive) : null;
  });
  ipcMain.handle('cards:register', async (_evt: IpcMainInvokeEvent, { mountPoint, label, cameraNumber }: { mountPoint: string; label: string; cameraNumber?: number | null }) => cards?.name(mountPoint, label, cameraNumber) ?? { ok: false, reason: 'refused', message: 'No card was seen.' });
  ipcMain.handle('cards:relink', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => cards?.relink(mountPoint) ?? { ok: false, reason: 'refused', message: 'No card was seen.' });
  ipcMain.handle('cards:lost', async (_evt: IpcMainInvokeEvent, { mountPoint, note }: { mountPoint: string; note?: string }) => cards?.lost(mountPoint, note) ?? false);

  // Ingest (core/ingest): what copying a card would be; starting, waiting, going on, stopping
  const driveAt = (mountPoint: string) => driveWatcher?.mounted().find((at) => at.mountPoint === mountPoint) ?? null;
  ipcMain.handle('ingest:plan', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const drive = driveAt(mountPoint);

    return drive && ingest ? ingest.plan(drive) : null;
  });
  ipcMain.handle('ingest:status', () => ingest?.view() ?? null);
  // Settings (04, section 10): what a person may change after the first run
  ipcMain.handle('settings:set-working-folder', async (_evt: IpcMainInvokeEvent, { folder }: { folder: string }) => {
    try {
      // Kept only when nothing is the matter with the folder; the server is told with the device
      const change = await changeWorkingFolder(onboardingDeps(), folder ?? '');

      audit.info('settings.working_folder_changed', { folder, kept: change.kept, saidToServer: change.said });

      return { ok: true, ...change };
    } catch (error) {
      return { ok: false, message: (error as Error)?.message ?? 'The folder could not be set.' };
    }
  });
  ipcMain.handle('settings:set-start-at-login', async (_evt: IpcMainInvokeEvent, { enabled }: { enabled: boolean }) => {
    store.set('config', { ...store.get('config'), autoStart: enabled });

    // Only once the agent is packaged: a developer's Electron must not be made a login item
    const result = app.isPackaged
      ? await applyStartAtLogin({ app, platform: process.platform, enabled, appName: APP_NAME, execPath: process.execPath })
      : { ok: true as const };

    audit.info('settings.start_at_login', { enabled, ok: result.ok, ...(result.ok ? {} : { reason: result.reason }) });

    return result;
  });
  ipcMain.handle('ingest:diagnostics', async () => ({
    ...(ingest?.diagnostics() ?? { rates: [], workingRoot: store.get('config')?.workingRoot ?? null }),
    held: clips?.onComputer() ?? 0,
    reportsWaiting: ingest?.view()?.unsaid ?? 0,
    appVersion: app.getVersion(),
  }));
  ipcMain.handle('ingest:start', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const drive = driveAt(mountPoint);
    const named = cards?.at(mountPoint)?.card;

    if (!drive || !ingest) return { ok: false, reason: 'refused', message: 'The card is not in.' };
    // Only a card the server knows by name has clips the server can record
    if (!named) return { ok: false, reason: 'unknown-card', message: 'Name this card first.' };

    return ingest.start(drive, { id: named.id, label: named.label });
  });
  ipcMain.handle('ingest:pause', async () => ingest?.pauseByPerson() ?? false);
  ipcMain.handle('ingest:resume', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const drive = driveAt(mountPoint);

    return drive && ingest ? ingest.resume(drive) : { ok: false, reason: 'not-paused', message: 'No copy is waiting.' };
  });
  ipcMain.handle('ingest:cancel', async () => ingest?.cancel() ?? false);

  // Clearing a card (04, section 6): asked whether it may be cleared here, then told to
  const clearable = (mountPoint: string) => {
    const drive = driveAt(mountPoint);
    const named = cards?.at(mountPoint)?.card;

    return drive && named && clearing ? { drive, card: { id: named.id, label: named.label }, clearing } : null;
  };
  ipcMain.handle('card:release-check', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const found = clearable(mountPoint);

    return found ? found.clearing.check(found.drive, found.card) : { ok: false, reason: 'unknown-card', message: 'The card is not in, or is not named.' };
  });
  ipcMain.handle('card:clear', async (_evt: IpcMainInvokeEvent, { mountPoint }: { mountPoint: string }) => {
    const found = clearable(mountPoint);

    return found ? found.clearing.clear(found.drive, found.card) : { ok: false, reason: 'unknown-card', message: 'The card is not in, or is not named.' };
  });

  ipcMain.handle(
    'auth:login',
    async (_evt: IpcMainInvokeEvent, { email, password }: { email: string; password: string }) => {
      audit.info('auth.login_attempt');
      try {
        const res = await api.login(email, password);

        const expiresAtMs = Date.now() + res.authorization.expires_in * 1000;
        await keepSignIn({
          token: res.authorization.token,
          expiresAtMs,
          lifetimeMs: res.authorization.expires_in * 1000,
        });
        const expiryIso = new Date(expiresAtMs).toISOString();
        store.set('signedOutReason', null);
        updateMascotConnectivity();
        audit.info('auth.login_success', { userId: res.user.id, expiresAt: expiryIso });

        return { user: res.user, expiresAt: expiryIso };
      } catch (err: any) {
        // Extract validation error from Axios 422 response
        const axiosData = err?.response?.data;
        const errMsg = axiosData?.message 
          || axiosData?.errors?.email?.[0] 
          || axiosData?.errors?.password?.[0]
          || err?.message 
          || 'Login failed';
        audit.warn('auth.login_failed', { error: errMsg });
        throw new Error(errMsg);
      }
    }
  );

  ipcMain.handle('auth:logout', async () => {
    audit.info('auth.logout');
    // First, while the sign-in still stands: the person has left, so that no list shows them on
    if (api.hasToken()) await sayLeaving(() => api.userOffline());
    await clearToken();
    api.setToken(null);
    updateMascotConnectivity();
    return { ok: true };
  });

  ipcMain.handle('auth:me', async () => {
    return api.me();
  });
}

app.whenReady().then(async () => {
  if (!isTheOne) return;

  await initCore();

  // The window's player asks for a clip by its id; only a clip this computer holds is found
  protocol.handle('gate1-clip', async (request) => {
    const mediaId = decodeURIComponent(new URL(request.url).pathname.replace(/^\//, ''));
    const held = clips?.get(mediaId);

    if (!held?.localPath) return new Response(null, { status: 404 });

    return fileResponse(held.localPath, { range: request.headers.get('range'), method: request.method });
  });

  registerIpc();
  registerOnboardingIpc();
  createMainWindow();
  ensureMascotWindow();
  ensureTray();

  // Started at login: the agent is at work in the background, and shows itself when called for
  if (wasAutoStarted) {
    mainWindow?.hide();
  }
});

app.on('window-all-closed', () => {
  // Keep agent running in background (Windows-first).
  // Quitting is only via tray menu.
});

// Said once, at the quit: that the person has left, so that the lists of who is online drop them at once
// instead of five minutes later. The quit waits for the word to leave, briefly, and never longer
let leavingSaid = false;

app.on('before-quit', (event) => {
  isQuitting = true;
  // Nothing more goes up, and a wait for the server's word ends now, so that quitting does not hang on it
  sync?.stop();
  if (!leavingSaid && api.hasToken()) {
    event.preventDefault();
    leavingSaid = true;
    void sayLeaving(() => api.userOffline()).then(() => app.quit());
  }
});

app.on('activate', () => {
  mainWindow?.show();
  mainWindow?.focus();
});
