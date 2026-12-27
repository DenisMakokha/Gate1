import { createHash } from 'crypto';
import { promises as fs, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bringIn, bringInAll, copyAndHash, hashFile, LARGE_FILE_BYTES, PART_SUFFIX, type Job } from '../ingest/engine';
import { bytesOf, listCardFiles, type ListDeps } from '../ingest/listFiles';
import { roomFor } from '../ingest/freeSpace';
import { sweepParts } from '../ingest/sweep';

const MB = 1024 * 1024;
let root = '';
let card = '';
let work = '';

const at = (...parts: string[]) => join(...parts);
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const written = async (path: string, content: Buffer | string) => {
  await fs.mkdir(join(path, '..'), { recursive: true });
  await fs.writeFile(path, content);
};
/** Two files of several megabytes are compared as bytes: toEqual would walk every byte as a key */
const sameBytes = async (path: string, content: Buffer) => {
  const read = await fs.readFile(path);

  expect(read.length).toBe(content.length);
  expect(read.equals(content)).toBe(true);
};

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'gate1-ingest-'));
  card = at(root, 'card');
  work = at(root, 'work');
  await fs.mkdir(card);
  await fs.mkdir(work);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const partsLeft = async () => (await Promise.all([card, work].map((folder) => sweepParts([folder])))).flat();

describe('what is on a card', () => {
  it('lists the clips with the files that travel with them, and nothing the system dropped', async () => {
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0001.MP4'), Buffer.alloc(10));
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0001.JPG'), Buffer.alloc(3));
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0001.THM'), Buffer.alloc(1));
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0002.MOV'), Buffer.alloc(7));
    await written(at(card, 'PRIVATE', 'M4ROOT', 'CLIP0001.MTS'), Buffer.alloc(5));
    await written(at(card, 'PRIVATE', 'M4ROOT', 'CLIP0001.CPI'), 'a Sony index, not a sidecar');
    await written(at(card, 'notes.txt'), 'not a clip');
    await written(at(card, '.DS_Store'), 'x');
    await written(at(card, 'System Volume Information', 'IndexerVolumeGuid'), 'x');
    await written(at(card, 'System Volume Information', 'dropped.mp4'), 'never a clip');
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0003.mp4'), Buffer.alloc(2));
    await written(at(card, 'DCIM', '100MEDIA', 'file0001.xmp'), Buffer.alloc(4));
    await written(at(card, 'DCIM', '100MEDIA', 'FILE0001A.JPG'), Buffer.alloc(9));

    const { files, skipped } = await listCardFiles(card);

    expect(skipped).toEqual([]);
    expect(files.map((file) => file.path)).toEqual([
      'DCIM/100MEDIA/FILE0001.MP4',
      'DCIM/100MEDIA/FILE0002.MOV',
      'DCIM/100MEDIA/FILE0003.mp4',
      'PRIVATE/M4ROOT/CLIP0001.MTS',
    ]);
    expect(files[0]).toMatchObject({
      name: 'FILE0001.MP4',
      size: 10,
      // In any case the card wrote them; FILE0001A.JPG is another clip's and stays
      sidecars: [{ path: 'DCIM/100MEDIA/FILE0001.JPG', size: 3 }, { path: 'DCIM/100MEDIA/FILE0001.THM', size: 1 }, { path: 'DCIM/100MEDIA/file0001.xmp', size: 4 }],
    });
    expect(files[0].mtime).toBeGreaterThan(0);
    expect(files[3].sidecars).toEqual([]);
    expect(bytesOf(files)).toBe(10 + 3 + 1 + 7 + 2 + 5 + 4);
  });

  it('lists sidecars in path order whatever order the card gives its folder in', async () => {
    const tree: Record<string, string[]> = { [card]: ['DCIM'], [at(card, 'DCIM')]: ['A.THM', 'A.MP4', 'A.JPG', 'B.MP4', 'A.WAV'] };
    const deps: ListDeps = {
      readdir: async (target) => tree[target].map((name) => ({ name, isDirectory: target === card })),
      stat: async () => ({ size: 1, mtimeMs: 1_700_000_000_000 }),
    };

    const { files } = await listCardFiles(card, {}, deps);

    expect(files.map((file) => [file.path, file.sidecars.map((sidecar) => sidecar.path)])).toEqual([
      ['DCIM/A.MP4', ['DCIM/A.JPG', 'DCIM/A.THM', 'DCIM/A.WAV']],
      ['DCIM/B.MP4', []],
    ]);
  });

  it('says of a file it could not size, and of a folder it could not enter', async () => {
    const tree: Record<string, string[]> = {
      [card]: ['DCIM', 'locked'],
      [at(card, 'DCIM')]: ['A.MP4'],
      [at(card, 'locked')]: ['B.MP4'],
    };
    const deps: ListDeps = {
      readdir: async (target) => {
        if (target === at(card, 'locked')) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
        if (!(target in tree)) throw Object.assign(new Error('ENOTDIR'), { code: 'ENOTDIR' });

        return tree[target].map((name) => ({ name, isDirectory: target === card }));
      },
      stat: async (target) => {
        if (target === at(card, 'DCIM', 'A.MP4')) throw Object.assign(new Error('EIO'), { code: 'EIO' });

        return { size: 4, mtimeMs: 1_700_000_000_500 };
      },
    };

    const { files, skipped } = await listCardFiles(card, {}, deps);

    expect(files).toEqual([{ path: 'DCIM/A.MP4', name: 'A.MP4', size: 0, mtime: 0, sidecars: [], unreadable: 'EIO' }]);
    expect(skipped).toEqual(['locked: EACCES: permission denied']);
  });
});

describe('copying one file', () => {
  it('reads the card once, writes the copy its final size, and says the hash of what it read', async () => {
    const content = Buffer.alloc(3 * MB + 1234, 7);
    const source = at(card, 'A.MP4');
    const part = at(work, 'A.MP4.part');
    const sizesAtStart: number[] = [];

    await written(source, content);

    const blocks: number[] = [];
    const result = await copyAndHash(source, part, {
      blockSize: 1024 * 1024,
      onBlock: (done) => {
        blocks.push(done);
        if (sizesAtStart.length === 0) sizesAtStart.push(statSync(part).size);
      },
    });

    expect(result).toEqual({ ok: true, sha256: sha(content), sizeBytes: content.length });
    expect(blocks).toEqual([1024 * 1024, 2 * 1024 * 1024, 3 * 1024 * 1024, content.length]);
    // The copy is its final size from the first block on, as a camera's file is
    expect(sizesAtStart).toEqual([content.length]);
    await sameBytes(part, content);
  });

  it('gives the copy its final name only once it reads back as the card gave it, and leaves no .part', async () => {
    const content = Buffer.alloc(200_000, 3);
    const source = at(card, 'B.MP4');
    const target = at(work, 'SD-014', 'B.MP4');

    await written(source, content);

    expect(await bringIn(source, target)).toEqual({ ok: true, sha256: sha(content), sizeBytes: content.length, path: target });
    await sameBytes(target, content);
    expect(await fs.readdir(at(work, 'SD-014'))).toEqual(['B.MP4']);
  });

  it('stops at once when the card is taken out, and leaves nothing half copied', async () => {
    const source = at(card, 'C.MP4');
    const target = at(work, 'C.MP4');

    await written(source, Buffer.alloc(50_000, 1));

    // Taken out after the first block
    const controller = new AbortController();
    const taken = await bringIn(source, target, { blockSize: 4096, signal: controller.signal, onBlock: () => controller.abort() });

    expect(taken).toMatchObject({ ok: false, reason: 'aborted' });
    expect(await fs.readdir(work)).toEqual([]);

    controller.abort();
    expect(await bringIn(source, target, { blockSize: 4096, signal: controller.signal })).toMatchObject({ ok: false, reason: 'aborted' });
    expect(await fs.readdir(work)).toEqual([]);
  });

  it('says a file that is not on the card, and a place it cannot write to', async () => {
    expect(await bringIn(at(card, 'none.MP4'), at(work, 'none.MP4'))).toMatchObject({ ok: false, reason: 'read-error' });

    // A file sits where the folder of the copy must go
    await fs.writeFile(at(work, 'a-file'), 'x');

    expect(await bringIn(at(card, 'a-file'), at(work, 'a-file', 'D.MP4'))).toMatchObject({ ok: false, reason: 'write-error' });
    expect((await fs.readFile(at(work, 'a-file'))).toString()).toBe('x');
    expect(await fs.readdir(work)).toEqual(['a-file']);
  });

  it('reads a file back and says its hash', async () => {
    await written(at(card, 'E.MP4'), 'the bytes');

    expect(await hashFile(at(card, 'E.MP4'))).toEqual({ ok: true, sha256: sha(Buffer.from('the bytes')), sizeBytes: 9 });
  });
});

describe('bringing a card in', () => {
  const makeJob = async (name: string, size: number, folder = 'SD-014'): Promise<Job> => {
    const content = Buffer.alloc(size, name.charCodeAt(0));
    const source = at(card, name);
    const target = at(work, folder, name);

    await written(source, content);

    return { source, target, size, name };
  };

  it('copies large files one at a time and small ones four at a time, saying each as it is done, in order', async () => {
    const jobs = [
      await makeJob('big-1.MP4', LARGE_FILE_BYTES + 1),
      await makeJob('small-1.MP4', 2 * MB), await makeJob('small-2.MP4', 2 * MB), await makeJob('small-3.MP4', 2 * MB),
      await makeJob('small-4.MP4', 2 * MB), await makeJob('small-5.MP4', 2 * MB),
      await makeJob('big-2.MP4', LARGE_FILE_BYTES + 1),
    ];

    let active = 0;
    let mostAtOnce = 0;
    const largeOverlap: string[] = [];
    const done: string[] = [];

    const results = await bringInAll(jobs, {
      blockSize: 256 * 1024,
      onCopy: (phase, job) => {
        const large = job.size > LARGE_FILE_BYTES;

        active += phase === 'start' ? 1 : -1;
        mostAtOnce = Math.max(mostAtOnce, active);
        if (large && phase === 'start' && active > 1) largeOverlap.push(job.name!);
      },
      onDone: (job) => done.push(job.name!),
    });

    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.map((result) => result.sizeBytes)).toEqual(jobs.map((job) => job.size));
    expect(mostAtOnce).toBe(4);
    expect(largeOverlap).toEqual([]);
    expect([...done].sort()).toEqual(jobs.map((job) => job.name!).sort());
    expect(await fs.readdir(at(work, 'SD-014'))).toHaveLength(jobs.length);
    expect(await partsLeft()).toEqual([]);
  }, 60_000);

  it('keeps copying when one file cannot be read and another has nowhere to go, and says which, leaving no .part behind', async () => {
    const good = await makeJob('G.MP4', 100_000);
    const broken = await makeJob('X.MP4', 1000);
    const other = await makeJob('H.MP4', 100_000);
    const blocked = await makeJob('N.MP4', 1000, 'a-file');

    await fs.rm(broken.source);
    await fs.writeFile(at(work, 'a-file'), 'x');
    const results = await bringInAll([good, broken, other, blocked]);

    expect(results[0]).toMatchObject({ ok: true });
    expect(results[1]).toMatchObject({ ok: false, reason: 'read-error' });
    expect(results[2]).toMatchObject({ ok: true });
    expect(results[3]).toMatchObject({ ok: false, reason: 'write-error' });
    expect((await fs.readdir(at(work, 'SD-014'))).sort()).toEqual(['G.MP4', 'H.MP4']);
    expect((await fs.readFile(at(work, 'a-file'))).toString()).toBe('x');
    expect(await partsLeft()).toEqual([]);
  });

  it('does not begin the files that remain once it is stopped, and leaves nothing of the one in hand', async () => {
    const first = { ...(await makeJob('P.MP4', 50_000)), size: LARGE_FILE_BYTES + 1 };
    const jobs = [first, await makeJob('Q.MP4', 50_000)];
    const controller = new AbortController();

    // Stopped in the first block of the first file, which is read alone
    const results = await bringInAll(jobs, { blockSize: 4096, signal: controller.signal, onBlock: (_done, job) => job === first && controller.abort() });

    expect(results.map((result) => result.ok ? 'ok' : result.reason)).toEqual(['aborted', 'aborted']);
    expect(await fs.readdir(at(work, 'SD-014'))).toEqual([]);
  });

  it('does not keep a copy that does not read back as the card gave it', async () => {
    const job = await makeJob('V.MP4', 300_000);

    // The disk loses the first byte of the copy between its writing and its read-back
    const results = await bringInAll([job], {
      blockSize: 100_000,
      onCopy: (phase) => {
        if (phase === 'end') writeFileSync(`${job.target}${PART_SUFFIX}`, Buffer.alloc(1, 0), { flag: 'r+' });
      },
    });

    expect(results[0]).toMatchObject({ ok: false, reason: 'mismatch', message: expect.stringContaining('does not read back') });
    expect(await fs.readdir(at(work, 'SD-014'))).toEqual([]);
    expect((await fs.readFile(job.source)).length).toBe(300_000);
  });
});

describe('room on the local disk', () => {
  it('asks for the card\'s files and a margin, and says how much is missing', async () => {
    // Ten megabytes free
    const statfs = async () => ({ bavail: 10, bsize: 1_000_000 });

    expect(await roomFor(work, 5 * MB, { statfs, margin: 2 * MB })).toEqual({ ok: true, freeBytes: 10_000_000, neededBytes: 7 * MB, missingBytes: 0 });
    expect(await roomFor(work, 9 * MB, { statfs, margin: 2 * MB })).toEqual({ ok: false, freeBytes: 10_000_000, neededBytes: 11 * MB, missingBytes: 11 * MB - 10_000_000 });
  });

  it('claims no room of a disk that cannot be asked', async () => {
    expect(await roomFor(at(root, 'none'), 1, { statfs: async () => { throw new Error('ENOENT'); }, margin: 0 })).toMatchObject({ ok: false, freeBytes: 0 });
  });
});

describe('what an interrupted copy left', () => {
  it('sweeps .part files and nothing else', async () => {
    await written(at(work, 'SD-014', 'A.MP4.part'), 'half');
    await written(at(work, 'SD-014', 'B.MP4'), 'whole');
    await written(at(work, 'SD-014', 'C.MP4.participant'), 'a file whose name merely starts so');
    await written(at(work, 'SD-007', 'deep', 'D.MP4.part'), 'half');

    expect((await sweepParts([work])).sort()).toEqual([at(work, 'SD-007', 'deep', 'D.MP4.part'), at(work, 'SD-014', 'A.MP4.part')].sort());
    expect((await fs.readdir(at(work, 'SD-014'))).sort()).toEqual(['B.MP4', 'C.MP4.participant']);
    expect(await sweepParts([at(root, 'no-such-folder')])).toEqual([]);
  });
});
