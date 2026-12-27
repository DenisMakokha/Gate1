// What is plugged in (docs/upgrade/04-editor-agent.md, section 4): one reader a system, and
// the watching that says when a drive comes and goes.
import { EventEmitter } from 'events';
import { listLinuxDrives } from './linux';
import { listMacDrives } from './macos';
import type { Drive } from './types';
import { listWindowsDrives } from './windows';

export * from './types';

/** Runs a command and answers what it wrote; the real one is execFile, a test stands in */
export type Run = (command: string, args: string[]) => Promise<string>;
/** The room on a volume, as fs.statfs says it */
export type Stat = (target: string) => Promise<{ bavail: number; bsize: number }>;

/** The mounted volumes of a computer, by its system; a system it does not know has none here */
export async function listDrives({ platform, run, stat }: { platform: NodeJS.Platform; run: Run; stat?: Stat }): Promise<Drive[]> {
  const listed = platform === 'darwin' ? await listMacDrives(run)
    : platform === 'win32' ? await listWindowsDrives(run)
    : platform === 'linux' ? await listLinuxDrives(run)
    : [];

  if (!stat) return listed;

  // The room is asked of the volume itself on every system: lsblk does not say it, and what a
  // card has left changes while it is copied from
  return Promise.all(listed.map(async (drive) => {
    try {
      const space = await stat(drive.mountPoint);

      return { ...drive, freeBytes: space.bavail * space.bsize };
    } catch {
      return drive;
    }
  }));
}

/** How often the watcher looks, where a system cannot say at once */
export const DRIVE_POLL_MS = 2000;

/**
 * Says when a drive comes and goes, by looking every two seconds; where a system can tell at
 * once, that is added on top of this. A drive is known by its volume id, so the same card in
 * another letter is the same drive, and a card formatted again is another one.
 */
export class DriveWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private scanning = false;
  private seen = new Map<string, Drive>();

  constructor(private readonly deps: { list: () => Promise<Drive[]>; pollMs?: number; onError?: (error: unknown) => void }) {
    super();
  }

  start(lookAtOnce = true) {
    if (this.timer) return;

    if (lookAtOnce) void this.scan();
    this.timer = setInterval(() => void this.scan(), this.deps.pollMs ?? DRIVE_POLL_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** What was seen at the last look */
  mounted(): Drive[] {
    return [...this.seen.values()];
  }

  async scan(): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;

    try {
      const now = new Map((await this.deps.list()).map((drive) => [drive.id, drive]));

      for (const [id, drive] of now) {
        const before = this.seen.get(id);
        // The same volume at another place is gone from the one and come to the other
        const moved = before && before.mountPoint !== drive.mountPoint;

        if (moved) this.emit('removed', before);
        if (!before || moved) this.emit('added', drive);
        this.seen.set(id, drive);
      }

      for (const [id, drive] of this.seen) {
        if (now.has(id)) continue;
        this.seen.delete(id);
        this.emit('removed', drive);
      }
    } catch (error) {
      this.deps.onError?.(error);
    } finally {
      this.scanning = false;
    }
  }
}
