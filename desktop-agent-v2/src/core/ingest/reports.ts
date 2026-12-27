// What a copy session tells the server, in the order it happened (04, section 5.3: the
// server unreachable means the reports wait, not that they are lost). A clip is said to be
// copied before the session is said to be over, always: the line sends the first report
// that is still waiting and stops there when it is not taken, so nothing overtakes it.
import { randomUUID } from 'crypto';
import { readJson, writeJson } from './durable';
import { isFinalRejection } from '../offlineQueue';

export type Report = { endpoint: string; payload: Record<string, unknown> };
type Waiting = Report & { id: string; addedAtIso: string };

export type ReportLineDeps = {
  file: string;
  /** Sends one report and answers what the server said; it throws when the server did not take it */
  send: (report: Report) => Promise<unknown>;
  /** Whether the server's refusal is final, so that trying again is pointless; finalRefusal unless given */
  isFinal?: (error: unknown) => boolean;
  onSent?: (report: Report, answer: unknown) => void;
  onDropped?: (report: Report, error: unknown) => void;
};

/** A refusal the server will not take back. Being signed out or asked to wait may clear up; a 403 here never does: the clip or session is another computer's. */
export function finalRefusal(error: unknown): boolean {
  if (isFinalRejection(error)) return true;
  const status = (error as { response?: { status?: number } } | null)?.response?.status;

  return status === 403;
}

export class ReportLine {
  private waiting: Waiting[] = [];
  private chain: Promise<void> = Promise.resolve();
  private deps: ReportLineDeps;

  constructor(deps: ReportLineDeps) {
    this.deps = deps;
  }

  /** What was still waiting when the agent last stopped */
  async load(): Promise<void> {
    const found = await readJson<unknown>(this.deps.file, []);

    this.waiting = Array.isArray(found) ? (found as Waiting[]).filter((item) => typeof item?.endpoint === 'string' && item.payload) : [];
  }

  size(): number {
    return this.waiting.length;
  }

  has(match: (report: Report) => boolean): boolean {
    return this.waiting.some(match);
  }

  /** Kept on the disk first, then sent as soon as the line is free. */
  async add(report: Report): Promise<void> {
    this.waiting.push({ ...report, id: randomUUID(), addedAtIso: new Date().toISOString() });
    await this.persist();

    await this.flush();
  }

  /** Sends what is waiting, in order, until one is not taken. Calls overlap safely: the later one waits for the earlier. */
  flush(): Promise<void> {
    const turn = this.chain.then(() => this.drain());

    this.chain = turn.catch(() => undefined);

    return turn;
  }

  private async drain(): Promise<void> {
    let sent = false;

    while (this.waiting.length > 0) {
      const next = this.waiting[0];

      try {
        const answer = await this.deps.send(next);

        this.waiting.shift();
        sent = true;
        this.deps.onSent?.(next, answer);
      } catch (error) {
        if ((this.deps.isFinal ?? finalRefusal)(error)) {
          this.waiting.shift();
          sent = true;
          this.deps.onDropped?.(next, error);

          continue;
        }

        break;
      }
    }

    if (sent) await this.persist();
  }

  private async persist(): Promise<void> {
    await writeJson(this.deps.file, this.waiting);
  }
}
