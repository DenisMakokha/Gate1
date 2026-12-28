import { EventEmitter } from 'events';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'crypto';
import type { Drive } from '../../drives';
import { DriveWatcher } from '../../drives';
import { ReportLine } from '../../ingest/reports';
import type { HeldClip } from '../../ingest/registry';
import { Backup, bindDisk, copiesReport, factsOf, readMarker, writeMarker, type BackupApi } from '../index';
import { copyToDisk, type CopyIo } from '../copy';
import type { BackupView, ChecklistCopy, DiskState, PlanClip, PlanErase, Seen } from '../types';

const sha = (content: string) => createHash('sha256').update(content).digest('hex');

/** Four clips' contents, and the hash of each: what the server holds for a clip is the hash of its file */
const TEXT_A = 'a'.repeat(10);
const TEXT_B = 'b'.repeat(10);
const TEXT_C = 'c'.repeat(10);
const TEXT_D = 'hello!';
const A = sha(TEXT_A);
const B = sha(TEXT_B);
const C = sha(TEXT_C);

const archive: Drive = {
  id: 'UUID-ARCHIVE:500107862016', label: 'ARCHIVE-2', mountPoint: path.join(tmpdir(), 'gate1-backup-test', 'disk'), fileSystem: 'exfat', sizeBytes: 500107862016, freeBytes: 300e9,
  removable: true, bus: 'usb', device: 'disk4s1', serial: null,
};

const folders: string[] = [];

async function aFolder(): Promise<string> {
  const folder = await fs.mkdtemp(path.join(tmpdir(), 'gate1-backup-'));
  folders.push(folder);
  return folder;
}

async function aFile(folder: string, name: string, content: string): Promise<string> {
  const file = path.join(folder, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

// ---------------------------------------------------------------- the copy

function fakeIo(overrides: Partial<CopyIo> = {}) {
  const calls = { brought: [] as Array<[string, string]>, removed: [] as string[], written: new Map<string, string>() };
  const io: CopyIo = {
    bring: async (source, target) => {
      calls.brought.push([source, target]);
      const content = calls.written.get(source) ?? (await fs.readFile(source, 'utf8'));
      calls.written.set(target, content);
      return { ok: true, sha256: sha(content), sizeBytes: content.length };
    },
    hash: async (target) => ({ ok: true, sha256: sha(calls.written.get(target) ?? ''), sizeBytes: (calls.written.get(target) ?? '').length }),
    exists: async (target) => calls.written.has(target),
    remove: async (target) => { calls.removed.push(target); calls.written.delete(target); },
    room: async () => 1e12,
    ...overrides,
  };

  return { io, calls };
}

describe('one file onto a backup disk', () => {
  const job = { source: '/work/NAME_C0001.mp4', target: '/disk/Gate 1/NAIROBI-2027/Jane/NAME_C0001.mp4', expected: A, bytes: 10 };

  it('is copied, and counts when it hashes as the server holds the clip', async () => {
    const { io, calls } = fakeIo();
    calls.written.set(job.source, TEXT_A);

    const outcome = await copyToDisk(io, '/disk', job);

    expect(outcome).toEqual({ ok: true, sha256: A, bytes: 10, already: false });
    expect(calls.brought).toEqual([[job.source, job.target]]);
    expect(calls.removed).toEqual([]);
  });

  it('already on the disk and right is not written again', async () => {
    const { io, calls } = fakeIo();
    calls.written.set(job.target, TEXT_A);

    const outcome = await copyToDisk(io, '/disk', job);

    expect(outcome).toEqual({ ok: true, sha256: A, bytes: 10, already: true });
    expect(calls.brought).toEqual([]);
  });

  it('already on the disk but wrong is taken off and made again', async () => {
    const { io, calls } = fakeIo();
    calls.written.set(job.target, TEXT_B);
    calls.written.set(job.source, TEXT_A);

    const outcome = await copyToDisk(io, '/disk', job);

    expect(outcome.ok).toBe(true);
    expect(calls.removed).toEqual([job.target]);
  });

  it('that hashes otherwise is taken off and made once more; still otherwise, it is not left there and what was written is said', async () => {
    let made = 0;
    const { io, calls } = fakeIo({
      bring: async () => {
        made += 1;
        calls.written.set(job.target, made === 1 ? TEXT_C : TEXT_D);
        return { ok: true, sha256: sha(made === 1 ? TEXT_C : TEXT_D), sizeBytes: 10 };
      },
    });

    const outcome = await copyToDisk(io, '/disk', job);

    expect(outcome).toEqual({ ok: false, reason: 'hash_mismatch', message: expect.any(String), sha256: sha(TEXT_D) });
    expect(made).toBe(2);
    expect(calls.removed).toEqual([job.target, job.target]);
    expect(calls.written.has(job.target)).toBe(false);
  });

  it('is copied as it is when the server has no hash yet, and reported with its own', async () => {
    const { io } = fakeIo();
    io.bring = async () => ({ ok: true, sha256: B, sizeBytes: 10 });

    const outcome = await copyToDisk(io, '/disk', { ...job, expected: null });

    expect(outcome).toEqual({ ok: true, sha256: B, bytes: 10, already: false });
  });

  it('is not begun without room', async () => {
    const { io, calls } = fakeIo({ room: async () => 1000 });

    const outcome = await copyToDisk(io, '/disk', { ...job, bytes: 5e9 });

    expect(outcome).toMatchObject({ ok: false, reason: 'no-room' });
    expect(calls.brought).toEqual([]);
  });

  it('says the engine failure as it is: nothing read is the source gone, a full disk is full, stopped is stopped', async () => {
    const gone = await copyToDisk(fakeIo({ bring: async () => ({ ok: false, reason: 'read-error', message: 'ENOENT' }) }).io, '/disk', job);
    const full = await copyToDisk(fakeIo({ room: async () => null, bring: async () => ({ ok: false, reason: 'no-room', message: 'ENOSPC' }) }).io, '/disk', job);
    const stopped = await copyToDisk(fakeIo({ bring: async () => ({ ok: false, reason: 'aborted', message: 'Stopped' }) }).io, '/disk', job);
    const unwritable = await copyToDisk(fakeIo({ bring: async () => ({ ok: false, reason: 'write-error', message: 'EIO' }) }).io, '/disk', job);

    expect([gone, full, stopped, unwritable]).toMatchObject([{ ok: false, reason: 'source_gone' }, { ok: false, reason: 'no-room' }, { ok: false, reason: 'aborted' }, { ok: false, reason: 'write-error' }]);
  });
});

// ---------------------------------------------------------------- the server's word

describe('what the computer says of a disk, and the marker', () => {
  it('the facts are the volume id and its key, with the room and the file system', () => {
    expect(factsOf(archive)).toEqual({ hardware_id: 'UUID-ARCHIVE:500107862016', fs_uuid: 'UUID-ARCHIVE', label: 'ARCHIVE-2', capacity_bytes: 500107862016, free_bytes: 300e9, filesystem: 'exfat' });
  });

  it('a marker is written whole under Gate 1/disk.json and read back; none, or one without a token, is nothing', async () => {
    const disk = await aFolder();

    expect(await readMarker(disk)).toBeNull();

    await writeMarker(disk, { gate1: 1, token: 'tok-1', label: 'ARCHIVE-2' });

    expect(await readMarker(disk)).toEqual({ gate1: 1, token: 'tok-1', label: 'ARCHIVE-2' });
    expect((await fs.readdir(path.join(disk, 'Gate 1'))).sort()).toEqual(['disk.json']);
  });

  it('a code the server does not know, or for a disk that is marked, comes back as a refusal with its word; anything else is thrown as it came', async () => {
    const facts = factsOf(archive);
    const refuse = (status: number, body: Record<string, unknown>) => async () => { throw Object.assign(new Error('refused'), { response: { status, data: body } }); };
    const away = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };

    expect(await bindDisk({ request: refuse(404, { error: 'code_unknown', message: 'No such code.' }) }, ' ab-cd-12 ', facts)).toEqual({ ok: false, error: 'code_unknown', message: 'No such code.' });
    expect(await bindDisk({ request: refuse(409, { error: 'disk_known', message: 'Known.' }) }, 'ABCDEF', facts)).toEqual({ ok: false, error: 'disk_known', message: 'Known.' });
    await expect(bindDisk({ request: away }, 'ABCDEF', facts)).rejects.toThrow('ECONNREFUSED');
    await expect(bindDisk({ request: refuse(500, { error: 'server' }) }, 'ABCDEF', facts)).rejects.toThrow('refused');

    const calls: Array<{ method: string; url: string; data: unknown }> = [];
    const api: BackupApi = { request: async (params) => { calls.push(params); return { ok: true, state: 'in_service' }; } };

    await bindDisk(api, 'ab1234', facts);
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/agent/backup/disk/bind', data: { code: 'AB1234', hardware_id: facts.hardware_id } });
  });

  it('the reports are what the server takes: copies with their hashes, then the end', () => {
    expect(copiesReport(7, 3, [{ media_id: 'MED-1', sha256: A, bytes: 10, path: 'Gate 1/NAIROBI-2027/Jane/NAME.mp4' }])).toEqual({ endpoint: '/agent/backup/replicas', payload: { drive_id: 7, run_id: 3, items: [{ media_id: 'MED-1', sha256: A, bytes: 10, path: 'Gate 1/NAIROBI-2027/Jane/NAME.mp4' }] } });
    expect(copiesReport(7, 3, [{ media_id: 'MED-1', sha256: B, bytes: 0, path: '' }]).endpoint).toBe('/agent/backup/replicas');
  });
});

// ---------------------------------------------------------------- the disk at the desk

type World = {
  /** By marker token */
  disks: Record<string, { id: number; label: string; state: Seen['state']; current_for_me: boolean; has_current: boolean; verify_due?: boolean; copies?: ChecklistCopy[] }>;
  plan: PlanClip[];
  /** Copies on the disk of clips a removal request removed (6.5), to be erased while the disk is at a desk */
  erase?: PlanErase[];
  /** The server cannot be reached from this call on, until `back` */
  away?: boolean;
  /** The copies are not taken while this is set (a network failure) */
  copiesAway?: boolean;
};

const token = 'tok-archive-2';

/** The server as a computer talks to it about a backup disk, remembering what it was asked */
function fakeServer(world: World) {
  const calls = { seen: [] as Array<Record<string, unknown>>, bound: [] as Array<Record<string, unknown>>, runs: [] as Array<Record<string, unknown>>, progress: [] as Array<Record<string, unknown>>, ends: [] as Array<Record<string, unknown>>, copies: [] as Array<{ drive_id: number; run_id: number; items: Array<Record<string, unknown>> }>, checked: [] as Array<{ drive: number; results: Array<Record<string, unknown>> }>, erased: [] as Array<{ items: Array<Record<string, unknown>> }>, checklists: 0, detached: 0 };
  let runId = 0;
  const refuse = (status: number, error: string) => { throw Object.assign(new Error('refused'), { response: { status, data: { error, message: `${error}.` } } }); };
  const away = () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); };

  const api: BackupApi = {
    async request({ method, url, data }) {
      if (world.away) away();

      if (url === '/agent/backup/disk/seen') {
        const body = data as Record<string, unknown>;
        calls.seen.push(body);
        const disk = body.token ? world.disks[String(body.token)] : Object.values(world.disks).find((one) => one.state === 'unmarked');

        if (!disk) return { ok: true, registered: false, marked: false, usable: false, state: 'unknown', message: 'This disk is not registered for backup.' };

        const word = { id: disk.id, label: disk.label, state: disk.state, ...(disk.state === 'unmarked' ? {} : { token: String(body.token ?? token) }) };

        return {
          ok: true, registered: true, marked: disk.state !== 'unmarked', usable: disk.state === 'in_service', state: disk.state, disk: word,
          ...(disk.state === 'in_service' ? { current_for_me: disk.current_for_me, has_current: disk.has_current, verify_due: disk.verify_due ?? false, plan: { root: 'Gate 1', meeting_folder: 'NAIROBI-2027', editor_folder: 'Jane Wanjiru', unnamed_folder: 'Kept without a name', clips: world.plan, to_copy: world.plan.length, bytes: world.plan.reduce((sum, clip) => sum + clip.bytes, 0), erase: world.erase ?? [] } } : { message: `${disk.label} cannot be used.` }),
        };
      }

      if (url === '/agent/backup/disk/bind') {
        const body = data as Record<string, unknown>;
        calls.bound.push(body);
        const disk = Object.values(world.disks).find((one) => one.state === 'unmarked');

        if (!disk || body.code !== 'LEAD-42') refuse(404, 'code_unknown');
        disk!.state = 'in_service';
        disk!.has_current = true;
        disk!.current_for_me = true;

        return { ok: true, registered: true, marked: true, usable: true, state: 'in_service', disk: { id: disk!.id, label: disk!.label, state: 'in_service', token }, current_for_me: true, has_current: true, verify_due: false, plan: { root: 'Gate 1', meeting_folder: 'NAIROBI-2027', editor_folder: 'Jane Wanjiru', unnamed_folder: 'Kept without a name', clips: world.plan, to_copy: world.plan.length, bytes: 0 } };
      }

      const plan = /^\/agent\/backup\/disk\/(\d+)\/plan$/.exec(url);

      if (plan) return { root: 'Gate 1', meeting_folder: 'NAIROBI-2027', editor_folder: 'Jane Wanjiru', unnamed_folder: 'Kept without a name', clips: world.plan, to_copy: world.plan.length, bytes: 0, erase: world.erase ?? [] };

      const erased = /^\/agent\/backup\/disk\/(\d+)\/erased$/.exec(url);

      if (erased) {
        calls.erased.push(data as { items: Array<Record<string, unknown>> });
        return { ok: true, erased: [], missing: [], failed: [], refused: [] };
      }

      if (url === '/agent/backup/runs') {
        calls.runs.push(data as Record<string, unknown>);
        runId += 1;

        return { run: { id: runId, started_at: '2026-12-28T10:00:00Z' } };
      }

      const progress = /^\/agent\/backup\/runs\/(\d+)\/progress$/.exec(url);

      if (progress) {
        calls.progress.push({ run: Number(progress[1]), ...(data as Record<string, unknown>) });
        return { ok: true };
      }

      const end = /^\/agent\/backup\/runs\/(\d+)\/end$/.exec(url);

      if (end) {
        calls.ends.push({ run: Number(end[1]), ...(data as Record<string, unknown>) });
        return { ok: true };
      }

      if (url === '/agent/backup/replicas') {
        if (world.copiesAway) away();
        calls.copies.push(data as { drive_id: number; run_id: number; items: Array<Record<string, unknown>> });
        return { ok: true, copied: [], refused: [] };
      }

      const checklist = /^\/agent\/backup\/disk\/(\d+)\/checklist$/.exec(url);

      if (checklist) {
        calls.checklists += 1;
        const disk = Object.values(world.disks).find((one) => one.id === Number(checklist[1]));

        return { ok: true, root: 'Gate 1', copies: disk?.copies ?? [] };
      }

      const checked = /^\/agent\/backup\/disk\/(\d+)\/checked$/.exec(url);

      if (checked) {
        calls.checked.push({ drive: Number(checked[1]), results: (data as { results: Array<Record<string, unknown>> }).results });
        const disk = Object.values(world.disks).find((one) => one.id === Number(checked[1]));
        disk!.state = 'in_service';
        disk!.current_for_me = true;
        const wrong = (data as { results: Array<{ state: string }> }).results.filter((one) => one.state !== 'ok').length;

        return { ok: true, problems: wrong };
      }

      throw new Error(`No answer for ${method} ${url}`);
    },
  };

  return { api, calls };
}

/** A backup module at a desk, on real folders, with the copy engine itself */
async function aDesk(world: World, extra: { copying?: () => boolean; wait?: (ms: number) => Promise<void> } = {}) {
  const { api, calls } = fakeServer(world);
  const root = await aFolder();
  const disk = path.join(root, 'disk');
  const work = path.join(root, 'work');
  const stateFile = path.join(root, 'backup-reports.json');

  await fs.mkdir(disk, { recursive: true });
  await fs.mkdir(work, { recursive: true });

  const drive: Drive = { ...archive, mountPoint: disk };
  const watcher = new DriveWatcher({ list: async () => [] });
  const line = new ReportLine({ file: stateFile, send: async (report) => api.request({ method: 'POST', url: report.endpoint, data: report.payload }) });
  await line.load();
  const held: HeldClip[] = [];
  const logs: Array<[string, Record<string, unknown>]> = [];
  const errors: Array<[unknown, string]> = [];
  const backup = new Backup({
    api,
    held: async () => held,
    reports: line,
    copying: extra.copying,
    wait: extra.wait,
    io: { room: async () => 1e12 },
    log: (event, data) => { logs.push([event, data]); },
    onError: (error, what) => { errors.push([error, what]); },
  } as ConstructorParameters<typeof Backup>[0]);
  const views: BackupView[] = [];

  backup.on('changed', (view: BackupView) => views.push(view));
  backup.attach(watcher);

  const clip = async (mediaId: string, name: string, content: string, over: Partial<HeldClip> = {}) => {
    const localPath = await aFile(work, name, content);
    held.push({ mediaId, localPath, size: content.length, deletedByUserAtIso: undefined, ...over } as HeldClip);
  };

  return {
    backup, calls, held, logs, errors, views, disk, work, line,
    come: () => backup.arrived(drive),
    go: () => backup.left(drive),
    clip,
    onDisk: async (...parts: string[]) => fs.readFile(path.join(disk, ...parts), 'utf8'),
    marker: () => readMarker(disk),
    waitIdle: async () => { for (let i = 0; i < 200 && backup.view()?.run; i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); },
  };
}

const jane: PlanClip[] = [
  { media_id: 'MED-1', clip_tag: 'C0001', filename: 'NAME_C0001.mp4', unnamed: false, sha256: A, bytes: 10, renamed_at: '2026-12-28T09:00:00Z' },
  { media_id: 'MED-2', clip_tag: 'C0002', filename: 'FILE0002.MP4', unnamed: true, sha256: B, bytes: 10, renamed_at: '2026-12-28T09:01:00Z' },
  { media_id: 'MED-3', clip_tag: 'C0003', filename: 'NAME_C0003.mp4', unnamed: false, sha256: C, bytes: 10, renamed_at: '2026-12-28T09:02:00Z' },
  { media_id: 'MED-4', clip_tag: 'C0004', filename: 'NAME_C0004.mp4', unnamed: false, sha256: null, bytes: 6, renamed_at: '2026-12-28T09:03:00Z' },
];

const inService = (over: Partial<World['disks'][string]> = {}) => ({ [token]: { id: 2, label: 'ARCHIVE-2', state: 'in_service' as DiskState, current_for_me: true, has_current: true, ...over } });

describe('a copy a removal request asked to go (6.5)', () => {
  it('is erased while the disk is at this desk, whoever’s desk it is and with no run started; what became of each is said, and a path out of the folder is never followed', async () => {
    const world: World = { disks: inService({ current_for_me: false }), plan: [], erase: [
      { media_id: 'MED-9', path: 'NAIROBI-2027/Jane Wanjiru/NAME_C0009.mp4', bytes: 10 },
      { media_id: 'MED-8', path: 'NAIROBI-2027/Jane Wanjiru/NAME_C0008.mp4', bytes: 10 },
      { media_id: 'MED-7', path: '../../outside.mp4', bytes: 1 },
    ] };
    const desk = await aDesk(world);
    const gone = await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0009.mp4'), TEXT_A);

    await writeMarker(desk.disk, { gate1: 1, token });
    await desk.come();
    await desk.line.flush();

    expect(await fs.access(gone).then(() => true, () => false)).toBe(false);
    expect(desk.calls.runs).toEqual([]);
    expect(desk.calls.erased).toEqual([{ items: [{ media_id: 'MED-9', state: 'erased' }, { media_id: 'MED-8', state: 'missing' }, { media_id: 'MED-7', state: 'failed' }] }]);
    expect(desk.logs.map(([event]) => event)).toContain('backup.erased');
    expect(desk.backup.view()).toMatchObject({ state: 'in_service', run: null });
  });

  it('is erased before the disk takes what is new, when it is the editor’s disk', async () => {
    const world: World = { disks: inService(), plan: jane.slice(0, 1), erase: [{ media_id: 'MED-9', path: 'NAIROBI-2027/Jane Wanjiru/NAME_C0009.mp4', bytes: 10 }] };
    const desk = await aDesk(world);

    await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0009.mp4'), TEXT_A);
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();
    await desk.line.flush();

    expect(await desk.onDisk('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4')).toBe(TEXT_A);
    expect(await fs.access(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0009.mp4')).then(() => true, () => false)).toBe(false);
    expect(desk.calls.erased).toEqual([{ items: [{ media_id: 'MED-9', state: 'erased' }] }]);
    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'finished', planned: 1, copied: 1, failed: 0, skipped: 0, bytes: 10 }]);
  });
});

describe('a backup disk at the desk', () => {
  it('a disk nobody registered is left alone: not remembered, nothing started', async () => {
    const desk = await aDesk({ disks: {}, plan: jane });

    expect(await desk.come()).toBeNull();
    expect(desk.backup.view()).toBeNull();
    expect(desk.calls.runs).toEqual([]);
    expect(desk.calls.seen[0]).toMatchObject({ hardware_id: archive.id, fs_uuid: 'UUID-ARCHIVE', label: 'ARCHIVE-2' });
  });

  it('the editor’s disk, plugged in with its marker, takes what is new: each file copied where the server says, read back, reported with its hash, then the run is ended', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await desk.clip('MED-4', 'NAME_C0004.mp4', TEXT_D);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    expect(await desk.onDisk('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4')).toBe(TEXT_A);
    expect(await desk.onDisk('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'Kept without a name', 'FILE0002.MP4')).toBe(TEXT_B);
    expect(await desk.onDisk('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0004.mp4')).toBe(TEXT_D);
    expect((await fs.readdir(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru'))).sort()).toEqual(['Kept without a name', 'NAME_C0001.mp4', 'NAME_C0004.mp4']);
    // Nothing half-written is left on the disk
    expect((await fs.readdir(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru'))).some((name) => name.endsWith('.part'))).toBe(false);

    expect(desk.calls.seen[0]).toMatchObject({ token });
    expect(desk.calls.runs).toEqual([{ drive_id: 2, planned: 4, triggered: 'plug' }]);
    expect(desk.calls.copies.map((report) => report.items.map((item) => [item.media_id, item.sha256, item.path]))).toEqual([
      [['MED-1', A, 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0001.mp4']],
      [['MED-2', B, 'Gate 1/NAIROBI-2027/Jane Wanjiru/Kept without a name/FILE0002.MP4']],
      // The server had no hash yet: the copy is reported with its own
      [['MED-4', sha(TEXT_D), 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0004.mp4']],
    ]);
    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'finished', planned: 4, copied: 3, failed: 0, skipped: 1, bytes: 26 }]);
    expect(desk.calls.progress.at(-1)).toMatchObject({ run: 1, copied: 3, skipped: 1 });

    const view = desk.backup.view();

    expect(view).toMatchObject({ state: 'in_service', disk: { id: 2, label: 'ARCHIVE-2' }, online: true, run: null, askToStart: false, last: { reason: 'finished', planned: 4, copied: 3, failed: 0, skipped: 1, bytes: 26 } });
    expect(desk.views.some((one) => one.run?.percent === 25)).toBe(true);
    expect(desk.errors).toEqual([]);
    expect(await desk.line.size()).toBe(0);
  });

  it('a registered disk that was never marked asks for the code; the lead’s code marks it, writes the marker and starts', async () => {
    const desk = await aDesk({ disks: { [token]: { id: 2, label: 'ARCHIVE-2', state: 'unmarked', current_for_me: false, has_current: false } }, plan: jane });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);

    await desk.come();

    expect(desk.backup.view()).toMatchObject({ state: 'unmarked', disk: { id: 2, label: 'ARCHIVE-2' }, run: null, message: 'ARCHIVE-2 cannot be used.' });
    expect(desk.calls.runs).toEqual([]);

    const wrong = await desk.backup.bind('NOPE-99');

    expect(wrong).toEqual({ ok: false, error: 'code_unknown', message: 'code_unknown.' });
    expect(desk.backup.view()?.state).toBe('unmarked');
    expect(await desk.marker()).toBeNull();

    const right = await desk.backup.bind(' lead-42 ');

    expect(right).toMatchObject({ ok: true, state: 'in_service', disk: { label: 'ARCHIVE-2', token } });
    expect(desk.calls.bound.map((one) => one.code)).toEqual(['NOPE-99', 'LEAD-42']);
    expect(await desk.marker()).toEqual({ gate1: 1, token, label: 'ARCHIVE-2' });
    await desk.waitIdle();
    expect(desk.calls.runs).toEqual([{ drive_id: 2, planned: 4, triggered: 'plug' }]);
    expect(desk.backup.view()?.last).toMatchObject({ reason: 'finished', copied: 1, skipped: 3 });
  });

  it('a disk in service that is not the one the team brings to this desk waits for the person’s word, then starts from the plan of now', async () => {
    const world: World = { disks: inService({ current_for_me: false }), plan: jane.slice(0, 1) };
    const desk = await aDesk(world);
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await desk.clip('MED-3', 'NAME_C0003.mp4', TEXT_C);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();

    expect(desk.backup.view()).toMatchObject({ state: 'in_service', askToStart: true, run: null });
    expect(desk.calls.runs).toEqual([]);

    world.plan = jane.slice(0, 3);
    expect(await desk.backup.start()).toBe(true);
    await desk.waitIdle();

    expect(desk.calls.runs).toEqual([{ drive_id: 2, planned: 3, triggered: 'manual' }]);
    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'finished', planned: 3, copied: 2, failed: 0, skipped: 1, bytes: 20 }]);
    expect(await desk.backup.stop()).toBe(false);

    // Once more on the person's word: what is there already and right is not written again
    expect(await desk.backup.start()).toBe(true);
    await desk.waitIdle();
    expect(desk.calls.ends[1]).toMatchObject({ run: 2, copied: 2, skipped: 1 });
    expect(desk.calls.runs[1]).toMatchObject({ triggered: 'manual' });
  });

  it('a file that does not read as the server holds the clip is not left on the disk, and is said with what was written', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane.slice(2, 3) });
    await desk.clip('MED-3', 'NAME_C0003.mp4', 'x'.repeat(10));
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    expect(await fs.readdir(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru'))).toEqual([]);
    expect(desk.calls.copies).toHaveLength(1);
    expect(desk.calls.copies[0].items[0]).toMatchObject({ media_id: 'MED-3', sha256: sha('x'.repeat(10)) });
    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'finished', planned: 1, copied: 0, failed: 1, skipped: 0, bytes: 0 }]);
    expect(desk.backup.view()?.last).toMatchObject({ reason: 'finished', failed: 1 });
    expect(desk.logs.filter(([event]) => event === 'backup.file').map(([, data]) => data.reason)).toEqual(['hash_mismatch']);
  });

  it('a file that is already on the disk from a run the server never heard of is read, not written again, and reported', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane.slice(0, 1) });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4'), TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });
    const before = await fs.stat(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4'));

    await new Promise((resolve) => setTimeout(resolve, 30));
    await desk.come();
    await desk.waitIdle();

    const after = await fs.stat(path.join(desk.disk, 'Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4'));

    expect(before.mtimeMs).toBe(after.mtimeMs);
    expect(desk.calls.copies[0].items[0]).toMatchObject({ media_id: 'MED-1', sha256: A });
    expect(desk.calls.ends[0]).toMatchObject({ copied: 1 });
  });

  it('a disk with no room for the next file ends full, after what went on is reported', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane.slice(0, 2) });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await writeMarker(desk.disk, { gate1: 1, token });
    // Room for the first file; none by the time the second is looked at
    (desk.backup as unknown as { deps: { io: { room: () => Promise<number> } } }).deps.io.room = async () => (desk.calls.copies.length >= 1 ? 0 : 1e12);

    await desk.come();
    await desk.waitIdle();

    expect(desk.calls.copies).toHaveLength(1);
    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'disk_full', planned: 2, copied: 1, failed: 0, skipped: 0, bytes: 10, failure: expect.any(String) }]);
    expect(await desk.onDisk('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4')).toBe(TEXT_A);
    expect(desk.backup.view()?.last).toMatchObject({ reason: 'disk_full', message: expect.any(String) });
  });

  it('pulled out while a run goes: the run ends as taken off, what was written is reported, and the disk is forgotten', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane.slice(0, 1) });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });
    let copying = true;
    (desk.backup as unknown as { deps: { copying?: () => boolean } }).deps.copying = () => copying;

    const arriving = desk.come();

    for (let i = 0; i < 100 && desk.calls.runs.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(desk.backup.view()?.run).toMatchObject({ planned: 1, copied: 0 });
    await desk.go();
    copying = false;
    await arriving;
    await desk.waitIdle();

    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'disk_removed', planned: 1, copied: 0, failed: 0, skipped: 0, bytes: 0 }]);
    expect(desk.backup.view()).toBeNull();
    expect(desk.calls.copies).toEqual([]);
  });

  it('the person’s stop ends the run where it is, and what was written is reported', async () => {
    const desk = await aDesk({ disks: inService(), plan: jane.slice(0, 2) });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await writeMarker(desk.disk, { gate1: 1, token });
    let copying = true;
    (desk.backup as unknown as { deps: { copying?: () => boolean } }).deps.copying = () => copying;

    const arriving = desk.come();

    for (let i = 0; i < 100 && desk.calls.runs.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await desk.backup.stop()).toBe(true);
    copying = false;
    await arriving;
    await desk.waitIdle();

    expect(desk.calls.ends).toEqual([{ run: 1, reason: 'stopped', planned: 2, copied: 0, failed: 0, skipped: 0, bytes: 0 }]);
    expect(desk.backup.view()).toMatchObject({ state: 'in_service', run: null, last: { reason: 'stopped' } });
  });

  it('waits while a card is being copied, then goes on', async () => {
    const waits: number[] = [];
    let copying = true;
    const desk = await aDesk({ disks: inService(), plan: jane.slice(0, 1) }, {
      copying: () => copying,
      wait: async (ms) => { waits.push(ms); copying = false; },
    });
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    expect(waits).toEqual([3000]);
    expect(desk.calls.ends[0]).toMatchObject({ copied: 1 });
  });

  it('a lost disk says so and is not written to; a retired one too', async () => {
    for (const state of ['lost', 'retired'] as const) {
      const desk = await aDesk({ disks: { [token]: { id: 2, label: 'ARCHIVE-2', state, current_for_me: false, has_current: false } }, plan: jane });
      await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
      await writeMarker(desk.disk, { gate1: 1, token });

      await desk.come();

      expect(desk.backup.view()).toMatchObject({ state, disk: { label: 'ARCHIVE-2' }, message: 'ARCHIVE-2 cannot be used.', run: null });
      expect(desk.calls.runs).toEqual([]);
      expect(await desk.backup.start()).toBe(false);
      expect(desk.calls.copies).toEqual([]);
    }
  });

  it('a disk found again is read back file by file before anything goes on it: what is gone or changed is said, then the run', async () => {
    const disk = { id: 2, label: 'ARCHIVE-2', state: 'needs_check', current_for_me: false, has_current: false, copies: [
      { media_id: 'MED-1', path: 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0001.mp4', sha256: A, bytes: 10, editor_id: 5 },
      { media_id: 'MED-3', path: 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0003.mp4', sha256: C, bytes: 10, editor_id: 5 },
      { media_id: 'MED-9', path: 'Gate 1/NAIROBI-2027/Jane Wanjiru/GONE.mp4', sha256: B, bytes: 10, editor_id: 5 },
    ] };
    const desk = await aDesk({ disks: { [token]: disk }, plan: jane.slice(1, 2) });
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4'), TEXT_A);
    await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0003.mp4'), 'z'.repeat(10));
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    expect(desk.calls.checklists).toBe(1);
    expect(desk.calls.checked).toEqual([{ drive: 2, results: [
      { media_id: 'MED-1', state: 'ok' }, { media_id: 'MED-3', state: 'mismatch' }, { media_id: 'MED-9', state: 'missing' },
    ] }]);
    expect(desk.calls.seen).toHaveLength(2);
    expect(desk.calls.runs).toEqual([{ drive_id: 2, planned: 1, triggered: 'plug' }]);
    expect(desk.views.some((one) => one.reading?.done === 2 && one.reading.wrong === 1)).toBe(true);
    expect(desk.backup.view()?.reading).toBeNull();
  });

  it('a disk due to be read back is read before its run', async () => {
    const desk = await aDesk({ disks: inService({ verify_due: true, copies: [{ media_id: 'MED-1', path: 'Gate 1/NAIROBI-2027/Jane Wanjiru/NAME_C0001.mp4', sha256: A, bytes: 10, editor_id: 5 }] }), plan: jane.slice(1, 2) });
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await aFile(desk.disk, path.join('Gate 1', 'NAIROBI-2027', 'Jane Wanjiru', 'NAME_C0001.mp4'), TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    expect(desk.calls.checked).toHaveLength(1);
    expect(desk.calls.runs).toHaveLength(1);
  });

  it('the server away: the disk is said to be waiting, nothing started; back, it is asked about and goes on', async () => {
    const world: World = { disks: inService(), plan: jane.slice(0, 1), away: true };
    const desk = await aDesk(world);
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();

    expect(desk.backup.view()).toMatchObject({ state: 'offline', online: false, disk: { label: 'ARCHIVE-2' }, run: null });
    expect(await desk.backup.start()).toBe(false);

    world.away = false;
    await desk.backup.back();
    await desk.waitIdle();

    expect(desk.backup.view()).toMatchObject({ state: 'in_service', online: true, last: { copied: 1 } });
    expect(desk.calls.seen).toHaveLength(1);
  });

  it('reports that the server did not take wait on this computer, in order, and are sent when it is back', async () => {
    const world: World = { disks: inService(), plan: jane.slice(0, 2), copiesAway: true };
    const desk = await aDesk(world);
    await desk.clip('MED-1', 'NAME_C0001.mp4', TEXT_A);
    await desk.clip('MED-2', 'C0002.MP4', TEXT_B);
    await writeMarker(desk.disk, { gate1: 1, token });

    await desk.come();
    await desk.waitIdle();

    // The first report was not taken: it and what came after it are waiting, the end last
    const waiting = JSON.parse(await fs.readFile(path.join(desk.disk, '..', 'backup-reports.json'), 'utf8')) as Array<{ endpoint: string }>;

    expect(desk.calls.copies).toEqual([]);
    expect(desk.calls.ends).toEqual([]);
    expect(waiting.map((one) => one.endpoint)).toEqual(['/agent/backup/replicas', '/agent/backup/replicas', '/agent/backup/runs/1/end']);
    expect(desk.backup.view()?.last).toMatchObject({ reason: 'finished', copied: 2 });
    expect(await desk.line.size()).toBe(3);

    world.copiesAway = false;
    await desk.backup.back();

    expect(desk.calls.copies.map((report) => report.items[0].media_id)).toEqual(['MED-1', 'MED-2']);
    expect(desk.calls.ends).toHaveLength(1);
    expect(await desk.line.size()).toBe(0);
  });

  it('a disk the server has no answer for on this computer (signed out) is forgotten', async () => {
    const { api } = fakeServer({ disks: {}, plan: [] });
    const refused: BackupApi = { request: async () => { throw Object.assign(new Error('refused'), { response: { status: 403, data: { error: 'no_device' } } }); } };
    const root = await aFolder();
    const drive: Drive = { ...archive, mountPoint: root };
    const line = new ReportLine({ file: path.join(root, 'r.json'), send: async () => ({}) });
    const backup = new Backup({ api: refused ?? api, held: async () => [], reports: line, io: { room: async () => 1e12 } } as ConstructorParameters<typeof Backup>[0]);

    expect(await backup.arrived(drive)).toBeNull();
    expect(backup.view()).toBeNull();
  });
});
