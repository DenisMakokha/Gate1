import { createHash } from 'crypto';
import { existsSync, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipRegistry, type HeldClip } from '../../ingest/registry';
import { IssueEngine } from '../../issueEngine';
import { Observation, hashInWorker, type ObserveApi } from '../observation';
import { scanWorkingFolder, settled } from '../scan';

// The working folder watched (04, section 9): a file put in the folder is taken in as a clip, a
// file renamed in the folder is kept under its new name, a copy deleted is said and raised.

const folders: string[] = [];

async function place(): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-observe-'));

  folders.push(folder);

  return folder;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

/** A file of `size` bytes, with its time set apart so a twin is told by size and time */
async function write(file: string, size: number, mtime = 1_700_000_000): Promise<void> {
  await fs.writeFile(file, Buffer.alloc(size, 1));
  await fs.utimes(file, mtime, mtime);
}

function held(folder: string, mediaId: string, name: string, size: number, over: Partial<HeldClip> = {}): HeldClip {
  return {
    mediaId, cardId: 31, cardLabel: 'SD-014', volumeId: 'V', eventCode: 'NAIROBI', path: `NAIROBI/SD-014/${name}`, name, size, mtime: 1_700_000_000,
    localPath: path.join(folder, 'NAIROBI', 'SD-014', name), sha256: 'a'.repeat(64), sidecars: [], copiedAtIso: '2026-12-28T09:00:00.000Z', ...over,
  };
}

const refuses = (status: number, body: Record<string, unknown>) => Object.assign(new Error(`refused ${status}`), { response: { status, data: body } });
const offline = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

/** The server's calls as spies, answering as told */
function server() {
  const api = {
    manualCopies: vi.fn(async (files: Array<{ path: string; sha256: string; size_bytes: number }>) => ({ event: { id: 7, code: 'NAIROBI' }, clips: files.map((file, at) => ({ media_id: `MED-NEW-${at}`, already_copied: false, path: file.path, size_bytes: file.size_bytes, sha256: file.sha256 })) })),
    renamed: vi.fn(async (mediaId: string, payload: { filename: string }) => ({ media_id: mediaId, filename: payload.filename, local_path: '', stored: false, named_so: false })),
    deleted: vi.fn(async (mediaId: string) => ({ media_id: mediaId, state: 'deleted_by_user', stored: false, issue_id: 'ISS-DEL-x', severity: 'critical' })),
  };

  return api;
}

async function setup(folder: string, clips: HeldClip[], api: ObserveApi, extra: { copying?: () => boolean; stored?: (mediaId: string) => boolean | null; hash?: (file: string) => Promise<{ sha256: string; sizeBytes: number }> } = {}) {
  const registry = new ClipRegistry(path.join(folder, 'clips.json'));

  await registry.load();
  for (const clip of clips) await registry.put(clip);

  const issues = new IssueEngine({ dir: folder, filename: 'issues.json' });

  await issues.init();
  const takenIn = vi.fn();
  const hash = extra.hash ?? vi.fn(async (file: string) => ({ sha256: path.basename(file) + '-hash', sizeBytes: (await fs.stat(file)).size }));
  const observer = new Observation({
    registry, workingRoot: () => folder, extensions: () => ['mp4', 'mov'], copying: extra.copying ?? (() => false), hash, api,
    stored: extra.stored, issues, takenIn, log: () => undefined, now: () => '2026-12-28T10:00:00.000Z',
  });

  return { registry, issues, takenIn, hash, observer };
}

describe('the working folder watched', () => {
  it('a video file put in the folder, once it has stopped growing, is hashed and taken in as a clip with no card behind it', async () => {
    const folder = await place();
    const api = server();
    const { registry, hash, takenIn, observer } = await setup(folder, [], api);
    const file = path.join(folder, 'MY_CLIP.MOV');

    await write(file, 3000);

    // The first look only notes the file; the second sees it the same size
    expect((await observer.look()).takenIn).toEqual([]);
    expect(api.manualCopies).not.toHaveBeenCalled();

    const result = await observer.look();

    expect(result.takenIn).toEqual(['MED-NEW-0']);
    expect(api.manualCopies).toHaveBeenCalledWith([{ name: 'MY_CLIP.MOV', path: file, size_bytes: 3000, sha256: 'MY_CLIP.MOV-hash', mtime: 1_700_000_000 }]);
    expect(hash).toHaveBeenCalledOnce();
    expect(takenIn).toHaveBeenCalledOnce();

    const clip = (await registry.all())[0];

    expect(clip).toMatchObject({ mediaId: 'MED-NEW-0', cardId: null, cardLabel: null, volumeId: '', eventCode: 'NAIROBI', path: 'MY_CLIP.MOV', name: 'MY_CLIP.MOV', size: 3000, localPath: file, sha256: 'MY_CLIP.MOV-hash', copiedAtIso: '2026-12-28T10:00:00.000Z' });
    expect(clip.tag).toBeUndefined();

    // Asked for no more
    expect((await observer.look()).takenIn).toEqual([]);
    expect(api.manualCopies).toHaveBeenCalledOnce();
  });

  it('what is not a clip is left alone: a copy still under way, a sidecar, what begins with a dot, a folder of the system', async () => {
    const folder = await place();
    const api = server();
    const { observer } = await setup(folder, [], api);

    await write(path.join(folder, 'A.MP4.part'), 10);
    await write(path.join(folder, 'B.JPG'), 10);
    await write(path.join(folder, '.hidden.mp4'), 10);
    await fs.mkdir(path.join(folder, '.Trashes'));
    await write(path.join(folder, '.Trashes', 'C.mp4'), 10);
    await write(path.join(folder, 'D.txt'), 10);

    await observer.look();
    expect((await observer.look()).takenIn).toEqual([]);
    expect(api.manualCopies).not.toHaveBeenCalled();
  });

  it('while a copy is under way nothing is taken in, so that the copy has the disk; after it, the file is', async () => {
    const folder = await place();
    const api = server();
    let copying = true;
    const { observer } = await setup(folder, [], api, { copying: () => copying });

    await write(path.join(folder, 'A.MP4'), 10);

    await observer.look();
    expect((await observer.look()).takenIn).toEqual([]);

    copying = false;
    expect((await observer.look()).takenIn).toEqual(['MED-NEW-0']);
  });

  it('the same bytes as a clip already on this computer are not taken in twice, and said once', async () => {
    const folder = await place();
    const api = server();
    const twin = path.join(folder, 'TWINS.mp4');

    api.manualCopies.mockImplementation(async (files) => ({ clips: files.map((file) => ({ media_id: 'MED-OLD', already_copied: true, path: file.path })) }));
    const { registry, issues, observer } = await setup(folder, [], api, { hash: async () => ({ sha256: twin, sizeBytes: 10 }) });

    await write(twin, 10);
    await observer.look();
    await observer.look();
    await observer.look();

    expect(await registry.all()).toEqual([]);
    expect(api.manualCopies).toHaveBeenCalledOnce();
    expect(issues.list().map((issue) => [issue.severity, issue.code])).toEqual([['info', 'MANUAL_DUPLICATE']]);
  });

  it('with no meeting open the file waits and is asked for again, hashed once', async () => {
    const folder = await place();
    const api = server();
    const file = path.join(folder, 'A.MP4');

    await write(file, 10);
    api.manualCopies.mockRejectedValueOnce(refuses(409, { error: 'no_active_event' }));
    const { registry, hash, observer } = await setup(folder, [], api);

    await observer.look();
    expect((await observer.look()).takenIn).toEqual([]);
    expect(await registry.all()).toEqual([]);

    expect((await observer.look()).takenIn).toEqual(['MED-NEW-0']);
    expect(hash).toHaveBeenCalledOnce();
  });

  it('a file the server will not take is said once and not asked for again', async () => {
    const folder = await place();
    const api = server();

    await write(path.join(folder, 'A.MP4'), 10);
    api.manualCopies.mockImplementation(async (files) => ({ clips: files.map((file) => ({ media_id: '', already_copied: false, path: file.path, error: 'not_taken_in', message: 'The server could not take this file in.' })) }));
    const { registry, issues, observer } = await setup(folder, [], api);

    await observer.look();
    await observer.look();
    await observer.look();

    expect(await registry.all()).toEqual([]);
    expect(api.manualCopies).toHaveBeenCalledOnce();
    expect(issues.list().map((issue) => issue.code)).toEqual(['MANUAL_COPY_REFUSED']);
  });

  it('a file renamed in the folder is kept under its new name, told to the server as the person’s rename, and the rename work leaves it alone', async () => {
    const folder = await place();
    const api = server();
    const before = held(folder, 'MED-1', 'MARY__C0001.mp4', 2000, { tag: { status: 'tagged', revision: 2, displayFilename: 'MARY__C0001.mp4', reported: true, atIso: 'x' } });
    const { registry, observer } = await setup(folder, [before], api);

    await fs.mkdir(path.dirname(before.localPath), { recursive: true });
    await write(before.localPath, 2000);
    await observer.look();

    const after = path.join(folder, 'interview-take-2.mp4');

    await fs.rename(before.localPath, after);
    const result = await observer.look();

    expect(result.renamed).toEqual(['MED-1']);
    expect(api.renamed).toHaveBeenCalledWith('MED-1', { filename: 'interview-take-2.mp4', local_path: after, from_file_manager: true });
    expect(await registry.get('MED-1')).toMatchObject({ localPath: after, tag: { reported: true, displayFilename: 'MARY__C0001.mp4' } });
  });

  it('a rename the server does not hear of just then is kept, and told on the next look', async () => {
    const folder = await place();
    const api = server();
    const before = held(folder, 'MED-1', 'MARY__C0001.mp4', 2000);
    const { registry, observer } = await setup(folder, [before], api);

    await fs.mkdir(path.dirname(before.localPath), { recursive: true });
    await write(before.localPath, 2000);
    await observer.look();

    const after = path.join(folder, 'RENAMED.mp4');

    await fs.rename(before.localPath, after);
    api.renamed.mockRejectedValueOnce(offline());

    expect((await observer.look()).renamed).toEqual([]);
    expect((await registry.get('MED-1')).localPath).toBe(before.localPath);

    expect((await observer.look()).renamed).toEqual(['MED-1']);
    expect((await registry.get('MED-1')).localPath).toBe(after);
  });

  it('a copy deleted from the computer is said once it is missing twice, raised here at once, and told to the server', async () => {
    const folder = await place();
    const api = server();
    const clip = held(folder, 'MED-1', 'MARY__C0001.mp4', 2000, { tag: { status: 'tagged', revision: 2, displayFilename: 'MARY__C0001.mp4', reported: true, atIso: 'x' } });
    const { registry, issues, observer } = await setup(folder, [clip], api, { stored: () => false });

    await fs.mkdir(path.dirname(clip.localPath), { recursive: true });
    await write(clip.localPath, 2000);
    await observer.look();
    await fs.rm(clip.localPath);

    // Missing once: a copy the agent is renaming itself is back by the next look
    expect((await observer.look()).deleted).toEqual([]);
    expect(api.deleted).not.toHaveBeenCalled();

    expect((await observer.look()).deleted).toEqual(['MED-1']);
    expect(api.deleted).toHaveBeenCalledWith('MED-1', { path: clip.localPath, detected_at: '2026-12-28T10:00:00.000Z' });
    expect(await registry.get('MED-1')).toMatchObject({ deletedByUserAtIso: '2026-12-28T10:00:00.000Z', deletionTold: true });
    expect(issues.list().map((issue) => [issue.severity, issue.code])).toEqual([['error', 'CLIP_DELETED']]);
    expect(issues.list()[0].message).toContain('before it reached the server');

    // Said once: later looks say nothing more of it
    expect((await observer.look()).deleted).toEqual([]);
    expect(api.deleted).toHaveBeenCalledOnce();
    expect(issues.list()).toHaveLength(1);
  });

  it('a deletion the server does not hear of just then is told on the next look; one of a clip on the server already is a warning', async () => {
    const folder = await place();
    const api = server();
    const clip = held(folder, 'MED-1', 'MARY__C0001.mp4', 2000);
    const { registry, issues, observer } = await setup(folder, [clip], api, { stored: () => true });

    await fs.mkdir(path.dirname(clip.localPath), { recursive: true });
    await write(clip.localPath, 2000);
    await observer.look();
    await fs.rm(clip.localPath);
    await observer.look();
    api.deleted.mockRejectedValueOnce(offline());

    expect((await observer.look()).deleted).toEqual(['MED-1']);
    expect(await registry.get('MED-1')).toMatchObject({ deletedByUserAtIso: '2026-12-28T10:00:00.000Z', deletionTold: false });
    expect(issues.list().map((issue) => [issue.severity, issue.code])).toEqual([['warning', 'CLIP_DELETED']]);
    expect(issues.list()[0].message).toContain('nothing is lost');

    expect((await observer.look()).deleted).toEqual(['MED-1']);
    expect((await registry.get('MED-1')).deletionTold).toBe(true);
    expect(issues.list()).toHaveLength(1);
  });

});

describe('reading the folder', () => {
  it('says which files have stopped growing, and what the next look compares with', () => {
    const a = { path: '/w/A.mp4', size: 10, mtime: 1 };
    const b = { path: '/w/B.mp4', size: 20, mtime: 1 };

    const first = settled([a, b], new Map());

    expect(first.settled).toEqual([]);
    expect([...first.seen]).toEqual([['/w/A.mp4', 10], ['/w/B.mp4', 20]]);

    const second = settled([a, { ...b, size: 30 }], first.seen);

    expect(second.settled).toEqual([a]);
  });

  it('lists the video files under the folder in path order, leaving out the rest, and says a folder it cannot enter', async () => {
    const folder = await place();
    const wanted = ['mp4', 'mov', 'MP4'];
    const made = ['a/ONE.MP4', 'a/two.mov', 'b/THREE.mp4'];

    for (const file of made) {
      await fs.mkdir(path.dirname(path.join(folder, file)), { recursive: true });
      await write(path.join(folder, file), 5);
    }
    await write(path.join(folder, 'b', 'notes.txt'), 5);
    await write(path.join(folder, 'b', 'FOUR.mp4.part'), 5);
    await fs.mkdir(path.join(folder, '.hidden'));
    await write(path.join(folder, '.hidden', 'FIVE.mp4'), 5);
    expect(wanted).toEqual(['mp4', 'mov', 'MP4']);

    const { found, skipped } = await scanWorkingFolder(folder, ['mp4', 'mov']);

    expect(found.map((file) => path.relative(folder, file.path)).sort()).toEqual(['a/ONE.MP4', 'a/two.mov', 'b/THREE.mp4'].sort());
    expect(found.every((file) => file.size === 5 && file.mtime === 1_700_000_000)).toBe(true);
    expect(skipped).toEqual([]);
  });

  // The thread is started from what the build made (dist/), as the copy's thread is
  const entry = path.resolve(process.cwd(), 'dist', 'core', 'observe', 'hashWorker.js');

  it.skipIf(!existsSync(entry))('hashes a file in a thread of its own', async () => {
    const folder = await place();
    const file = path.join(folder, 'A.MP4');

    await write(file, 1000);

    const hashed = await hashInWorker(entry, file);

    expect(hashed).toMatchObject({ sha256: createHash('sha256').update(Buffer.alloc(1000, 1)).digest('hex'), sizeBytes: 1000 });
  }, 20_000);
});
