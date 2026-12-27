import { promises as fs } from 'fs';

// Which player a clip plays in (04, section 7.3): the window's own when the file is H.264 or VP9
// in MP4 or MOV with AAC or Opus sound; the system's player for anything else (HEVC, ProRes, MXF,
// XAVC, the MPEG-TS of AVCHD). It is found by reading the file's own headers: no probe ships with
// the agent, and the headers say what a file is. The window's player says so itself if a file it
// was given cannot play, and the screen offers the system's player then.

export type Playback =
  | { how: 'window'; container: 'mp4' | 'mov'; video: string; audio: string | null }
  | { how: 'system'; container: string | null; video: string | null; audio: string | null; reason: Reason };

export type Track = { handler: string; format: string };

type Reason = 'video' | 'audio' | 'container' | 'unreadable';

/** The bytes of a file, by place: what a probe needs of a file, and what a test can stand in for */
export type Reader = { size: number; read(offset: number, length: number): Promise<Buffer> };

/** A moov larger than this is not read whole: a file that got here plays in the system's player */
const MOOV_MAX = 64 * 1024 * 1024;

const WINDOW_VIDEO = new Set(['avc1', 'avc3', 'vp08', 'vp09']);
const WINDOW_AUDIO = new Set(['mp4a', 'Opus', 'opus']);

type Box = { type: string; /** Where the box's own content begins, after its header */ body: number; end: number };

/** The box that begins at `at`, or null when the bytes there do not make one. A size of 0 runs to `limit`. */
function boxAt(bytes: Buffer, at: number, limit: number): Box | null {
  if (at < 0 || at + 8 > bytes.length || at + 8 > limit) return null;

  const type = bytes.toString('latin1', at + 4, at + 8);
  let size = bytes.readUInt32BE(at);
  let body = at + 8;

  if (size === 1) {
    if (at + 16 > bytes.length) return null;

    const large = bytes.readBigUInt64BE(at + 8);

    if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;

    size = Number(large);
    body = at + 16;
  } else if (size === 0) {
    size = limit - at;
  }

  if (size < body - at || at + size > limit) return null;

  return { type, body, end: at + size };
}

/** The boxes inside one box, in order; the first that does not make sense ends the list */
function inside(bytes: Buffer, parent: Box): Box[] {
  const found: Box[] = [];
  let at = parent.body;

  while (at + 8 <= parent.end) {
    const box = boxAt(bytes, at, parent.end);

    if (!box) break;

    found.push(box);
    at = box.end;
  }

  return found;
}

/** The tracks of a movie header, given the header's own content (past its box): what each track is (video or sound) and in what format */
export function tracksOf(moov: Buffer): Track[] {
  const tracks: Track[] = [];

  for (const trak of inside(moov, { type: 'moov', body: 0, end: moov.length })) {
    if (trak.type !== 'trak') continue;

    let handler = '';
    let format = '';

    for (const mdia of inside(moov, trak)) {
      for (const part of inside(moov, mdia)) {
        if (part.type === 'hdlr' && part.body + 12 <= part.end) handler = moov.toString('latin1', part.body + 8, part.body + 12);
        if (part.type === 'minf') {
          // The sample table holds the description of the samples: version and flags, the count of
          // entries, then each entry, whose first eight bytes are its size and its format
          for (const stbl of inside(moov, part)) {
            for (const stsd of inside(moov, stbl)) {
              if (stsd.type === 'stsd' && stsd.body + 16 <= stsd.end) format = moov.toString('latin1', stsd.body + 12, stsd.body + 16);
            }
          }
        }
      }
    }

    tracks.push({ handler, format });
  }

  return tracks;
}

/** What the tracks say about the player, for a file whose container the window can open */
export function choose(container: 'mp4' | 'mov', tracks: Track[]): Playback {
  const video = tracks.find((track) => track.handler === 'vide') ?? null;
  const audio = tracks.find((track) => track.handler === 'soun') ?? null;
  const formats = { container, video: video?.format ?? null, audio: audio?.format ?? null };

  if (!video) return { how: 'system', ...formats, reason: 'unreadable' };
  if (!WINDOW_VIDEO.has(video.format)) return { how: 'system', ...formats, reason: 'video' };
  if (audio && !WINDOW_AUDIO.has(audio.format)) return { how: 'system', ...formats, reason: 'audio' };

  return { how: 'window', container, video: video.format, audio: audio?.format ?? null };
}

/** What kind of file the first bytes say it is, when not the MP4 family */
function otherContainer(head: Buffer): string | null {
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'mkv';
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'AVI ') return 'avi';
  if (head.length >= 4 && head[0] === 0x06 && head[1] === 0x0e && head[2] === 0x2b && head[3] === 0x34) return 'mxf';
  // The packets of a transport stream begin with 0x47 every 188 bytes
  if (head.length >= 189 && head[0] === 0x47 && head[188] === 0x47) return 'ts';

  return null;
}

/** Whether the bytes at an offset say a box of the MP4 family begins there (its type is four letters, a digit or a space) */
const looksLikeBoxType = (type: string): boolean => /^[A-Za-z0-9 ?]{4}$/.test(type);

/**
 * Reads a file's headers and says which player it plays in. Never throws: a file that cannot be
 * read plays in the system's player.
 */
export async function probe(reader: Reader, extension: string): Promise<Playback> {
  const container: 'mp4' | 'mov' = extension.replace(/^\.+/, '').toLowerCase() === 'mov' ? 'mov' : 'mp4';
  const giveUp = (reason: Reason): Playback => ({ how: 'system', container, video: null, audio: null, reason });

  try {
    const head = await reader.read(0, 192);

    if (head.length < 12) return giveUp('unreadable');

    const other = otherContainer(head);

    if (other) return { how: 'system', container: other, video: null, audio: null, reason: 'container' };

    // The MP4 family: boxes from the first byte, each named. A file that does not begin with one is another kind of file.
    let at = 0;
    let seen = 0;

    while (at + 8 <= reader.size && seen < 4096) {
      const header = await reader.read(at, 16);

      if (header.length < 8) break;

      const size = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);

      if (!looksLikeBoxType(type)) return giveUp('container');

      let length = size;
      let body = 8;

      if (size === 1) {
        if (header.length < 16) break;

        length = Number(header.readBigUInt64BE(8));
        body = 16;
      } else if (size === 0) {
        length = reader.size - at;
      }

      if (length < body || at + length > reader.size) return giveUp('unreadable');

      if (type === 'moov') {
        if (length - body > MOOV_MAX) return giveUp('unreadable');

        const bytes = await reader.read(at + body, length - body);

        return choose(container, tracksOf(bytes));
      }

      at += length;
      seen += 1;
    }

    // No movie header found: nothing says what the file holds
    return giveUp('unreadable');
  } catch {
    return giveUp('unreadable');
  }
}

/** The bytes of a file on this computer */
export async function readerOf(path: string): Promise<Reader & { close(): Promise<void> }> {
  const handle = await fs.open(path, 'r');

  try {
    const { size } = await handle.stat();

    return {
      size,
      read: async (offset: number, length: number) => {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);

        return buffer.subarray(0, bytesRead);
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();

    throw error;
  }
}

/** Reads a file's headers from this computer and says which player it plays in; the system's player when it cannot be read. */
export async function playbackOf(path: string, extension: string): Promise<Playback> {
  try {
    const reader = await readerOf(path);

    try {
      return await probe(reader, extension);
    } finally {
      await reader.close();
    }
  } catch {
    return { how: 'system', container: null, video: null, audio: null, reason: 'unreadable' };
  }
}
