import { contextBridge, ipcRenderer } from 'electron';

type Unsubscribe = () => void;

function on(channel: string, handler: (...args: any[]) => void): Unsubscribe {
  const listener = (_evt: Electron.IpcRendererEvent, ...args: any[]) => handler(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// What the main process may tell the window unprompted (04, section 11)
const allowedEventChannels = new Set<string>([
  'card:seen',
  'card:gone',
  'card:not-card',
  'card:not-card-gone',
  'card:named',
  'card:relinked',
  'card:unreadable',
  'ingest:progress',
  'ingest:file-verified',
  'ingest:file-failed',
  'ingest:paused',
  'ingest:resumed',
  'ingest:finished',
  'ingest:cancelled',
  'card:clear-progress',
  'card:cleared',
  'ui:toast',
  'issues:updated',
  'tagging:floating',
  'sync:progress',
  'backup:changed',
  'oversight:me',
  'notify:note',
]);

const gate1 = {
  core: {
    getStatus: () => ipcRenderer.invoke('core:get-status') as Promise<any>,
  },
  auth: {
    login: (payload: { email: string; password: string }) => ipcRenderer.invoke('auth:login', payload) as Promise<any>,
    me: () => ipcRenderer.invoke('auth:me') as Promise<any>,
    logout: () => ipcRenderer.invoke('auth:logout') as Promise<any>,
  },
  // The first run (04, section 3). Each channel does one screen's work.
  onboarding: {
    defaults: () => ipcRenderer.invoke('onboarding:defaults') as Promise<any>,
    checkServer: (payload: { serverUrl: string }) => ipcRenderer.invoke('onboarding:check-server', payload) as Promise<any>,
    signIn: (payload: { email: string; password: string }) => ipcRenderer.invoke('onboarding:sign-in', payload) as Promise<any>,
    trustServer: (payload: { serverUrl: string; fingerprint: string | null }) =>
      ipcRenderer.invoke('onboarding:trust-server', payload) as Promise<any>,
    chooseFolder: (payload?: { current?: string }) => ipcRenderer.invoke('onboarding:choose-folder', payload ?? {}) as Promise<any>,
    inspectFolder: (payload: { folder: string }) => ipcRenderer.invoke('onboarding:inspect-folder', payload) as Promise<any>,
    createFolder: (payload: { folder: string }) => ipcRenderer.invoke('onboarding:create-folder', payload) as Promise<any>,
    enrol: (payload: { name: string; startAtLogin: boolean; workingFolder: string }) =>
      ipcRenderer.invoke('onboarding:enrol', payload) as Promise<any>,
    approval: () => ipcRenderer.invoke('onboarding:approval') as Promise<any>,
  },
  // Camera cards (core/cards): which card a volume is, named on the person's word
  cards: {
    list: () => ipcRenderer.invoke('cards:list') as Promise<any>,
    seen: (payload: { mountPoint: string }) => ipcRenderer.invoke('cards:seen', payload) as Promise<any>,
    register: (payload: { mountPoint: string; label: string; cameraNumber?: number | null }) => ipcRenderer.invoke('cards:register', payload) as Promise<any>,
    relink: (payload: { mountPoint: string }) => ipcRenderer.invoke('cards:relink', payload) as Promise<any>,
    lost: (payload: { mountPoint: string; note?: string }) => ipcRenderer.invoke('cards:lost', payload) as Promise<any>,
    // Clearing (04, section 6): whether the card may be cleared here, then doing it
    releaseCheck: (payload: { mountPoint: string }) => ipcRenderer.invoke('card:release-check', payload) as Promise<any>,
    clear: (payload: { mountPoint: string }) => ipcRenderer.invoke('card:clear', payload) as Promise<any>,
    onClearProgress: (handler: (step: any) => void) => on('card:clear-progress', handler),
    onCleared: (handler: (result: any) => void) => on('card:cleared', handler),
    onSeen: (handler: (card: any) => void) => on('card:seen', handler),
    onGone: (handler: (card: any) => void) => on('card:gone', handler),
    onNotCard: (handler: (payload: { drive: any }) => void) => on('card:not-card', handler),
    onNotCardGone: (handler: (payload: { drive: any }) => void) => on('card:not-card-gone', handler),
    onNamed: (handler: (card: any) => void) => on('card:named', handler),
    onRelinked: (handler: (card: any) => void) => on('card:relinked', handler),
    onUnreadable: (handler: (card: any) => void) => on('card:unreadable', handler),
  },
  // Settings (04, section 10): the folder for copies, and start at login
  settings: {
    setWorkingFolder: (payload: { folder: string }) => ipcRenderer.invoke('settings:set-working-folder', payload) as Promise<any>,
    setStartAtLogin: (payload: { enabled: boolean }) => ipcRenderer.invoke('settings:set-start-at-login', payload) as Promise<any>,
    signOut: () => ipcRenderer.invoke('auth:logout') as Promise<any>,
  },
  // Copy sessions (core/ingest): what copying a card would be, and saying to start, wait, go on or stop
  ingest: {
    plan: (payload: { mountPoint: string }) => ipcRenderer.invoke('ingest:plan', payload) as Promise<any>,
    status: () => ipcRenderer.invoke('ingest:status') as Promise<any>,
    diagnostics: () => ipcRenderer.invoke('ingest:diagnostics') as Promise<any>,
    start: (payload: { mountPoint: string }) => ipcRenderer.invoke('ingest:start', payload) as Promise<any>,
    pause: () => ipcRenderer.invoke('ingest:pause') as Promise<boolean>,
    resume: (payload: { mountPoint: string }) => ipcRenderer.invoke('ingest:resume', payload) as Promise<any>,
    cancel: () => ipcRenderer.invoke('ingest:cancel') as Promise<boolean>,
    onProgress: (handler: (view: any) => void) => on('ingest:progress', handler),
    onFileVerified: (handler: (clip: any) => void) => on('ingest:file-verified', handler),
    onFileFailed: (handler: (clip: any) => void) => on('ingest:file-failed', handler),
    onPaused: (handler: (view: any) => void) => on('ingest:paused', handler),
    onResumed: (handler: (view: any) => void) => on('ingest:resumed', handler),
    onFinished: (handler: (view: any) => void) => on('ingest:finished', handler),
    onCancelled: (handler: (view: any) => void) => on('ingest:cancelled', handler),
  },
  // Tagging (core/tagging): the clips waiting here, one of them with its draft, and what is done with it
  tagging: {
    list: () => ipcRenderer.invoke('tagging:list') as Promise<any>,
    get: (payload: { mediaId: string }) => ipcRenderer.invoke('tagging:get', payload) as Promise<any>,
    draft: (payload: { mediaId: string; values: Record<string, unknown> }) => ipcRenderer.invoke('tagging:draft', payload) as Promise<any>,
    dropDraft: (payload: { mediaId: string }) => ipcRenderer.invoke('tagging:drop-draft', payload) as Promise<any>,
    save: (payload: { mediaId: string; values: Record<string, unknown>; revision: number }) => ipcRenderer.invoke('tagging:save', payload) as Promise<any>,
    discard: (payload: { mediaId: string; reason: string; note?: string | null }) => ipcRenderer.invoke('tagging:discard', payload) as Promise<any>,
    undiscard: (payload: { mediaId: string }) => ipcRenderer.invoke('tagging:undiscard', payload) as Promise<any>,
    nameFile: (payload: { mediaId: string }) => ipcRenderer.invoke('tagging:name-file', payload) as Promise<any>,
    openExternal: (payload: { mediaId: string }) => ipcRenderer.invoke('tagging:open-external', payload) as Promise<any>,
  },
  // Sync (core/sync): the queue of clips going to the server, and the person's word on it
  sync: {
    status: () => ipcRenderer.invoke('sync:status') as Promise<any>,
    retry: (payload: { mediaId: string }) => ipcRenderer.invoke('sync:retry', payload) as Promise<any>,
    pause: () => ipcRenderer.invoke('sync:pause') as Promise<any>,
    resume: () => ipcRenderer.invoke('sync:resume') as Promise<any>,
    onProgress: (handler: (view: any) => void) => on('sync:progress', handler),
  },
  // The backup disk at this desk (core/backup; 04, section 16): where it stands, its code, and the person's word on it
  backup: {
    status: () => ipcRenderer.invoke('backup:status') as Promise<any>,
    bind: (payload: { code: string }) => ipcRenderer.invoke('backup:bind', payload) as Promise<any>,
    start: () => ipcRenderer.invoke('backup:start') as Promise<boolean>,
    stop: () => ipcRenderer.invoke('backup:stop') as Promise<boolean>,
    onChanged: (handler: (view: any) => void) => on('backup:changed', handler),
  },
  // What the server counts for this editor (core/oversight/own.ts), and what it has told them
  oversight: {
    onMe: (handler: (mine: any) => void) => on('oversight:me', handler),
  },
  notify: {
    onNote: (handler: (note: any) => void) => on('notify:note', handler),
    // The window says a note was shown; it is then marked read and not sent again
    shown: (payload: { id: number }) => ipcRenderer.invoke('notify:shown', payload) as Promise<void>,
  },
  // The small form beside the system's player (core/tagging/floating.ts): the window opens it with
  // the clip in the player; the form says when it is done, and hears when the window asks for it
  floating: {
    open: (payload: { mediaId: string }) => ipcRenderer.invoke('floating:open', payload) as Promise<any>,
    done: (payload: { mediaId: string | null }) => ipcRenderer.invoke('floating:done', payload) as Promise<any>,
    onShow: (handler: (payload: { mediaId: string }) => void) => on('floating:show', handler),
  },
  ui: {
    pickFolder: () => ipcRenderer.invoke('ui:pick-folder') as Promise<any>,
    // The window's size for what it shows: small beside the work, or room for tagging
    setWorkspace: (payload: { workspace: 'today' | 'tagging' }) => ipcRenderer.invoke('ui:set-workspace', payload) as Promise<any>,
    // The mascot and its bubble open the window when they are clicked
    toggleMainWindow: () => ipcRenderer.invoke('ui:toggle-main-window') as Promise<any>,
    toast: (payload: { kind: string; title: string; message?: string }) => ipcRenderer.invoke('ui:toast', payload) as Promise<any>,
  },
  events: {
    on: (channel: string, handler: (...args: any[]) => void) => {
      if (!allowedEventChannels.has(channel)) {
        throw new Error('event_channel_not_allowed');
      }
      return on(channel, handler);
    },
  },
  issues: {
    list: () => ipcRenderer.invoke('issues:list') as Promise<any>,
    ack: (payload: { id: string }) => ipcRenderer.invoke('issues:ack', payload) as Promise<any>,
    clear: () => ipcRenderer.invoke('issues:clear') as Promise<any>,
    report: (payload: { severity: 'info' | 'warning' | 'error'; code?: string; message: string; data?: unknown }) =>
      ipcRenderer.invoke('issues:report', payload) as Promise<any>,
    onUpdated: (handler: (list: any[]) => void) => on('issues:updated', handler),
  },
};

contextBridge.exposeInMainWorld('gate1', gate1);
