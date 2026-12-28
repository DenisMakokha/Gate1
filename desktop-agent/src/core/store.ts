import Store from 'electron-store';
import type { DeviceConfigAnswer } from './config/deviceConfig';
import type { CertificatePin } from './config/serverConfig';
import type { Encryption, DiskType } from './device/workingFolder';

export type BoundBackupDrive = {
  drivePath: string;
  driveLabel: string;
  driveSerial?: string | null;
  boundAtIso: string;
};

export type Gate1Config = {
  /** The API address as the earlier agent stored it, before the address became a setting. Only an install that was at work then has it (core/config/serverConfig.ts) */
  apiUrl?: string;
  /** The server's address, once it became a setting (core/config/serverConfig.ts) */
  serverUrl?: string;
  /** The authority the person trusted for that server */
  certificate?: CertificatePin;
  /** Where copies land (04, section 3, the fourth screen) */
  workingRoot?: string;
  /** What was found about that disk when the folder was chosen: said with every heartbeat (03, section 2) */
  diskFacts?: { type: DiskType; encryption: Encryption };
  autoStart?: boolean;
  minimizeToTray?: boolean;
  /** Drives the earlier agent had bound for its copies: nothing binds one any more, and a bound one is never taken for a card (04, section 4) */
  boundBackupDrives?: BoundBackupDrive[];
};

export type Gate1LocalState = {
  deviceId?: string;
  agentId?: string;
  /** This computer as a device of the server, once it has joined (core/device/enrolment.ts) */
  device?: { agentId: string; state: string; joinedAtIso: string };
  config: Gate1Config;
  /** The last answer of the server to this device: the meeting in progress and its settings, with their version (core/config/deviceConfig) */
  deviceConfig?: DeviceConfigAnswer;
  /** How long a sign-in token lasts, in seconds, as the server reported it. */
  tokenLifetimeSec?: number;
  /** Why the server ended the last sign-in, until the person signs in again. */
  signedOutReason?: string | null;
  /** The last note of the server (a leader's nudge, an alert) the window has shown, so none is shown twice (core/oversight/own.ts) */
  lastShownNoteId?: number;
};

export const store = new Store<Gate1LocalState>({
  name: 'gate1-agent-v2',
  defaults: {
    config: {
      autoStart: true,
      minimizeToTray: true,
    },
  },
});
