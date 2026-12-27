// The share of the link one editor's computer takes (04, section 8; 03, section 6). Bytes are
// taken out of an allowance that fills again every second, so that a card being copied, and a
// clip being watched elsewhere, keep theirs. While a copy is under way the allowance is smaller,
// so that the copy has the disk; on a computer whose folder is a hard disk, nothing goes until
// the copy ends.

type Waiter = { bytes: number; resolve: () => void; timer: NodeJS.Timeout | null };

export class TokenBucket {
  private tokens: number;
  private filledAt: number;
  private waiting: Waiter[] = [];
  private held = false;

  /**
   * @param bytesPerSecond The allowance per second; 0 is no limit
   * @param burstBytes What may be taken at once before the allowance counts: room for two chunks
   */
  constructor(private bytesPerSecond: number, private burstBytes: number = bytesPerSecond * 2) {
    this.tokens = burstBytes;
    this.filledAt = Date.now();
  }

  /** The allowance per second from now on; what was taken stays taken. 0 is no limit. */
  setRate(bytesPerSecond: number): void {
    this.bytesPerSecond = Math.max(0, bytesPerSecond);
    this.burstBytes = Math.max(this.burstBytes, this.bytesPerSecond * 2);
    this.drain();
  }

  /** Held: nothing more is taken until it is let go. */
  setHeld(held: boolean): void {
    this.held = held;

    if (!held) this.drain();
  }

  /** How many takings wait. */
  get waitingCount(): number {
    return this.waiting.length;
  }

  /** Resolves when `bytes` may be sent: at once while the allowance covers them or there is no limit, held back while a copy on a hard disk is under way. */
  take(bytes: number): Promise<void> {
    this.fill();

    // Earlier askers go first, even when the allowance would cover this one
    if (!this.held && this.waiting.length === 0 && (this.bytesPerSecond === 0 || this.tokens >= bytes)) {
      if (this.bytesPerSecond !== 0) this.tokens -= bytes;

      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.waiting.push({ bytes, resolve, timer: null });
      this.drain();
    });
  }

  /** Brings the allowance up to date with the time that passed. */
  private fill(): void {
    const now = Date.now();
    const seconds = Math.max(0, now - this.filledAt) / 1000;

    this.filledAt = now;
    this.tokens = Math.min(this.burstBytes, this.tokens + seconds * this.bytesPerSecond);
  }

  private drain(): void {
    while (this.waiting.length > 0) {
      if (this.held) return;

      // No limit from now on: nothing is counted, so what waits goes
      if (this.bytesPerSecond === 0) {
        for (const waiter of this.waiting.splice(0)) {
          if (waiter.timer !== null) clearTimeout(waiter.timer);
          waiter.resolve();
        }

        return;
      }

      this.fill();

      const next = this.waiting[0];

      if (this.tokens >= next.bytes) {
        this.tokens -= next.bytes;
        this.waiting.shift();
        next.resolve();

        continue;
      }

      // Not enough yet: looked at again when the allowance will cover it
      const until = Math.ceil(((next.bytes - this.tokens) / this.bytesPerSecond) * 1000);

      if (next.timer === null) next.timer = setTimeout(() => { const me = next; me.timer = null; this.drain(); }, until);

      return;
    }
  }
}
