import Store from 'electron-store';
import { DEFAULT_API_URL } from './constants';
import type { CertificatePin } from './config/serverConfig';

export type BoundBackupDrive = {
  drivePath: string;
  driveLabel: string;
  driveSerial?: string | null;
  boundAtIso: string;
};

export type Gate1Config = {
  apiUrl: string;
  /** The server's address, once it became a setting (core/config/serverConfig.ts) */
  serverUrl?: string;
  /** The authority the person trusted for that server */
  certificate?: CertificatePin;
  /** Where copies land (04, section 3, the fourth screen) */
  workingRoot?: string;
  updateUrl?: string;
  autoStart?: boolean;
  minimizeToTray?: boolean;
  watchedFolders?: string[];
  backupEnabled?: boolean;
  backupDestination?: string | null;
  backupDestinations?: string[];
  boundBackupDrives?: BoundBackupDrive[];
};

export type Gate1LocalState = {
  deviceId?: string;
  agentId?: string;
  /** This computer as a device of the server, once it has joined (core/device/enrolment.ts) */
  device?: { agentId: string; state: string; joinedAtIso: string };
  config: Gate1Config;
  agentConfig?: unknown;
  activeSdSession?: unknown;
  eventPolicyCipher?: string;
  activeEventId?: number | null;
  activeEventName?: string | null;
  activeEventFetchedAtIso?: string | null;
  lastKnownActiveEventId?: number | null;
  lastKnownActiveEventAtIso?: string | null;
  lastBackupSummary?: unknown;
  /** How long a sign-in token lasts, in seconds, as the server reported it. */
  tokenLifetimeSec?: number;
  /** Why the server ended the last sign-in, until the person signs in again. */
  signedOutReason?: string | null;
};

export const store = new Store<Gate1LocalState>({
  name: 'gate1-agent-v2',
  defaults: {
    config: {
      apiUrl: DEFAULT_API_URL,
      updateUrl: DEFAULT_API_URL,
      autoStart: true,
      minimizeToTray: true,
      watchedFolders: [],
      backupEnabled: false,
      backupDestination: null,
      backupDestinations: [],
    },
  },
});
