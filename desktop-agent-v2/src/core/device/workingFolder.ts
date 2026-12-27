import { promises as fs } from 'fs';
import path from 'path';

// The working folder (04, section 3, the fourth screen): where copies land before they go to
// the server. It must be on a local disk (not a network share, not the card) with room to
// work in. A hard disk, or a disk without encryption, is a warning and not a block, and is
// reported to the server so that administrators see it.

/** What a meeting's copies need at the least. */
export const NEEDED_FREE_GB = 100;

export type DiskType = 'ssd' | 'hdd' | 'unknown';
export type Encryption = 'on' | 'off' | 'unknown';

export type WorkingFolderReport = {
  folder: string;
  exists: boolean;
  freeGb: number | null;
  diskType: DiskType;
  encryption: Encryption;
  /** What stops the person here, until it is put right */
  problems: Array<'missing' | 'not-local' | 'no-room'>;
  /** What is said, and told to the server, and goes on */
  warnings: Array<'hard-disk' | 'not-encrypted'>;
  ok: boolean;
};

export type DiskFacts = {
  /** Null when the system did not say */
  removable: boolean | null;
  network: boolean | null;
  diskType: DiskType;
  encryption: Encryption;
};

/** Where copies go unless the person chooses elsewhere (04, section 3). */
export function defaultWorkingFolder(platform: NodeJS.Platform, home: string): string {
  if (platform === 'win32') return path.win32.join(home, 'Videos', 'Gate1');
  if (platform === 'darwin') return path.join(home, 'Movies', 'Gate1');

  return path.join(home, 'Videos', 'Gate1');
}

/** A path that names a network share outright: `\\server\share` or `//server/share`. */
export function namesNetworkShare(folder: string): boolean {
  return /^(\\\\|\/\/)[^\\\/]+[\\\/]/.test(folder);
}

const GB = 1e9;

/** The decision, apart from how the facts were found. */
export function judgeWorkingFolder({
  folder,
  exists,
  freeBytes,
  facts,
  neededGb = NEEDED_FREE_GB,
}: {
  folder: string;
  exists: boolean;
  freeBytes: number | null;
  facts: DiskFacts;
  neededGb?: number;
}): WorkingFolderReport {
  const freeGb = freeBytes === null ? null : Math.round((freeBytes / GB) * 10) / 10;
  const problems: WorkingFolderReport['problems'] = [];
  const warnings: WorkingFolderReport['warnings'] = [];

  if (!exists) {
    problems.push('missing');
  } else {
    if (namesNetworkShare(folder) || facts.network === true || facts.removable === true) problems.push('not-local');
    if (freeGb === null || freeGb < neededGb) problems.push('no-room');
  }

  if (facts.diskType === 'hdd') warnings.push('hard-disk');
  if (facts.encryption === 'off') warnings.push('not-encrypted');

  return { folder, exists, freeGb, diskType: facts.diskType, encryption: facts.encryption, problems, warnings, ok: problems.length === 0 };
}

export type Run = (command: string, args: string[]) => Promise<string>;

const unknownFacts: DiskFacts = { removable: null, network: null, diskType: 'unknown', encryption: 'unknown' };

/** The last line of `df`'s answer names the volume a folder is on. */
export function mountPointOf(dfOutput: string): string | null {
  const lines = dfOutput.trim().split('\n');

  if (lines.length < 2) return null;

  const columns = lines[lines.length - 1].trim().split(/\s+/);

  return columns[columns.length - 1] ?? null;
}

// macOS: what diskutil says about a volume, and what fdesetup says about FileVault

const NETWORK_PROTOCOLS = /\b(SMB|AFP|NFS|CIFS|WebDAV|FTP|NetAT)\b/i;

export function readDiskutil(text: string): { solidState: boolean | null; removable: boolean | null; network: boolean | null } {
  const field = (name: string): string | null => {
    for (const line of text.split('\n')) {
      const match = line.match(new RegExp(`^\\s*${name}:\\s*(.*?)\\s*$`));

      if (match) return match[1];
    }

    return null;
  };

  const media = field('Removable Media');
  const protocol = field('Protocol');

  return {
    solidState: field('Solid State') === 'Yes' ? true : field('Solid State') === 'No' ? false : null,
    removable: media === 'Removable' ? true : media === 'Fixed' ? false : null,
    network: protocol ? NETWORK_PROTOCOLS.test(protocol) : null,
  };
}

export function readFileVaultStatus(text: string): Encryption {
  if (/FileVault is On/i.test(text)) return 'on';
  if (/FileVault is Off/i.test(text)) return 'off';

  return 'unknown';
}

async function macosFacts(folder: string, run: Run): Promise<DiskFacts> {
  const mount = mountPointOf(await run('df', ['-P', folder]));

  if (!mount) return unknownFacts;

  const volume = readDiskutil(await run('diskutil', ['info', mount]));
  const encryption = readFileVaultStatus(await run('fdesetup', ['status']));

  return {
    removable: volume.removable,
    network: volume.network,
    diskType: volume.solidState === true ? 'ssd' : volume.solidState === false ? 'hdd' : 'unknown',
    encryption,
  };
}

// Windows: what PowerShell says about the drive the folder is on

export function readWindowsDriveType(text: string): { removable: boolean | null; network: boolean | null } {
  const type = Number(text.trim());

  // 2 is a removable drive (a card), 3 a local disk, 4 a network drive
  if (type === 2) return { removable: true, network: false };
  if (type === 3) return { removable: false, network: false };
  if (type === 4) return { removable: false, network: true };

  return { removable: null, network: null };
}

export function readWindowsMediaType(text: string): DiskType {
  const media = text.trim().toLowerCase();

  return media.includes('ssd') ? 'ssd' : media.includes('hdd') ? 'hdd' : 'unknown';
}

export function readBitLockerStatus(text: string): Encryption {
  // 0 is off and 5 is being turned off; 1, 2, 4 and 6 are on in one way or another
  const said = text.trim();

  if (!said) return 'unknown';

  const status = Number(said);

  if (status === 0 || status === 5) return 'off';
  if (status === 1 || status === 2 || status === 4 || status === 6) return 'on';

  return 'unknown';
}

function windowsLetter(folder: string): string | null {
  const root = path.win32.parse(folder).root;

  return /^[a-zA-Z]:\\?$/.test(root) ? root.slice(0, 1) : null;
}

async function windowsFacts(folder: string, run: Run): Promise<DiskFacts> {
  const letter = windowsLetter(folder);

  if (!letter) return { ...unknownFacts, network: true };

  const powershell = (script: string) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  const drive = readWindowsDriveType(await powershell(`(Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='${letter}:'").DriveType`));
  let diskType: DiskType = 'unknown';
  let encryption: Encryption = 'unknown';

  try {
    diskType = readWindowsMediaType(await powershell(`(Get-Partition -DriveLetter ${letter} | Get-Disk | Get-PhysicalDisk).MediaType`));
  } catch {
    // Home editions have no disk cmdlets: the disk's kind is simply not said
  }

  try {
    encryption = readBitLockerStatus(await powershell(`(Get-BitLockerVolume -MountPoint '${letter}:').ProtectionStatus`));
  } catch {
    // Without BitLocker cmdlets the answer is not known, and not claimed
  }

  return { ...drive, diskType, encryption };
}

// Linux: what lsblk says about the device the folder is on

export function readLsblk(json: string, mount: string): DiskFacts {
  let tree: { blockdevices?: LsblkNode[] };

  try {
    tree = JSON.parse(json);
  } catch {
    return unknownFacts;
  }

  const find = (nodes: LsblkNode[] | undefined, under: LsblkNode[]): LsblkNode[] | null => {
    for (const node of nodes ?? []) {
      if (node.mountpoint === mount) return [...under, node];

      const below = find(node.children, [...under, node]);

      if (below) return below;
    }

    return null;
  };

  const chain = find(tree.blockdevices, []);

  if (!chain) return unknownFacts;

  const device = chain[chain.length - 1];
  const networkFs = /^(cifs|smbfs|nfs|nfs4|afpfs|fuse\.sshfs|fuse\.ftpfs)$/i.test(device.fstype ?? '');
  // Encryption, when a layer of the chain is a mapped (decrypted) device
  const encrypted = chain.some((node) => node.type === 'crypt' || node.fstype === 'crypto_LUKS');

  return {
    removable: device.rm === '1' ? true : device.rm === '0' ? false : null,
    network: networkFs,
    diskType: device.rota === '0' ? 'ssd' : device.rota === '1' ? 'hdd' : 'unknown',
    encryption: encrypted ? 'on' : 'unknown',
  };
}

type LsblkNode = { name?: string; type?: string; fstype?: string | null; rm?: string | null; rota?: string | null; mountpoint?: string | null; children?: LsblkNode[] };

async function linuxFacts(folder: string, run: Run): Promise<DiskFacts> {
  const mount = mountPointOf(await run('df', ['-P', folder]));

  if (!mount) return unknownFacts;

  return readLsblk(await run('lsblk', ['--json', '--output', 'NAME,TYPE,FSTYPE,RM,ROTA,MOUNTPOINT']), mount);
}

/**
 * Looks at the folder: whether it is there, how much room it has, and what kind of disk it is
 * on. The commands are this system's; when one is missing or refuses, that fact is simply not
 * said, and never guessed.
 */
export async function inspectWorkingFolder({
  folder,
  platform,
  run,
  stat = (target) => fs.statfs(target),
}: {
  folder: string;
  platform: NodeJS.Platform;
  run: Run;
  stat?: (target: string) => Promise<{ bavail: number; bsize: number }>;
}): Promise<WorkingFolderReport> {
  let exists = true;
  let freeBytes: number | null = null;

  try {
    const space = await stat(folder);

    freeBytes = space.bavail * space.bsize;
  } catch {
    exists = false;
  }

  let facts: DiskFacts = unknownFacts;

  if (exists) {
    try {
      if (platform === 'darwin') facts = await macosFacts(folder, run);
      else if (platform === 'win32') facts = await windowsFacts(folder, run);
      else if (platform === 'linux') facts = await linuxFacts(folder, run);
    } catch {
      // The system did not answer: nothing is claimed about the disk
    }
  }

  return judgeWorkingFolder({ folder, exists, freeBytes, facts });
}
