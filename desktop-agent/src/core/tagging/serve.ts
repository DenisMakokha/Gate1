import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { Readable } from 'stream';

// A clip's own bytes, handed to the window's player (04, section 7.3). The window cannot read the
// disk, and should not: it asks for a clip by its id, and only a clip this computer holds is
// found. A player asks for pieces of a file as it plays and seeks, each named by a range of bytes,
// so the range is honoured; without it a video cannot be sought.

/** A request for part of a file: from this byte to that one, both included */
export type ByteRange = { from: number; to: number };

const CHUNK = 1024 * 1024;

const TYPES: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', mts: 'video/mp2t', m2ts: 'video/mp2t', webm: 'video/webm', mkv: 'video/x-matroska' };

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`, as the bytes of a file of `size`; null when the whole file is asked for; 'unsatisfiable' when the range is past the end */
export function rangeOf(header: string | null | undefined, size: number): ByteRange | null | 'unsatisfiable' {
  if (!header) return null;

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());

  if (!match || (match[1] === '' && match[2] === '')) return null;

  if (match[1] === '') {
    // The last n bytes
    const count = Number(match[2]);

    if (count === 0) return 'unsatisfiable';

    return { from: Math.max(0, size - count), to: size - 1 };
  }

  const from = Number(match[1]);

  if (from >= size) return 'unsatisfiable';
  if (match[2] === '') return { from, to: size - 1 };

  return { from, to: Math.min(size - 1, Number(match[2])) };
}

/** What a file is called on the web, by its extension */
export function typeOf(file: string): string {
  return TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * The file as a player's answer: all of it, or the range asked for (206), with the headers a
 * player needs to seek. An empty file answers 200 with nothing; a range past the end answers 416.
 */
export async function fileResponse(file: string, request: { range?: string | null; method?: string }): Promise<Response> {
  let size: number;

  try {
    size = (await fs.stat(file)).size;
  } catch {
    return new Response(null, { status: 404 });
  }

  const type = typeOf(file);
  const common = { 'Accept-Ranges': 'bytes', 'Content-Type': type };

  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { ...common, 'Content-Length': String(size) } });
  }

  const range = rangeOf(request.range, size);

  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...common, 'Content-Range': `bytes */${size}` } });
  }

  if (range === null || range.from === 0 && range.to === size - 1) {
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { status: 200, headers: { ...common, 'Content-Length': String(size) } });
  }

  // A range that ends before the end of the file is read to that byte and no further
  const stream = createReadStream(file, { start: range.from, end: range.to, highWaterMark: CHUNK });

  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 206,
    headers: { ...common, 'Content-Length': String(range.to - range.from + 1), 'Content-Range': `bytes ${range.from}-${range.to}/${size}` },
  });
}
