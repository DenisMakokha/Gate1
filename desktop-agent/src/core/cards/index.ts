// Cards on this computer: a volume that is a camera's arrives, the server is asked which card
// it is, and the window is told (docs/upgrade/04-editor-agent.md, section 4). What is copied
// from a card, and when it may be cleared, is the ingest of sections 5 and 6.
import { EventEmitter } from 'events';
import { readdir } from 'fs/promises';
import { isExternal, type Drive, type DriveWatcher } from '../drives';
import { ROOT_FOLDER } from '../backup/server';
import { describeDrive, isCameraCard } from './identity';
import { nameCard, quarantineCard, relinkCard, sayCustody, seeCard, type Answer, type Card, type CardsApi, type CustodyType, type Seen, type Sighting } from './registry';

/** What the root of a volume holds; throws when it cannot be read */
export type ReadFolders = (mountPoint: string) => Promise<string[]>;

export const readFolders: ReadFolders = (mountPoint) => readdir(mountPoint);

/** A card as this computer has it now */
export type Present = { drive: Drive; sighting: Sighting; card: Card | null; answer: Seen };

export type CardsDeps = {
  api: CardsApi;
  /** Whether a drive is one registered for backup: such a drive is never a card */
  isBackupDrive?: (drive: Drive) => boolean;
  readFolders?: ReadFolders;
  /** Whether a clip lies anywhere on a volume; the default walks it (identity.ts) */
  holdsClips?: (mountPoint: string) => Promise<boolean>;
  onError?: (error: unknown) => void;
};

export class Cards extends EventEmitter {
  private present = new Map<string, Present>();
  /** The external volumes in this computer that are not cards, as far as it can tell: told of when they leave */
  private unrecognised = new Map<string, Drive>();

  constructor(private readonly deps: CardsDeps) {
    super();
  }

  /** Listens to what is plugged in */
  attach(watcher: DriveWatcher) {
    watcher.on('added', (drive: Drive) => { void this.arrived(drive); });
    watcher.on('removed', (drive: Drive) => { void this.left(drive); });
  }

  /**
   * A volume has come: a camera's card is asked about and told of; another that can leave the
   * computer is told of as that (`unrecognised`), and the rest is left alone. A person can ask
   * about any volume (`asked`), which is the "Copy anyway" of 04 section 4.
   */
  async arrived(drive: Drive, { asked = false }: { asked?: boolean } = {}): Promise<Present | null> {
    if (this.deps.isBackupDrive?.(drive)) return null;

    let folders: string[];

    try {
      folders = await (this.deps.readFolders ?? readFolders)(drive.mountPoint);
    } catch (error) {
      // It is mounted and cannot be read: said if the server knows it, and nothing more
      const sighting = describeDrive(drive);
      const answer = await seeCard(this.deps.api, sighting);

      if (answer.status === 'known') {
        const symptoms = (error as Error)?.message ?? 'The card could not be read.';
        const kept = await quarantineCard(this.deps.api, answer.card.id, { symptoms, error_code: (error as { code?: string })?.code, mount: drive.mountPoint });

        this.emit('unreadable', { drive, sighting, card: answer.card, said: kept.ok });
      }

      return null;
    }

    // Gate 1's own folder at the root: a backup disk, whatever else is on it
    if (!asked && folders.includes(ROOT_FOLDER)) return null;

    // A card is known by a camera's folders at its root or by the clips on it; a disk that is neither is
    // said of, so that the person is not left with silence (until 31 December 2026 it was dropped here
    // without a word, and the venue's cards, which no folder name of a camera marks, never showed at all)
    if (!asked && !(await isCameraCard(drive, folders, this.deps.holdsClips))) {
      if (isExternal(drive)) {
        this.unrecognised.set(drive.mountPoint, drive);
        this.emit('unrecognised', { drive, folders });
      }

      return null;
    }

    this.unrecognised.delete(drive.mountPoint);

    const sighting = describeDrive(drive);
    const answer = await seeCard(this.deps.api, sighting);
    const here: Present = { drive, sighting, card: answer.status === 'known' ? answer.card : null, answer };

    this.present.set(drive.mountPoint, here);
    this.emit('seen', here);

    return here;
  }

  /** A volume has gone: said of the card if the server knows it; a disk that was not a card is told of too */
  async left(drive: Drive): Promise<Present | null> {
    const notCard = this.unrecognised.get(drive.mountPoint);

    if (notCard) {
      this.unrecognised.delete(drive.mountPoint);
      this.emit('unrecognised-gone', { drive: notCard });
    }

    const here = this.present.get(drive.mountPoint);

    if (!here) return null;

    this.present.delete(drive.mountPoint);
    this.emit('gone', here);

    if (here.card) {
      const said = await sayCustody(this.deps.api, here.card.id, 'removed', { mount: here.sighting.mount });

      if (!said) this.emit('unsaid', { card: here.card, type: 'removed' as CustodyType });
    }

    return here;
  }

  /** The person named a card: from now on the server knows it */
  async name(mountPoint: string, label: string, cameraNumber?: number | null): Promise<Answer> {
    const here = this.present.get(mountPoint);

    if (!here) return { ok: false, reason: 'refused', message: 'That card is not in this computer.' };

    const answer = await nameCard(this.deps.api, { label, cameraNumber, sighting: here.sighting });

    if (answer.ok) {
      here.card = answer.card;
      here.answer = { status: 'known', card: answer.card, open_session: null };
      this.emit('named', here);
    }

    return answer;
  }

  /** The person confirmed a label belongs to the volume it is on now */
  async relink(mountPoint: string): Promise<Answer> {
    const here = this.present.get(mountPoint);

    if (!here || here.answer.status !== 'relink_suggested') return { ok: false, reason: 'refused', message: 'That card was not asked about.' };

    const answer = await relinkCard(this.deps.api, here.answer.candidate.id, here.sighting);

    if (answer.ok) {
      here.card = answer.card;
      here.answer = { status: 'known', card: answer.card, open_session: null };
      this.emit('relinked', here);
    }

    return answer;
  }

  /** Says of a card that it is gone for good, when the person says so */
  async lost(mountPoint: string, note?: string): Promise<boolean> {
    const here = this.present.get(mountPoint);

    if (!here?.card) return false;

    return sayCustody(this.deps.api, here.card.id, 'lost', { note });
  }

  /** Asks again about a card the person asked about */
  ask(drive: Drive): Promise<Present | null> {
    return this.arrived(drive, { asked: true });
  }

  /**
   * The card was cleared here (ingest/clear.ts) and the server was told: what this computer says
   * of it follows. A card with a file still on it stays ready to be cleared.
   */
  cleared(cardId: number, kept: number): Present | null {
    const here = this.all().find((present) => present.card?.id === cardId);

    if (!here?.card) return null;

    here.card = { ...here.card, card_status: kept > 0 ? 'clear_ready' : 'cleared' };

    if (here.answer.status === 'known') here.answer = { ...here.answer, card: here.card };

    this.emit('seen', here);

    return here;
  }

  at(mountPoint: string): Present | undefined {
    return this.present.get(mountPoint);
  }

  /** The cards in this computer now */
  all(): Present[] {
    return [...this.present.values()];
  }
}

export { CAMERA_FOLDERS, LOOK_AT_MOST, describeDrive, holdsClips, isCameraCard, looksLikeCameraCard } from './identity';
export { nameCard, quarantineCard, refusalOf, relinkCard, sayCustody, seeCard } from './registry';
export type { Answer, Card, CardsApi, CustodyType, OpenSession, Quarantined, Seen, Sighting } from './registry';
