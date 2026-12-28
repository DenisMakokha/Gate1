// The device says it is there, every thirty seconds (03, section 2). What it reports of its
// disk and its versions is kept with the device by the server; the counts are for its own
// screen, as the server counts from records. Each answer carries the version of what the server
// tells devices, so that a change is heard of within half a minute and the settings asked for again.

export type HeartbeatReport = {
  disk?: { type?: 'ssd' | 'hdd' | 'unknown'; free_mb?: number };
  encryption_enabled?: boolean;
  app_version?: string;
  os_version?: string;
  latency_ms?: number;
  counts?: { copying?: number; uploading?: number; queued_uploads?: number };
};

export type HeartbeatAnswer = { config_version?: number; cleanup_due?: boolean };

export type DeviceHeartbeatDeps = {
  /** Sends a report; throws when the server could not be reached or refused it. */
  send: (report: HeartbeatReport) => Promise<HeartbeatAnswer | null | undefined>;
  /** The report as things are now. */
  report: () => Promise<HeartbeatReport> | HeartbeatReport;
  /** The version of every answer, and the answer itself: whether the cleanup could touch this computer is said with it (04, section 17). */
  heard: (version: number | undefined, answer?: HeartbeatAnswer | null) => void;
  everyMs?: number;
  log: (action: string, detail?: Record<string, unknown>) => void;
};

export type Beat = 'sent' | 'failed';

export const HEARTBEAT_EVERY_MS = 30_000;

export class DeviceHeartbeat {
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<Beat> | null = null;
  private failing = false;

  constructor(private deps: DeviceHeartbeatDeps) {}

  get running(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.beat(); }, this.deps.everyMs ?? HEARTBEAT_EVERY_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One heartbeat. While one is on its way, the caller waits for that one: they never pile up. */
  beat(): Promise<Beat> {
    if (!this.inFlight) {
      this.inFlight = this.once().finally(() => { this.inFlight = null; });
    }
    return this.inFlight;
  }

  private async once(): Promise<Beat> {
    const report = await this.deps.report();

    try {
      const answer = await this.deps.send(report);
      this.failing = false;
      this.deps.heard(answer?.config_version, answer);
      return 'sent';
    } catch (error) {
      // Said once for as long as it lasts: a server that is down would otherwise be named every half minute
      if (!this.failing) {
        this.failing = true;
        this.deps.log('device.heartbeat_failed', { reason: (error as { message?: string } | null)?.message ?? String(error) });
      }
      return 'failed';
    }
  }
}
