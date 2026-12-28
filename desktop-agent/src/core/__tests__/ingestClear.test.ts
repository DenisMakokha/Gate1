import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Drive } from '../drives';
import { Clearing, ClipRegistry, ReportLine, type ClearFile, type ReleaseAnswer } from '../ingest';

let root = '';
let card = '';
let work = '';
let data = '';

const at = (...parts: string[]) => join(...parts);
const list = async (folder: string): Promise<string[]> => (await fs.readdir(folder)).sort();
const written = async (path: string, content: Buffer | string) => {
  await fs.mkdir(join(path, '..'), { recursive: true });
  await fs.writeFile(path, content);
};
const refused = (status: number, error: string) => Object.assign(new Error('refused'), { response: { status, data: { error } } });
const down = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

const sd014: Drive = {
  id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: '', fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000,
  removable: true, bus: 'sd', device: null, serial: null,
};
const known = { id: 31, label: 'SD-014' };
const A = 'DCIM/100MEDIA/A.MP4';
const A_JPG = 'DCIM/100MEDIA/A.JPG';
const B = 'DCIM/100MEDIA/B.MOV';
const B_THM = 'DCIM/100MEDIA/B.THM';
const sizeOf = { [A]: 1000, [A_JPG]: 10, [B]: 2000, [B_THM]: 5 };

type Server = {
  answer: Partial<ReleaseAnswer>;
  refuse?: Error;
  offline: boolean;
  enabled: boolean;
  calls: number;
  reports: Array<{ endpoint: string; payload: Record<string, unknown> }>;
  /** The volume the registry says the copies came from */
  heldFrom?: string;
};

async function cardOnDisk(): Promise<Record<string, number>> {
  await written(at(card, ...A.split('/')), Buffer.alloc(1000, 1));
  await written(at(card, ...A_JPG.split('/')), Buffer.alloc(10, 2));
  await written(at(card, ...B.split('/')), Buffer.alloc(2000, 3));
  await written(at(card, ...B_THM.split('/')), Buffer.alloc(5, 4));
  await written(at(card, 'notes.txt'), 'not a clip');
  await fs.mkdir(at(card, 'PRIVATE', 'M4ROOT'), { recursive: true });

  const times: Record<string, number> = {};

  for (const path of [A, A_JPG, B, B_THM]) {
    const local = at(work, '2027-01-NAIROBI', 'SD-014', ...path.split('/'));
    const stat = await fs.stat(at(card, ...path.split('/')));

    times[path] = Math.floor(stat.mtimeMs / 1000);
    await written(local, Buffer.alloc(sizeOf[path], 9));
  }

  return times;
}

function server(times: Record<string, number>, overrides: Partial<Server> = {}): Server {
  return {
    answer: {
      all_clear: true,
      card: { id: 31, card_status: 'clear_ready', volume_id: sd014.id },
      eligible: ['MED-A', 'MED-B'],
      blocked: [],
      files: [A, B].map((path) => ({ media_id: `MED-${path.slice(-5, -4)}`, path, size: sizeOf[path], mtime: times[path], local_path: at(work, ...path.split('/')), sha256: 'abc' })),
    },
    offline: false,
    enabled: true,
    calls: 0,
    reports: [],
    ...overrides,
  };
}

async function plugged(state: Server, extra: Partial<ConstructorParameters<typeof Clearing>[0]> = {}) {
  await fs.mkdir(data, { recursive: true });
  const registry = new ClipRegistry(at(data, 'clips.json'));

  await registry.load();
  const times = state.answer.files?.[0]?.mtime ?? 0;
  const local = (path: string) => at(work, '2027-01-NAIROBI', 'SD-014', ...path.split('/')).replace(/\\/g, '/');

  for (const [path, mtime] of [[A, state.answer.files?.[0]?.mtime ?? times], [B, state.answer.files?.[1]?.mtime ?? times]] as const) {
    const sidecar = path === A ? A_JPG : B_THM;

    if (state.answer.eligible?.includes(`MED-${path.slice(-5, -4)}`) ?? true) {
      await registry.put({
        mediaId: `MED-${path.slice(-5, -4)}`, cardId: 31, cardLabel: 'SD-014', volumeId: state.heldFrom ?? sd014.id, eventCode: '2027-01-NAIROBI',
        path, name: path.slice(path.lastIndexOf('/') + 1), size: sizeOf[path], mtime, localPath: local(path), sha256: 'abc',
        sidecars: [{ path: sidecar, localPath: local(sidecar) }], copiedAtIso: '2026-12-27T10:00:00.000Z',
      });
    }
  }

  const line = new ReportLine({
    file: at(data, 'ingest-reports.json'),
    send: async (report) => {
      if (state.offline) throw down();
      state.reports.push({ endpoint: report.endpoint, payload: report.payload });

      return { card: { id: 31 } };
    },
  });

  const clearing = new Clearing({
    clearEnabled: () => state.enabled,
    api: { releaseCheck: async () => { state.calls += 1; if (state.refuse) throw state.refuse; return state.answer as ReleaseAnswer; } },
    online: () => !state.offline,
    reports: line,
    registry,
    ...extra,
  });
  const events: Array<[string, any]> = [];

  for (const event of ['progress', 'cleared']) clearing.on(event, (payload) => events.push([event, payload]));

  return { clearing, registry, line, events, named: (name: string) => events.filter(([event]) => event === name).map(([, payload]) => payload) };
}

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'gate1-clear-'));
  card = at(root, 'card');
  work = at(root, 'work');
  data = at(root, 'data');
  sd014.mountPoint = card;
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
});

describe('the clip registry', () => {
  it('keeps what the computer holds, across restarts, and marks what was cleared from its card', async () => {
    await fs.mkdir(data, { recursive: true });
    const registry = new ClipRegistry(at(data, 'clips.json'));

    await registry.load();
    expect(registry.all()).toEqual([]);

    await registry.put({ mediaId: 'MED-A', cardId: 31, cardLabel: 'SD-014', volumeId: sd014.id, eventCode: 'E', path: A, name: 'A.MP4', size: 1, mtime: 1, localPath: '/w/A.MP4', sha256: 'a', sidecars: [], copiedAtIso: 'now' });
    await registry.put({ mediaId: 'MED-B', cardId: 31, cardLabel: 'SD-014', volumeId: sd014.id, eventCode: 'E', path: B, name: 'B.MOV', size: 2, mtime: 2, localPath: '/w/B.MOV', sha256: 'b', sidecars: [], copiedAtIso: 'now' });
    // Said again: the same clip, not two
    await registry.put({ mediaId: 'MED-A', cardId: 31, cardLabel: 'SD-014', volumeId: sd014.id, eventCode: 'E', path: A, name: 'A.MP4', size: 1, mtime: 1, localPath: '/w/A.MP4', sha256: 'a2', sidecars: [{ path: A_JPG, localPath: '/w/A.JPG' }], copiedAtIso: 'later' });
    await registry.markCleared(['MED-A'], 'then');

    expect(registry.get('MED-A')).toMatchObject({ sha256: 'a2', sidecars: [{ path: A_JPG, localPath: '/w/A.JPG' }], clearedFromCardAtIso: 'then' });
    expect(registry.get('MED-B')?.clearedFromCardAtIso).toBeUndefined();

    const later = new ClipRegistry(at(data, 'clips.json'));

    await later.load();
    expect(later.all().map((clip) => [clip.mediaId, clip.sha256, clip.clearedFromCardAtIso ?? null])).toEqual([['MED-A', 'a2', 'then'], ['MED-B', 'b', null]]);
  });

  it('starts empty when its file cannot be read', async () => {
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(at(data, 'clips.json'), '{not json');
    const registry = new ClipRegistry(at(data, 'clips.json'));

    await registry.load();
    expect(registry.all()).toEqual([]);
  });
});

describe('asking whether a card may be cleared here', () => {
  it('says which files, with the sidecars that go with them, when the server and this computer agree', async () => {
    const times = await cardOnDisk();
    const { clearing } = await plugged(server(times));
    const check = await clearing.check(sd014, known);

    expect(check.ok).toBe(true);
    expect((check as { files: ClearFile[] }).files.map((file) => [file.mediaId, file.path, file.sidecars])).toEqual([['MED-A', A, [A_JPG]], ['MED-B', B, [B_THM]]]);
  });

  it('refuses, with what a person can do, when the switch is off, the server is gone, a copy is under way, or the server did not say all clear', async () => {
    const times = await cardOnDisk();

    expect(await (await plugged(server(times, { enabled: false }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'switched-off' });
    expect(await (await plugged(server(times, { offline: true }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(await (await plugged(server(times, { refuse: refused(409, 'session_open') }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'session-open' });
    expect(await (await plugged(server(times, { refuse: refused(403, 'clearing_disabled') }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'switched-off', message: 'Clearing cards is switched off. An administrator can switch it on.' });
    expect(await (await plugged(server(times, { refuse: refused(404, 'card_not_found') }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'unknown-card' });

    const notReady = await plugged(server(times, { answer: { all_clear: false, blocked: [{ media_id: 'MED-B', path: B, reason: 'copy_failed' }] } }));
    const answer = await notReady.clearing.check(sd014, known);

    expect(answer).toMatchObject({ ok: false, reason: 'not-ready', blocked: [{ media_id: 'MED-B', reason: 'copy_failed' }] });
    expect((answer as { message: string }).message).not.toEqual('');

    expect(await (await plugged(server(times, { answer: { all_clear: false, reason: 'nothing_to_clear', blocked: [] } }))).clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'nothing-to-clear' });
  });

  it('does not trust the server alone: a clip this computer does not hold, or holds at another size, or of another volume, is not cleared', async () => {
    const times = await cardOnDisk();

    // The registry knows only A
    const notHeld = await plugged(server(times, { answer: { ...server(times).answer, eligible: ['MED-A'] } }));
    const answer = await notHeld.clearing.check(sd014, known);

    expect(answer).toMatchObject({ ok: false, reason: 'not-held', blocked: [{ media_id: 'MED-B', path: B, reason: 'not_on_this_computer' }] });

    // The copy of B here is not the size it was verified at
    const half = await plugged(server(times));
    await fs.truncate(at(work, '2027-01-NAIROBI', 'SD-014', ...B.split('/')), 10);
    expect(await half.clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'not-held', blocked: [{ media_id: 'MED-B', reason: 'copy_missing' }] });

    // The card in the computer is another volume than the one these clips came from
    const other = await plugged(server(times, { answer: { ...server(times).answer, card: { id: 31, card_status: 'clear_ready', volume_id: 'OTHER:1' } } }));
    expect(await other.clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'other-volume', blocked: expect.arrayContaining([expect.objectContaining({ reason: 'other_volume' })]) });

    // Or the registry copied from another volume than the one in the computer
    const elsewhere = await plugged(server(times, { heldFrom: 'OLD:1' }));
    expect(await elsewhere.clearing.check(sd014, known)).toMatchObject({ ok: false, reason: 'not-held', blocked: [{ media_id: 'MED-A', reason: 'not_this_volume' }, { media_id: 'MED-B', reason: 'not_this_volume' }] });
  });
});

describe('clearing a card', () => {
  it('deletes the clips and the sidecars it copied, file by file, and nothing else; then says exactly what went', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing, registry, named } = await plugged(state);

    const result = await clearing.clear(sd014, known);

    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ card: known, deleted: [{ mediaId: 'MED-A', path: A, sidecars: [A_JPG] }, { mediaId: 'MED-B', path: B, sidecars: [B_THM] }], kept: [], saidToServer: true });

    // The card keeps what was never copied (notes) and every folder, empty or not
    expect(await fs.readdir(card)).toEqual(['DCIM', 'PRIVATE', 'notes.txt']);
    expect(await list(at(card, 'DCIM'))).toEqual(['100MEDIA']);
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual([]);

    // The server is asked before anything is deleted, and told exactly what went
    expect(state.calls).toBe(1);
    expect(state.reports).toEqual([{ endpoint: '/agent/cards/31/cleared', payload: { deleted: [{ media_id: 'MED-A', path: A, size: 1000, mtime: times[A] }, { media_id: 'MED-B', path: B, size: 2000, mtime: times[B] }], kept: [] } }]);

    // What the computer holds stays held; it is only no longer on the card
    expect(await list(at(work, '2027-01-NAIROBI', 'SD-014', 'DCIM', '100MEDIA'))).toEqual(['A.JPG', 'A.MP4', 'B.MOV', 'B.THM']);
    expect(registry.all().map((clip) => clip.clearedFromCardAtIso !== undefined)).toEqual([true, true]);

    expect(named('progress')).toHaveLength(2);
    expect(named('cleared')[0]).toMatchObject({ deleted: expect.arrayContaining([expect.objectContaining({ mediaId: 'MED-A' })]) });
  });

  it('keeps a file the card no longer has as it was copied, with the reason, and clears the others', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing } = await plugged(state);

    // Shot over on the card since the copy: another time, the same size
    await fs.utimes(at(card, ...B.split('/')), new Date(times[B] * 1000 + 60_000), new Date(times[B] * 1000 + 60_000));

    const result = await clearing.clear(sd014, known);

    expect(result).toMatchObject({ deleted: [{ mediaId: 'MED-A', path: A, sidecars: [A_JPG] }], kept: [{ mediaId: 'MED-B', path: B, reason: 'The file on the card is not the file that was copied.' }] });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['B.MOV', 'B.THM']);
    expect(state.reports[0].payload).toEqual({ deleted: [{ media_id: 'MED-A', path: A, size: 1000, mtime: times[A] }], kept: [{ media_id: 'MED-B', path: B, reason: 'The file on the card is not the file that was copied.' }] });
  });

  it('deletes nothing when a copy is missing here: every clip must be held before any goes', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing } = await plugged(state);

    await fs.rm(at(work, '2027-01-NAIROBI', 'SD-014', ...B.split('/')));

    expect(await clearing.clear(sd014, known)).toMatchObject({ ok: false, reason: 'not-held', blocked: [{ media_id: 'MED-B', path: B, reason: 'copy_missing' }] });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['A.JPG', 'A.MP4', 'B.MOV', 'B.THM']);
    expect(state.reports).toEqual([]);
  });

  it('deletes the clip and says a sidecar it cannot delete as kept, with the reason', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing, registry } = await plugged(state, {
      remove: async (path) => {
        if (path.endsWith('A.JPG')) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });

        return fs.unlink(path);
      },
    });

    const result = await clearing.clear(sd014, known);

    expect(result).toMatchObject({
      deleted: [{ mediaId: 'MED-A', path: A, sidecars: [] }, { mediaId: 'MED-B', path: B, sidecars: [B_THM] }],
      kept: [{ mediaId: 'MED-A', path: A_JPG, reason: 'EBUSY: resource busy or locked' }],
    });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['A.JPG']);
    expect(state.reports[0].payload).toEqual({
      deleted: [{ media_id: 'MED-A', path: A, size: 1000, mtime: times[A] }, { media_id: 'MED-B', path: B, size: 2000, mtime: times[B] }],
      kept: [{ media_id: 'MED-A', path: A_JPG, reason: 'EBUSY: resource busy or locked' }],
    });
    expect(registry.all().map((clip) => clip.clearedFromCardAtIso !== undefined)).toEqual([true, true]);
  });

  it('says a file already gone from the card as gone, not kept', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing } = await plugged(state);

    await fs.rm(at(card, ...A.split('/')));
    const result = await clearing.clear(sd014, known);

    expect(result).toMatchObject({ deleted: [{ mediaId: 'MED-A', path: A, sidecars: [] }, { mediaId: 'MED-B', path: B, sidecars: [B_THM] }], kept: [] });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['A.JPG']);
  });

  it('asks everything again just before deleting, and deletes nothing when the answer changed', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing } = await plugged(state);

    expect((await clearing.check(sd014, known)).ok).toBe(true);

    // Between the question and the deed the server found a clip not copied
    state.answer = { ...state.answer, all_clear: false, blocked: [{ media_id: 'MED-B', path: B, reason: 'copy_failed' }] };

    expect(await clearing.clear(sd014, known)).toMatchObject({ ok: false, reason: 'not-ready' });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['A.JPG', 'A.MP4', 'B.MOV', 'B.THM']);
    expect(state.reports).toEqual([]);
  });

  it('refuses while the server is gone; and keeps the report for it when it goes after the word was given', async () => {
    const times = await cardOnDisk();
    const state = server(times);
    const { clearing, line } = await plugged(state);

    state.offline = true;
    expect(await clearing.clear(sd014, known)).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual(['A.JPG', 'A.MP4', 'B.MOV', 'B.THM']);
    expect(state.reports).toEqual([]);

    // The word was given, and the server went before the report: the files are gone, the report waits
    const given = await plugged(state, { online: () => true });
    const result = await given.clearing.clear(sd014, known);

    expect(result).toMatchObject({ ok: true, saidToServer: false });
    expect(await list(at(card, 'DCIM', '100MEDIA'))).toEqual([]);
    expect(given.line.size()).toBe(1);
    expect(JSON.parse(await fs.readFile(at(data, 'ingest-reports.json'), 'utf8'))).toHaveLength(1);

    state.offline = false;
    await given.line.flush();

    expect(state.reports.map((report) => report.endpoint)).toEqual(['/agent/cards/31/cleared']);
    expect(given.line.size()).toBe(0);
    void line;
  });
});
