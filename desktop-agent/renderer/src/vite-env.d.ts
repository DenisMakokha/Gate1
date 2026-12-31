/// <reference types="vite/client" />

declare global {
  interface Window {
    /** What the preload exposes (src/preload.ts); the shapes of cards and ingest are repeated in today/types.ts */
    gate1?: {
      core: { getStatus: () => Promise<any> };
      auth?: {
        login: (payload: { email: string; password: string }) => Promise<any>;
        me: () => Promise<any>;
        logout: () => Promise<any>;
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
        /** A disk that is in, can leave the computer, and is not a camera's card as far as the computer can tell */
        onNotCard: (handler: (payload: { drive: any }) => void) => () => void;
        onNotCardGone: (handler: (payload: { drive: any }) => void) => () => void;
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
      /** Tagging (core/tagging); the shapes are tagging/types.ts */
      tagging?: {
        list: () => Promise<import('./tagging/types').ListAnswer>;
        get: (payload: { mediaId: string }) => Promise<import('./tagging/types').ClipAnswer>;
        draft: (payload: { mediaId: string; values: import('./tagging/types').TagValues }) => Promise<{ ok: true }>;
        dropDraft: (payload: { mediaId: string }) => Promise<{ ok: true }>;
        save: (payload: { mediaId: string; values: import('./tagging/types').TagValues; revision: number; reason?: string }) => Promise<import('./tagging/types').SaveAnswer>;
        discard: (payload: { mediaId: string; reason: string; note?: string | null }) => Promise<import('./tagging/types').DiscardAnswer>;
        undiscard: (payload: { mediaId: string }) => Promise<import('./tagging/types').UndiscardAnswer>;
        /** The file takes the clip's name again, after the person renamed it in the folder (04, section 9) */
        nameFile: (payload: { mediaId: string }) => Promise<import('./tagging/types').NameFileAnswer>;
        openExternal: (payload: { mediaId: string }) => Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
      };
      /** Sync (core/sync): the queue of clips going to the server, and the person's word on it; the shapes are sync/types.ts */
      sync?: {
        status: () => Promise<import('./sync/types').SyncQueueView | null>;
        retry: (payload: { mediaId: string }) => Promise<boolean>;
        pause: () => Promise<import('./sync/types').SyncQueueView | null>;
        resume: () => Promise<import('./sync/types').SyncQueueView | null>;
        onProgress: (handler: (view: import('./sync/types').SyncQueueView) => void) => () => void;
      };
      /** The backup disk at this desk (core/backup); the shapes are backup/types.ts */
      backup?: {
        status: () => Promise<import('./backup/types').BackupView | null>;
        bind: (payload: { code: string }) => Promise<import('./backup/types').BindAnswer>;
        start: () => Promise<boolean>;
        stop: () => Promise<boolean>;
        onChanged: (handler: (view: import('./backup/types').BackupView) => void) => () => void;
      };
      /** What the server counts for this editor, and what it has told them (core/oversight/own.ts); the shapes are today/types.ts */
      oversight?: {
        onMe: (handler: (mine: import('./today/types').OwnCounts) => void) => () => void;
      };
      notify?: {
        onNote: (handler: (note: import('./today/types').Note) => void) => () => void;
        shown: (payload: { id: number }) => Promise<void>;
      };
      /** The small form beside the system's player (core/tagging/floating.ts): the window opens it, the form says when it is done */
      floating?: {
        open: (payload: { mediaId: string }) => Promise<{ ok: true } | { ok: false; reason: string; message: string }>;
        done: (payload: { mediaId: string | null }) => Promise<{ ok: true }>;
        onShow: (handler: (payload: { mediaId: string }) => void) => () => void;
      };
      ui?: {
        pickFolder: () => Promise<{ ok: boolean; canceled: boolean; path: string | null }>;
        toast?: (payload: { kind: string; title: string; message?: string }) => Promise<any>;
        /** The window's size for what it shows (core/tagging/window.ts) */
        setWorkspace?: (payload: { workspace: 'today' | 'tagging' }) => Promise<{ ok: true }>;
      };
      events?: {
        on: (channel: string, handler: (...args: any[]) => void) => () => void;
      };
      issues?: {
        list: () => Promise<any[]>;
        ack: (payload: { id: string }) => Promise<any>;
        clear: () => Promise<any>;
        report?: (payload: { severity: 'info' | 'warning' | 'error'; code?: string; message: string; data?: unknown }) => Promise<any>;
        onUpdated: (handler: (list: any[]) => void) => () => void;
      };
    };
  }
}

export {};
