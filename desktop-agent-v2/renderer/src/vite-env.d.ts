/// <reference types="vite/client" />

declare global {
  interface Window {
    gate1?: {
      core: { getStatus: () => Promise<any> };
      auth?: {
        login: (payload: { email: string; password: string }) => Promise<any>;
        me: () => Promise<any>;
        logout: () => Promise<any>;
      };
      agent?: {
        register: (payload: { editorName: string; groupCode?: string }) => Promise<any>;
      };
      /** What is plugged in (core/drives); a Drive as types.ts there says it */
      drives?: {
        list: () => Promise<Array<{ id: string; label: string; mountPoint: string; fileSystem: string; sizeBytes: number; freeBytes: number | null; removable: boolean | null; bus: string; device: string; serial: string | null }>>;
        onAdded: (handler: (drive: any) => void) => () => void;
        onRemoved: (handler: (drive: any) => void) => () => void;
      };
      /** Camera cards (core/cards); the shapes are the module's own */
      cards?: {
        list: () => Promise<any[]>;
        seen: (payload: { mountPoint: string }) => Promise<any>;
        register: (payload: { mountPoint: string; label: string; cameraNumber?: number | null }) => Promise<any>;
        relink: (payload: { mountPoint: string }) => Promise<any>;
        lost: (payload: { mountPoint: string; note?: string }) => Promise<any>;
        /** Clearing (04, section 6); a ClearCheck or ClearResult as core/ingest/clear.ts says it */
        releaseCheck: (payload: { mountPoint: string }) => Promise<any>;
        clear: (payload: { mountPoint: string }) => Promise<any>;
        onClearProgress: (handler: (step: any) => void) => () => void;
        onCleared: (handler: (result: any) => void) => () => void;
        onSeen: (handler: (card: any) => void) => () => void;
        onGone: (handler: (card: any) => void) => () => void;
        onNamed: (handler: (card: any) => void) => () => void;
        onRelinked: (handler: (card: any) => void) => () => void;
        onUnreadable: (handler: (card: any) => void) => () => void;
      };
      /** Settings (04, section 10) */
      settings?: {
        /** Answers the folder as it was looked at, whether it was kept, and whether the server was told (core/device/onboarding.ts) */
        setWorkingFolder: (payload: { folder: string }) => Promise<{ ok: true; folder: import('./onboarding/types').FolderReport; kept: boolean; said: boolean } | { ok: false; message: string }>;
        setStartAtLogin: (payload: { enabled: boolean }) => Promise<{ ok: boolean; reason?: string }>;
        signOut: () => Promise<any>;
      };
      /** Copy sessions (core/ingest); an IngestView as session.ts there says it */
      ingest?: {
        plan: (payload: { mountPoint: string }) => Promise<{ files: number; bytes: number; unreadable: number; skipped: string[]; estimateSeconds: number | null }>;
        status: () => Promise<any>;
        diagnostics: () => Promise<{ rates: Array<{ volumeId: string; bytesPerSecond: number; atIso: string }>; workingRoot: string | null; held: number; reportsWaiting: number; appVersion: string }>;
        start: (payload: { mountPoint: string }) => Promise<any>;
        pause: () => Promise<boolean>;
        resume: (payload: { mountPoint: string }) => Promise<any>;
        cancel: () => Promise<boolean>;
        onProgress: (handler: (view: any) => void) => () => void;
        onFileVerified: (handler: (clip: any) => void) => () => void;
        onFileFailed: (handler: (clip: any) => void) => () => void;
        onPaused: (handler: (view: any) => void) => () => void;
        onResumed: (handler: (view: any) => void) => () => void;
        onFinished: (handler: (view: any) => void) => () => void;
        onCancelled: (handler: (view: any) => void) => () => void;
      };
      /** The first run (core/device/onboarding.ts); the shapes are the module's own */
      onboarding?: {
        defaults: () => Promise<import('./onboarding/types').Defaults>;
        checkServer: (payload: { serverUrl: string }) => Promise<import('./onboarding/types').ServerCheck>;
        trustServer: (payload: { serverUrl: string; fingerprint: string | null }) => Promise<import('./onboarding/types').TrustResult>;
        signIn: (payload: { email: string; password: string }) => Promise<import('./onboarding/types').SignInResult>;
        chooseFolder: (payload?: { current?: string }) => Promise<{ ok: true; cancelled: boolean; folder: string | null }>;
        inspectFolder: (payload: { folder: string }) => Promise<import('./onboarding/types').FolderReport>;
        createFolder: (payload: { folder: string }) => Promise<{ ok: true; report: import('./onboarding/types').FolderReport } | { ok: false; message: string }>;
        enrol: (payload: { name: string; startAtLogin: boolean; workingFolder: string }) => Promise<{ folder: import('./onboarding/types').FolderReport; enrolment: import('./onboarding/types').Enrolment }>;
        approval: () => Promise<import('./onboarding/types').Enrolment>;
      };
      ui?: {
        pickFolder: () => Promise<{ ok: boolean; canceled: boolean; path: string | null }>;
        triggerAttentionTest?: (payload?: { reason?: string }) => Promise<any>;
        toggleMainWindow?: () => Promise<any>;
        openAttentionFromBubble?: () => Promise<any>;
        toast?: (payload: { kind: string; title: string; message?: string }) => Promise<any>;
      };
      config?: {
        getWatchedFolders: () => Promise<string[]>;
        setWatchedFolders: (payload: { folders: string[] }) => Promise<any>;
        get: () => Promise<any>;
        setMinimizeToTray: (payload: { minimizeToTray: boolean }) => Promise<any>;
        setUpdateUrl: (payload: { updateUrl: string }) => Promise<any>;
      };
      attention?: {
        decision: (payload: { reason: string; decision: string; details?: unknown }) => Promise<any>;
        dismiss?: () => Promise<any>;
      };
      sd?: {
        removalDecision: (payload: { decision: 'reinsert' | 'confirm_early_removal' }) => Promise<any>;
        bind: (payload: { hardwareId: string; cameraNumber: number; sdLabel: string; capacityBytes?: number }) => Promise<any>;
        getMounted: () => Promise<any>;
      };
      session?: {
        updateProgress: (payload: { filesCopied: number; filesPending: number }) => Promise<any>;
      };
      events?: {
        on: (channel: string, handler: (...args: any[]) => void) => () => void;
      };
      snapshot?: { get: (payload: { sessionId: string }) => Promise<any> };
      issues?: {
        list: () => Promise<any[]>;
        ack: (payload: { id: string }) => Promise<any>;
        clear: () => Promise<any>;
        report?: (payload: { severity: 'info' | 'warning' | 'error'; code?: string; message: string; data?: unknown }) => Promise<any>;
        onUpdated: (handler: (list: any[]) => void) => () => void;
      };
      media?: { getMetadata: (payload: { sessionId: string; relativePath: string }) => Promise<any> };
      backup?: {
        getConfig: () => Promise<any>;
        setConfig: (payload: { backupEnabled?: boolean; backupDestination?: string | null }) => Promise<any>;
        setDestinations: (payload: { destinations: string[] }) => Promise<any>;
        listDestinations: () => Promise<any[]>;
        start: (payload: { destRoot?: string }) => Promise<any>;
        getStatus: () => Promise<any>;
        getOverview?: () => Promise<any>;
        pause: () => Promise<any>;
        resume: () => Promise<any>;
        retryFailed: () => Promise<any>;
        bindDrive: (payload: { drivePath: string; driveLabel: string; driveSerial?: string }) => Promise<any>;
        listBoundDrives: () => Promise<any[]>;
        unbindDrive: (payload: { drivePath: string }) => Promise<any>;
        onProgress: (handler: (p: any) => void) => () => void;
        onStatus: (handler: (s: any) => void) => () => void;
        onFileError: (handler: (e: any) => void) => () => void;
        onComplete: (handler: (d: any) => void) => () => void;
        onError: (handler: (e: any) => void) => () => void;
      };
      copy?: {
        getState: () => Promise<any>;
        getSuggestedFolder: () => Promise<any>;
        createSdFolder: (payload: { folderPath: string }) => Promise<any>;
        onFileCopied: (handler: (d: any) => void) => () => void;
        onFileRenamed: (handler: (d: any) => void) => () => void;
      };
    };
  }
}

export {};
