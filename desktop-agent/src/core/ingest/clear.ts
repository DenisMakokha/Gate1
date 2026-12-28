// Clearing a card (04, section 6). The card is offered for clearing as soon as
// its copies are verified here; nothing waits for the server to have them. All
// of this must hold, and is asked again a moment before anything is deleted:
// the switch is on; the server said all_clear; every eligible clip has a local
// file the size it was verified at; every file on the card still has the size
// and time it had at discovery; the card is the volume that was copied. Then
// file by file: delete, write down, go on. A file that cannot be deleted is
// said as kept, with the reason. The agent never formats a card, never deletes
// a folder, and never deletes a file it did not copy.
import { EventEmitter } from 'events';
import { promises as fs } from 'fs';
import { join } from 'path';
import type { Drive } from '../drives';
import type { Report, ReportLine } from './reports';
import type { ClipRegistry, HeldClip } from './registry';

export type CardRef = { id: number; label: string };

export type Blocked = { media_id: string; path?: string | null; reason: string };

export type ReleaseAnswer = {
  all_clear: boolean;
  reason?: string;
  card?: { id: number; card_status: string; volume_id?: string | null } | null;
  eligible?: string[];
  blocked?: Blocked[];
  files?: Array<{ media_id: string; path: string; size: number; mtime: number | null; local_path: string; sha256: string | null }>;
};

export type ClearRefusal =
  | { reason: 'switched-off' | 'unreachable' | 'session-open' | 'unknown-card' | 'not-ready' | 'nothing-to-clear' | 'not-held' | 'other-volume'; message: string; blocked?: Blocked[] };

export type ClearCheck = ({ ok: false } & ClearRefusal) | { ok: true; card: CardRef; files: ClearFile[] };

/** A file the agent is ready to delete from the card, with what it holds of it */
export type ClearFile = { mediaId: string; path: string; size: number; mtime: number; sidecars: string[]; clip: HeldClip };

export type ClearResult = {
  ok: true;
  card: CardRef;
  deleted: Array<{ mediaId: string; path: string; sidecars: string[] }>;
  kept: Array<{ mediaId: string | null; path: string; reason: string }>;
  /** Whether the server took the report; if not, it waits in the line */
  saidToServer: boolean;
};

export type ClearingDeps = {
  /** The switch an administrator sets: policies.clear_card_enabled */
  clearEnabled: () => boolean;
  api: { releaseCheck: (cardId: number) => Promise<ReleaseAnswer> };
  /** A card is cleared only with the server's word, so a server that cannot be reached is not worked around */
  online: () => boolean;
  /** The reports of cards and sessions, in order; the cleared report joins it */
  reports: ReportLine;
  registry: ClipRegistry;
  stat?: (at: string) => Promise<{ size: number; mtimeMs: number }>;
  remove?: (at: string) => Promise<void>;
  now?: () => number;
  log?: (action: string, data?: Record<string, unknown>) => void;
};

const messages: Record<ClearRefusal['reason'], string> = {
  'switched-off': 'Clearing cards is switched off. An administrator can switch it on.',
  unreachable: 'The server cannot be reached. A card is cleared only with the server\'s word.',
  'session-open': 'A copy is under way on this card.',
  'unknown-card': 'The server does not know this card.',
  'not-ready': 'Not every clip on this card has a verified copy that may be cleared from here.',
  'nothing-to-clear': 'There is nothing on this card to clear.',
  'not-held': 'This computer cannot vouch for the copies of these clips.',
  'other-volume': 'The card in the computer is not the volume these clips were copied from.',
};

type Asked<T> = { ok: true; answer: T } | { ok: false; reason: 'unreachable' | 'switched-off' | 'session-open' | 'unknown-card'; message: string };

/** Asks the server, and reads a refusal as what a person can do about it. */
async function askServer<T>(deps: ClearingDeps, call: () => Promise<T>): Promise<Asked<T>> {
  if (!deps.online()) return { ok: false, reason: 'unreachable', message: messages.unreachable };

  try {
    return { ok: true, answer: await call() };
  } catch (error) {
    const status = (error as { response?: { status?: number } } | null)?.response?.status;
    // The server's switch (S-11): an administrator may switch clearing off for everyone, and the server says so
    const reason = status === 403 ? 'switched-off' : status === 409 ? 'session-open' : status === 404 ? 'unknown-card' : 'unreachable';

    return { ok: false, reason, message: messages[reason] };
  }
}

export class Clearing extends EventEmitter {
  private deps: ClearingDeps;

  constructor(deps: ClearingDeps) {
    super();
    this.deps = deps;
  }

  /** Whether the card may be cleared here now, and which files: the server's word, then this computer's. */
  async check(drive: Drive, card: CardRef): Promise<ClearCheck> {
    if (!this.deps.clearEnabled()) return { ok: false, reason: 'switched-off', message: messages['switched-off'] };

    const asked = await askServer(this.deps, () => this.deps.api.releaseCheck(card.id));

    if (!asked.ok) return asked;

    const answer = asked.answer;

    if (!answer.all_clear) {
      return answer.reason === 'nothing_to_clear'
        ? { ok: false, reason: 'nothing-to-clear', message: messages['nothing-to-clear'], blocked: [] }
        : { ok: false, reason: 'not-ready', message: messages['not-ready'], blocked: answer.blocked ?? [] };
    }

    // The card in the computer is not the volume the server knows these clips of
    if (answer.card?.volume_id && answer.card.volume_id !== drive.id) {
      return { ok: false, reason: 'other-volume', message: messages['other-volume'], blocked: (answer.files ?? []).map((file) => ({ media_id: file.media_id, path: file.path, reason: 'other_volume' })) };
    }

    const files = await this.filesOf(drive, answer);

    // The server says all clear, but this computer cannot vouch for every file
    if (files.blocked.length > 0) return { ok: false, reason: 'not-held', message: messages['not-held'], blocked: files.blocked };

    return { ok: true, card: { id: card.id, label: card.label }, files: files.ready };
  }

  /** Deletes the files from the card, one by one, after asking everything again; then says exactly what went and what stayed. */
  async clear(drive: Drive, card: CardRef): Promise<ClearCheck | ClearResult> {
    const check = await this.check(drive, card);

    if (!check.ok) return check;

    const stat = this.deps.stat ?? ((at: string) => fs.stat(at));
    const remove = this.deps.remove ?? ((at: string) => fs.unlink(at));
    const deleted: ClearResult['deleted'] = [];
    const kept: ClearResult['kept'] = [];
    const exists = async (at: string) => stat(at).then(() => true, () => false);

    for (const file of check.files) {
      const onCard = join(drive.mountPoint, ...file.path.split('/'));
      let gone = false;

      try {
        // Asked again, just before deleting: the same file, not a new recording; and the copy here is whole
        const [now, local] = await Promise.all([stat(onCard), stat(file.clip.localPath)]);

        if (now.size !== file.size || Math.floor(now.mtimeMs / 1000) !== file.mtime) throw new Error('The file on the card is not the file that was copied.');
        if (local.size !== file.size) throw new Error('The copy on this computer is not the size it was verified at.');

        await remove(onCard);
        gone = true;

        const sidecars: string[] = [];

        for (const sidecar of file.sidecars) {
          const at = join(drive.mountPoint, ...sidecar.split('/'));

          // Only what this computer copied, and only if it is still there
          if (!(await exists(at))) continue;

          try {
            await remove(at);
            sidecars.push(sidecar);
          } catch (error) {
            kept.push({ mediaId: file.mediaId, path: sidecar, reason: (error as Error)?.message ?? 'could not be deleted' });
          }
        }

        deleted.push({ mediaId: file.mediaId, path: file.path, sidecars });
      } catch (error) {
        // A file already gone from the card is gone: said so, not kept. A copy gone from here is the file kept.
        if ((error as { code?: string }).code === 'ENOENT' && !(await exists(onCard))) {
          deleted.push({ mediaId: file.mediaId, path: file.path, sidecars: [] });
        } else {
          const reason = (error as { code?: string }).code === 'ENOENT' ? 'The copy on this computer is missing.' : (error as Error)?.message ?? 'could not be deleted';

          kept.push({ mediaId: file.mediaId, path: file.path, reason });
        }
      }

      this.emit('progress', { card, done: deleted.length + kept.filter((entry) => entry.mediaId !== null).length, total: check.files.length, path: file.path, deleted: gone, kept: !gone });
    }

    const byId = new Set(deleted.map((file) => file.mediaId));
    const report: Report = {
      endpoint: `/agent/cards/${card.id}/cleared`,
      payload: {
        deleted: check.files.filter((file) => byId.has(file.mediaId)).map((file) => ({ media_id: file.mediaId, path: file.path, size: file.size, mtime: file.mtime })),
        kept: kept.map(({ mediaId, path, reason }) => ({ media_id: mediaId, path, reason: reason.slice(0, 500) })),
      },
    };

    await this.deps.registry.markCleared([...byId], new Date(this.now()).toISOString());
    await this.deps.reports.add(report);

    const result: ClearResult = { ok: true, card, deleted, kept, saidToServer: !this.deps.reports.has((waiting) => waiting.endpoint === report.endpoint) };

    this.deps.log?.('card.cleared', { cardId: card.id, deleted: deleted.length, kept: kept.length, saidToServer: result.saidToServer });
    this.emit('cleared', result);

    return result;
  }

  /** The server's list against what this computer holds and what is on the card right now. */
  private async filesOf(drive: Drive, answer: ReleaseAnswer): Promise<{ ready: ClearFile[]; blocked: Blocked[] }> {
    const stat = this.deps.stat ?? ((at: string) => fs.stat(at));
    const ready: ClearFile[] = [];
    const blocked: Blocked[] = [];

    for (const file of answer.files ?? []) {
      const clip = this.deps.registry.get(file.media_id);
      const held = clip && !clip.clearedFromCardAtIso ? await stat(clip.localPath).catch(() => null) : null;
      const why = !clip || clip.clearedFromCardAtIso ? 'not_on_this_computer'
        : clip.volumeId !== drive.id || clip.size !== file.size ? 'not_this_volume'
          : held?.size !== file.size ? 'copy_missing'
            : null;

      if (why) {
        blocked.push({ media_id: file.media_id, path: file.path, reason: why });

        continue;
      }

      ready.push({ mediaId: file.media_id, path: file.path, size: file.size, mtime: file.mtime ?? clip!.mtime, sidecars: clip!.sidecars.map((sidecar) => sidecar.path), clip: clip! });
    }

    return { ready, blocked };
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
