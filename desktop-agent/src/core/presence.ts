import type { IngestView } from './ingest/session';

/**
 * What the server is told of the person's presence: whether they are at their computer (who is
 * online, POST /users/heartbeat) and what they are doing there. Until 31 December 2026 the
 * activity sent was read from the earlier agent's states, which the window no longer goes
 * through, so a person copying a card was said to be idle.
 */

/** The work under way on this computer, as the window shows it */
export type PresenceNow = {
  /** The card being copied, or null when none is */
  session: IngestView | null;
  /** Copies going up to the server now */
  uploading: number;
  /** Clips that wait to be named */
  toName: number;
};

/** What the person is doing, in plain words: the card first, then what goes up, then what waits for a name */
export function activityOf(now: PresenceNow): string {
  const session = now.session;

  if (session && session.state !== 'done') {
    switch (session.state) {
      case 'copying': return `Copying ${session.cardLabel}`;
      case 'paused': return `Copying ${session.cardLabel}, paused`;
      case 'finishing': return `Finishing ${session.cardLabel}`;
      case 'cancelling': return `Cancelling ${session.cardLabel}`;
    }
  }

  if (now.uploading > 0) return 'Uploading clips';

  if (now.toName > 0) return `${now.toName} clip${now.toName === 1 ? '' : 's'} to name`;

  return 'At the desk';
}

/**
 * Says that the person has left (POST /users/offline) within a time, whatever the server does:
 * the quit of the app waits for it, and must not hang on a server that cannot be reached.
 */
export function sayLeaving(send: () => Promise<unknown>, waitMs = 1500): Promise<void> {
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const done = () => { clearTimeout(timer); resolve(); };
    timer = setTimeout(done, waitMs);
    Promise.resolve()
      .then(send)
      .then(done, done);
  });
}
