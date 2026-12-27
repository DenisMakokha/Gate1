// Drives on Linux: lsblk answers with JSON, every block device under its disk.
//
// The fixtures are written from lsblk's documented JSON; they have not been recorded on a Linux
// machine (2.7 does that, and __tests__/fixtures/linux-*.json with it).
import type { Run } from '../device/workingFolder';
import { toDrive, volumeId, type Bus, type Drive, type VolumeFacts } from './types';

type LsblkNode = {
  name?: string;
  path?: string;
  type?: string;
  size?: number | null;
  fstype?: string | null;
  label?: string | null;
  uuid?: string | null;
  mountpoint?: string | null;
  rm?: string | boolean | null;
  tran?: string | null;
  model?: string | null;
  serial?: string | null;
  children?: LsblkNode[];
};

export type LsblkAnswer = { blockdevices?: LsblkNode[] };

/** The filesystems that are somebody else's: a share is not a drive of this computer */
const SHARED = ['cifs', 'smb', 'nfs', 'nfs4', 'smb2', 'fuse.gvfsd-fuse', 'afp', 'sshfs'];

/** The bus a device is on, as lsblk's TRAN names it */
export function busOf(tran: string | null | undefined): Bus {
  const said = (tran ?? '').toLowerCase();

  if (said === 'usb') return 'usb';
  if (said.startsWith('mmc')) return 'sd';
  if (['sata', 'nvme', 'sas', 'iscsi', 'loop', 'raid'].includes(said)) return 'internal';
  if (!said) return 'unknown';
  return 'other';
}

function flag(value: string | boolean | null | undefined): boolean | null {
  if (value === true || value === '1') return true;
  if (value === false || value === '0') return false;
  return null;
}

/** Whether the medium can be taken out, and its bus: a partition says what its disk says */
function mediumOf(node: LsblkNode, inherited?: { rm: boolean | null; tran: string | null }): { removable: boolean | null; bus: Bus } {
  const removable = flag(node.rm) ?? inherited?.rm ?? null;
  const tran = node.tran || inherited?.tran || null;

  return { removable, bus: busOf(tran) };
}

/** Every mounted filesystem, each with the medium it is on */
export function readLsblkDrives(answer: LsblkAnswer): Drive[] {
  const facts: VolumeFacts[] = [];

  const walk = (nodes: LsblkNode[] | undefined, inherited?: { rm: boolean | null; tran: string | null }) => {
    for (const node of nodes ?? []) {
      const medium = mediumOf(node, inherited);
      const whole = { rm: medium.removable, tran: node.tran || inherited?.tran || null };

      if (node.mountpoint && node.fstype && !SHARED.includes(node.fstype)) {
        facts.push({
          id: volumeId({ uuid: node.uuid, serial: null, sizeBytes: node.size ?? null }),
          label: node.label ?? null,
          mountPoint: node.mountpoint,
          fileSystem: node.fstype,
          sizeBytes: node.size ?? null,
          freeBytes: null,
          removable: medium.removable,
          bus: medium.bus,
          device: node.path || node.name || '',
          serial: null,
        });
      }

      walk(node.children, whole);
    }
  };

  walk(answer.blockdevices);

  return facts.map(toDrive).filter((drive): drive is Drive => drive !== null);
}

const COLUMNS = 'NAME,PATH,TYPE,SIZE,FSTYPE,LABEL,UUID,MOUNTPOINT,RM,TRAN,MODEL,SERIAL';

/** What lsblk is asked, so that a recording on hardware asks the same (scripts/record-drives.mjs). */
export const LSBLK_ARGS = ['-J', '-b', '-o', COLUMNS];

/** The mounted volumes of this computer. Throws when lsblk does not answer. */
export async function listLinuxDrives(run: Run): Promise<Drive[]> {
  const text = await run('lsblk', LSBLK_ARGS);

  try {
    return readLsblkDrives(JSON.parse(text));
  } catch {
    return [];
  }
}
