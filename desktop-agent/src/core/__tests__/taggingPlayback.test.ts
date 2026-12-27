import { execFile } from 'child_process';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playbackOf, probe, readerOf, tracksOf, type Reader } from '../tagging/playback';

const run = promisify(execFile);

/* A file of the MP4 family, built box by box */
const four = (text: string): Buffer => Buffer.from(text, 'latin1');
const zeros = (length: number): Buffer => Buffer.alloc(length);
const box = (type: string, ...payload: Buffer[]): Buffer => {
  const body = Buffer.concat(payload);
  const head = Buffer.alloc(8);

  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'latin1');

  return Buffer.concat([head, body]);
};
/** A box whose length is written in eight bytes, as a box over four gigabytes needs */
const bigBox = (type: string, payload: Buffer): Buffer => {
  const head = Buffer.alloc(16);

  head.writeUInt32BE(1, 0);
  head.write(type, 4, 'latin1');
  head.writeBigUInt64BE(BigInt(16 + payload.length), 8);

  return Buffer.concat([head, payload]);
};
/** A box whose length is written as nothing: it runs to the end of the file */
const lastBox = (type: string, ...payload: Buffer[]): Buffer => Buffer.concat([zeros(4), four(type), ...payload]);
const ftyp = (): Buffer => box('ftyp', four('isom'), zeros(4), four('isom'), four('mp42'));
const track = (handler: string, format: string): Buffer => box('trak', box('mdia',
  box('hdlr', zeros(8), four(handler), zeros(12)),
  box('minf', box('stbl', box('stsd', zeros(8), box(format, zeros(16))))),
));
const h264 = (): Buffer => track('vide', 'avc1');
const aac = (): Buffer => track('soun', 'mp4a');
const movie = (...tracks: Buffer[]): Buffer => box('moov', box('mvhd', zeros(100)), ...tracks);
const file = (...boxes: Buffer[]): Buffer => Buffer.concat(boxes);
const mdat = (bytes: number): Buffer => box('mdat', zeros(bytes));

/** The bytes of a file as a reader, counting what was asked of it */
function memory(bytes: Buffer): Reader & { reads: Array<[number, number]> } {
  const reads: Array<[number, number]> = [];

  return {
    size: bytes.length,
    reads,
    read: async (offset: number, length: number) => {
      reads.push([offset, length]);

      return bytes.subarray(offset, offset + length);
    },
  };
}

describe('which player a clip plays in', () => {
  it('the window\'s own for H.264 with AAC, reading the headers and never the footage', async () => {
    const reader = memory(file(ftyp(), mdat(1_000_000), movie(h264(), aac())));

    const answer = await probe(reader, 'MP4');

    expect(answer).toEqual({ how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' });
    // ftyp's header, mdat's header, moov's header, then the movie header itself: nothing of the million bytes
    expect(reader.reads.length).toBeLessThan(6);
    expect(reader.reads.every(([, length]) => length < 2_000)).toBe(true);
  });

  it('the headers at the start of the file too, where a file for the web keeps them', async () => {
    expect(await probe(memory(file(ftyp(), movie(h264(), aac()), mdat(10))), 'mp4')).toMatchObject({ how: 'window' });
  });

  it('a MOV is the same family, and said as a MOV', async () => {
    expect(await probe(memory(file(ftyp(), mdat(10), movie(h264(), aac()))), '.MOV')).toEqual({ how: 'window', container: 'mov', video: 'avc1', audio: 'mp4a' });
  });

  it('finds the movie header past boxes of every length: written in eight bytes, or not written at all', async () => {
    const big = file(ftyp(), bigBox('skip', zeros(40)), movie(h264(), aac()));
    const last = file(ftyp(), mdat(10), lastBox('moov', box('mvhd', zeros(8)), h264(), aac()));

    expect(await probe(memory(big), 'mp4')).toMatchObject({ how: 'window' });
    expect(await probe(memory(last), 'mp4')).toMatchObject({ how: 'window' });
  });

  it.each([
    ['hvc1', 'mp4a', { how: 'system', reason: 'video', video: 'hvc1', audio: 'mp4a' }],
    ['apch', null, { how: 'system', reason: 'video', video: 'apch', audio: null }],
    ['avc1', 'sowt', { how: 'system', reason: 'audio', video: 'avc1', audio: 'sowt' }],
    ['avc1', 'twos', { how: 'system', reason: 'audio', video: 'avc1', audio: 'twos' }],
    ['avc1', 'ac-3', { how: 'system', reason: 'audio', video: 'avc1', audio: 'ac-3' }],
  ])('%j with %j plays in the system\'s player', async (video, audio, expected) => {
    const tracks = [track('vide', video as string), ...(audio ? [track('soun', audio as string)] : [])];

    expect(await probe(memory(file(ftyp(), mdat(10), movie(...tracks))), 'mp4')).toEqual({ container: 'mp4', ...expected });
  });

  it.each([
    ['avc1', 'Opus'], ['avc3', 'opus'], ['vp09', 'mp4a'], ['avc1', null], ['vp08', 'Opus'],
  ])('%j with %j plays in the window', async (video, audio) => {
    const tracks = [track('vide', video as string), ...(audio ? [track('soun', audio as string)] : [])];

    expect(await probe(memory(file(ftyp(), mdat(10), movie(...tracks))), 'mp4')).toMatchObject({ how: 'window' });
  });

  it('says so when nothing in the file tells what it holds', async () => {
    expect(await probe(memory(file(ftyp(), mdat(10))), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });
    expect(await probe(memory(file(ftyp(), mdat(10), movie(track('soun', 'mp4a')))), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });
    expect(await probe(memory(file(ftyp(), box('moov', zeros(30)))), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });
  });

  it('the system\'s player for every other kind of file, by the bytes it starts with', async () => {
    const ts = Buffer.alloc(400, 1);

    ts[0] = 0x47;
    ts[188] = 0x47;
    ts[376] = 0x47;

    const cases: Array<[Buffer, string]> = [
      [ts, 'ts'],
      [Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), zeros(100)]), 'mkv'],
      [Buffer.concat([four('RIFF'), zeros(4), four('AVI '), zeros(100)]), 'avi'],
      [Buffer.concat([four('RIFF'), zeros(4), four('AVI ')]), 'avi'],
      [Buffer.concat([Buffer.from([0x06, 0x0e, 0x2b, 0x34]), zeros(100)]), 'mxf'],
    ];

    for (const [bytes, container] of cases) {
      expect(await probe(memory(bytes), 'MP4')).toEqual({ how: 'system', container, video: null, audio: null, reason: 'container' });
    }

    // Not a file of any known kind
    expect(await probe(memory(Buffer.alloc(300, 0xff)), 'mp4')).toEqual({ how: 'system', container: 'mp4', video: null, audio: null, reason: 'container' });
  });

  it('a file too short to read, or one that cannot be read at all, plays in the system\'s player', async () => {
    expect(await probe(memory(Buffer.alloc(4)), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });

    const broken: Reader = { size: 1000, read: async () => { throw new Error('EIO'); } };

    expect(await probe(broken, 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });
  });

  it('a box that says it is longer than the file ends the reading', async () => {
    const lies = file(ftyp(), Buffer.concat([Buffer.from([0x7f, 0xff, 0xff, 0xff]), four('mdat')]), movie(h264(), aac()));

    expect(await probe(memory(lies), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });
  });

  it('reads a file from the disk, and says the system\'s player when there is none', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-probe-'));

    try {
      const clip = path.join(folder, 'C0001.MP4');

      await fs.writeFile(clip, file(ftyp(), mdat(10), movie(h264(), aac())));

      expect(await playbackOf(clip, 'mp4')).toMatchObject({ how: 'window' });
      expect(await playbackOf(path.join(folder, 'gone.mp4'), 'mp4')).toMatchObject({ how: 'system', reason: 'unreadable' });

      const reader = await readerOf(clip);

      expect((await reader.read(4, 4)).toString('latin1')).toBe('ftyp');
      expect((await reader.read(reader.size - 1, 100)).length).toBe(1);
      await reader.close();
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  });

  it('the tracks as they are written in a movie header', () => {
    expect(tracksOf(movie(h264(), aac(), track('text', 'tx3g')).subarray(8))).toEqual([
      { handler: 'vide', format: 'avc1' },
      { handler: 'soun', format: 'mp4a' },
      { handler: 'text', format: 'tx3g' },
    ]);
  });
});

/** What ffmpeg makes, when it is on this machine: the files a card really holds */
const hasFfmpeg = await run('ffmpeg', ['-version']).then(() => true).catch(() => false);

describe.skipIf(!hasFfmpeg)('clips that ffmpeg made', () => {
  let folder = '';

  beforeAll(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-probe-real-'));
    const at = (name: string) => path.join(folder, name);
    const src = ['-f', 'lavfi', '-i', 'testsrc=size=128x96:rate=12', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1'];
    const quiet = ['-v', 'error', '-y'];

    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('h264.mp4')]);
    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', at('h264-fast.mp4')]);
    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('hevc.mp4')]);
    await run('ffmpeg', [...quiet, '-f', 'lavfi', '-i', 'testsrc=size=128x96:rate=12', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', at('prores.mov')]);
    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mpegts', at('clip.mts')]);
    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libvpx-vp9', '-c:a', 'libopus', at('clip.webm')]);
    await run('ffmpeg', [...quiet, ...src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', at('pcm.mov')]);
    await run('ffmpeg', [...quiet, '-f', 'lavfi', '-i', 'testsrc=size=128x96:rate=12', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('silent.mp4')]);
  }, 60_000);

  afterAll(async () => {
    await fs.rm(folder, { recursive: true, force: true });
  });

  it.each([
    ['h264.mp4', 'mp4', { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' }],
    ['h264-fast.mp4', 'mp4', { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' }],
    ['silent.mp4', 'mp4', { how: 'window', container: 'mp4', video: 'avc1', audio: null }],
    ['hevc.mp4', 'mp4', { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' }],
    ['prores.mov', 'mov', { how: 'system', container: 'mov', video: 'apch', audio: null, reason: 'video' }],
    ['pcm.mov', 'mov', { how: 'system', container: 'mov', video: 'avc1', audio: 'sowt', reason: 'audio' }],
    ['clip.mts', 'mts', { how: 'system', container: 'ts', video: null, audio: null, reason: 'container' }],
    ['clip.webm', 'webm', { how: 'system', container: 'mkv', video: null, audio: null, reason: 'container' }],
  ])('%s', async (name, extension, expected) => {
    expect(await playbackOf(path.join(folder, name), extension)).toEqual(expected);
  });
});
