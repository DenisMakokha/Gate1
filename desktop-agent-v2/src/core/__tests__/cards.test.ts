import { EventEmitter } from 'events';
import { describe, expect, it, vi } from 'vitest';
import type { Drive } from '../drives';
import { DriveWatcher } from '../drives';
import { Cards, describeDrive, looksLikeCameraCard, nameCard, quarantineCard, readFolders, refusalOf, relinkCard, sayCustody, seeCard, type Card, type CardsApi, type Sighting } from '../cards';

const sd014: Drive = {
  id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: 'E:\\', fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000,
  removable: true, bus: 'sd', device: 'E:', serial: null,
};
const usbDisk: Drive = { ...sd014, id: '9Z8Y:500107862016', label: 'BACKUP-A', mountPoint: 'F:\\', fileSystem: 'exfat', removable: false, bus: 'usb', device: 'F:' };
const systemDisk: Drive = { ...sd014, id: 'C:1', label: 'Windows', mountPoint: 'C:\\', fileSystem: 'ntfs', removable: false, bus: 'internal', device: 'C:' };

const known: Card = { id: 31, label: 'SD-014', card_status: 'cleared', camera_number: 14, volume_id: sd014.id, capacity_bytes: 63986471936, last_seen_at: null, last_editor: null, current_event_id: null };

/** The server as a computer talks to it about cards, remembering what it was asked */
function fakeServer(answers: { seen?: unknown; register?: unknown; relink?: unknown; failCustody?: boolean } = {}) {
  const calls = { seen: [] as Sighting[], registered: [] as Array<Record<string, unknown>>, relinked: [] as Array<[number, Record<string, unknown>]>, custody: [] as Array<[number, Record<string, unknown>]>, quarantined: [] as Array<[number, Record<string, unknown>]> };
  const refuse = (status: number, error: string) => { throw Object.assign(new Error('refused'), { response: { status, data: { error, message: `${error}.` } } }); };

  const api: CardsApi = {
    async cardSeen(sighting) {
      calls.seen.push(sighting);
      return answers.seen ?? { status: 'unknown', card: null, relink_candidate: null, open_session: null };
    },
    async cardRegister(payload) {
      calls.registered.push(payload);
      if (answers.register === 'label_taken') refuse(409, 'label_taken');
      return { card: { ...known, id: 44, label: String(payload.label) } };
    },
    async cardRelink(cardId, payload) {
      calls.relinked.push([cardId, payload]);
      if (answers.relink === 'card_in_use') refuse(409, 'card_in_use');
      return { card: { ...known, volume_id: String(payload.volume_id) }, changed: true };
    },
    async cardCustody(cardId, payload) {
      calls.custody.push([cardId, payload]);
      if (answers.failCustody) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      return { card: known };
    },
    async cardQuarantine(cardId, payload) {
      calls.quarantined.push([cardId, payload]);
      return { card: { ...known, card_status: 'quarantined' } };
    },
  };

  return { api, calls };
}

/** What a computer sees when a volume comes or goes */
function plugged(overrides: Partial<CardsDepsLike> = {}) {
  const { api, calls } = fakeServer(overrides.server);
  const watcher = new DriveWatcher({ list: async () => [] });
  const cards = new Cards({ api, readFolders: overrides.readFolders ?? (async () => ['DCIM', 'PRIVATE']), isBackupDrive: overrides.isBackupDrive });
  const events: Array<[string, unknown]> = [];

  for (const event of ['seen', 'gone', 'named', 'relinked', 'unreadable', 'unsaid']) cards.on(event, (payload: unknown) => events.push([event, payload]));
  cards.attach(watcher);

  return { cards, calls, watcher, events, come: (drive: Drive) => watcher.emit('added', drive), go: (drive: Drive) => watcher.emit('removed', drive) };
}

type CardsDepsLike = { server?: Parameters<typeof fakeServer>[0]; readFolders?: (mountPoint: string) => Promise<string[]>; isBackupDrive?: (drive: Drive) => boolean };

const settled = async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); };

describe('whether a volume is a camera card', () => {
  it('is, when it can leave the computer, is FAT32 or exFAT, and carries a folder a camera makes', () => {
    expect(looksLikeCameraCard(sd014, ['DCIM', 'PRIVATE'])).toBe(true);
    expect(looksLikeCameraCard(usbDisk, ['dcim'])).toBe(true);
    expect(looksLikeCameraCard({ ...sd014, mountPoint: '/Volumes/SD-014', fileSystem: 'exfat' }, ['AVCHD', 'MPROOT'])).toBe(true);
  });

  it('is not, when it is inside the computer, another file system, or has no folder a camera makes', () => {
    expect(looksLikeCameraCard(systemDisk, ['DCIM'])).toBe(false);
    expect(looksLikeCameraCard({ ...usbDisk, fileSystem: 'ntfs' }, ['DCIM'])).toBe(false);
    expect(looksLikeCameraCard({ ...usbDisk, fileSystem: 'apfs' }, ['DCIM'])).toBe(false);
    expect(looksLikeCameraCard(usbDisk, ['Backups', 'Photos'])).toBe(false);
  });

  it('is said to the server as what it is, not where it is', () => {
    expect(describeDrive(sd014)).toEqual({ volume_id: '4E3A-1B2C:63986471936', label: 'SD-014', capacity_bytes: 63986471936, free_bytes: 12000000000, mount: 'E:\\', filesystem: 'fat32' });
  });
});

describe('asking the server about a card', () => {
  it('brings back a card it knows, a label it knows on another volume, or nothing', async () => {
    expect(await seeCard(fakeServer({ seen: { status: 'known', card: known, open_session: null } }).api, describeDrive(sd014))).toEqual({ status: 'known', card: known, open_session: null });
    expect(await seeCard(fakeServer({ seen: { status: 'relink_suggested', card: null, relink_candidate: { ...known, volume_id: 'OLD:1' } } }).api, describeDrive(sd014))).toEqual({ status: 'relink_suggested', candidate: { ...known, volume_id: 'OLD:1' } });
    expect(await seeCard(fakeServer().api, describeDrive(sd014))).toEqual({ status: 'unknown' });
  });

  it('says the server did not answer, rather than that the card is unknown', async () => {
    const api: CardsApi = { ...fakeServer().api, cardSeen: async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); } };

    expect(await seeCard(api, describeDrive(sd014))).toEqual({ status: 'unanswered', message: 'connect ECONNREFUSED' });
  });

  it('reads the server\'s refusals as what a computer can do about them', () => {
    const said = (status: number, error: string) => ({ response: { status, data: { error } } });

    expect(refusalOf(said(409, 'label_taken')).reason).toBe('label-taken');
    expect(refusalOf(said(409, 'volume_taken')).reason).toBe('volume-taken');
    expect(refusalOf(said(409, 'card_in_use')).reason).toBe('card-in-use');
    expect(refusalOf(said(422, 'volume_required')).reason).toBe('refused');
    expect(refusalOf(new Error('down')).reason).toBe('unreachable');
  });

  it('names a card with what it is, and says when the name is taken', async () => {
    const { api, calls } = fakeServer();

    expect((await nameCard(api, { label: 'SD-014', cameraNumber: 14, sighting: describeDrive(sd014) })).ok).toBe(true);
    expect(calls.registered).toEqual([{ label: 'SD-014', camera_number: 14, volume_id: sd014.id, capacity_bytes: 63986471936 }]);

    const taken = await nameCard(fakeServer({ register: 'label_taken' }).api, { label: 'SD-014', sighting: describeDrive(sd014) });

    expect(taken).toMatchObject({ ok: false, reason: 'label-taken' });
  });

  it('joins a label to its new volume unless a copy is under way, and says a move only when it was written down', async () => {
    const { api, calls } = fakeServer();

    expect(await relinkCard(api, 31, describeDrive(sd014))).toMatchObject({ ok: true, changed: true });
    expect(calls.relinked).toEqual([[31, { volume_id: sd014.id, capacity_bytes: 63986471936 }]]);
    expect(await relinkCard(fakeServer({ relink: 'card_in_use' }).api, 31, describeDrive(sd014))).toMatchObject({ ok: false, reason: 'card-in-use' });

    expect(await sayCustody(api, 31, 'removed', { mount: 'E:\\' })).toBe(true);
    expect(calls.custody).toEqual([[31, { type: 'removed', mount: 'E:\\' }]]);
    expect(await sayCustody(fakeServer({ failCustody: true }).api, 31, 'lost')).toBe(false);
  });

  it('keeps a card that cannot be read apart, with what was seen', async () => {
    const { api, calls } = fakeServer();

    expect(await quarantineCard(api, 31, { symptoms: 'EIO on readdir', error_code: 'EIO', mount: 'E:\\' })).toMatchObject({ ok: true });
    expect(calls.quarantined).toEqual([[31, { symptoms: 'EIO on readdir', error_code: 'EIO', mount: 'E:\\' }]]);
  });
});

describe('cards on this computer', () => {
  it('asks about a camera card when it comes, and tells the window what the server said', async () => {
    const { cards, calls, events, come } = plugged({ server: { seen: { status: 'known', card: known, open_session: null } } });

    come(sd014);
    await settled();

    expect(calls.seen).toEqual([describeDrive(sd014)]);
    expect(events).toEqual([['seen', { drive: sd014, sighting: describeDrive(sd014), card: known, answer: { status: 'known', card: known, open_session: null } }]]);
    expect(cards.at('E:\\')?.card).toEqual(known);
  });

  it('leaves alone what is not a camera card, and a drive registered for backup', async () => {
    const { calls, events, come } = plugged({ readFolders: async () => ['DCIM'], isBackupDrive: (drive) => drive.label.startsWith('BACKUP') });

    come(usbDisk);
    come(systemDisk);
    come({ ...sd014, label: 'BACKUP-B', id: 'B:1', mountPoint: 'G:\\', device: 'G:' });
    await settled();

    // The USB disks carry DCIM and would be cards; they are registered for backup
    expect(calls.seen).toEqual([]);
    expect(events).toEqual([]);
  });

  it('asks nothing of a volume with no folder a camera makes, until the person asks', async () => {
    const { cards, calls, events, come } = plugged({ readFolders: async () => ['Backups'] });

    come(sd014);
    await settled();

    expect(calls.seen).toEqual([]);
    expect(events).toEqual([]);

    // "Copy anyway": asked about as it is
    await cards.ask('E:\\', sd014);

    expect(calls.seen).toEqual([describeDrive(sd014)]);
    expect(events).toEqual([['seen', expect.objectContaining({ card: null, answer: { status: 'unknown' } })]]);
  });

  it('says a card was taken out when it goes, and says so again later when that could not be written down', async () => {
    const { cards, calls, events, come, go } = plugged({ server: { seen: { status: 'known', card: known, open_session: null } } });

    come(sd014);
    await settled();
    events.length = 0;
    go(sd014);
    await settled();

    expect(events).toEqual([['gone', expect.objectContaining({ card: known })]]);
    expect(calls.custody).toEqual([[31, { type: 'removed', mount: 'E:\\' }]]);
    expect(cards.all()).toEqual([]);

    const unsaid = plugged({ server: { seen: { status: 'known', card: known }, failCustody: true } });
    unsaid.come(sd014);
    await settled();
    unsaid.events.length = 0;
    unsaid.go(sd014);
    await settled();

    expect(unsaid.events.map(([name]) => name)).toEqual(['gone', 'unsaid']);
    expect(unsaid.events[1]).toEqual(['unsaid', { card: known, type: 'removed' }]);
  });

  it('names a card the person confirmed, and from then on knows it', async () => {
    const { cards, calls, events, come } = plugged();

    come(sd014);
    await settled();
    events.length = 0;

    expect((await cards.name('E:\\', 'SD-014', 14)).ok).toBe(true);

    expect(calls.registered).toEqual([{ label: 'SD-014', camera_number: 14, volume_id: sd014.id, capacity_bytes: 63986471936 }]);
    expect(events).toEqual([['named', expect.objectContaining({ card: expect.objectContaining({ id: 44, label: 'SD-014' }) })]]);
    expect(cards.at('E:\\')?.answer.status).toBe('known');
    expect(await cards.name('Z:\\', 'SD-099')).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('joins a label to its new volume only when the server suggested it, and only with the person\'s word', async () => {
    const { cards, calls, events, come } = plugged({ server: { seen: { status: 'relink_suggested', relink_candidate: { ...known, volume_id: 'OLD:1' } } } });

    come(sd014);
    await settled();
    events.length = 0;

    expect(cards.at('E:\\')?.card).toBeNull();
    expect((await cards.relink('E:\\')).ok).toBe(true);
    expect(calls.relinked).toEqual([[31, { volume_id: sd014.id, capacity_bytes: 63986471936 }]]);
    expect(events.map(([name]) => name)).toEqual(['relinked']);
    expect(cards.at('E:\\')?.card).toMatchObject({ volume_id: sd014.id });

    // Asked about nothing: refused without troubling the server
    calls.relinked.length = 0;
    expect(await cards.relink('E:\\')).toMatchObject({ ok: false, reason: 'refused' });
    expect(calls.relinked).toEqual([]);
  });

  it('keeps apart a card that is mounted and cannot be read, when the server knows it', async () => {
    const { cards, calls, events, come } = plugged({
      server: { seen: { status: 'known', card: known, open_session: null } },
      readFolders: async () => { throw Object.assign(new Error('EIO: i/o error, readdir'), { code: 'EIO' }); },
    });

    come(sd014);
    await settled();

    expect(calls.quarantined).toEqual([[31, { symptoms: 'EIO: i/o error, readdir', error_code: 'EIO', mount: 'E:\\' }]]);
    expect(events).toEqual([['unreadable', expect.objectContaining({ card: known, said: true })]]);
    expect(cards.all()).toEqual([]);
  });

  it('follows the server on a card cleared here, and on one with a file still on it', async () => {
    const { cards, events, come } = plugged({ server: { seen: { status: 'known', card: { ...known, card_status: 'copied' }, open_session: null } } });

    come(sd014);
    await settled();
    events.length = 0;

    expect(cards.cleared(known.id, 0)?.card?.card_status).toBe('cleared');
    expect(events).toEqual([['seen', expect.objectContaining({ card: expect.objectContaining({ card_status: 'cleared' }) })]]);
    expect(cards.cleared(known.id, 1)?.card?.card_status).toBe('clear_ready');
    expect(cards.cleared(99, 0)).toBeNull();
  });

  it('says a card is lost when the person says so', async () => {
    const { cards, calls, come } = plugged({ server: { seen: { status: 'known', card: known, open_session: null } } });

    come(sd014);
    await settled();

    expect(await cards.lost('E:\\', 'Left in camera 4')).toBe(true);
    expect(calls.custody).toEqual([[31, { type: 'lost', note: 'Left in camera 4' }]]);
    expect(await cards.lost('Z:\\')).toBe(false);
  });

  it('reads the root of a volume as it is', async () => {
    expect(Array.isArray(await readFolders(process.cwd()))).toBe(true);
    await expect(readFolders('/no/such/volume/at/all')).rejects.toThrow();
  });
});
