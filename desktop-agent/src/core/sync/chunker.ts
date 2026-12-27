import { promises as fs } from 'fs';

// Reading a copy in pieces for the upload (04, section 8; 03, section 6). Each piece is exactly
// as long as it was asked to be, or the reading says so: the server measures what arrived, and
// an offset is only right when every byte before it was sent.

/** How many pieces a file of `sizeBytes` is sent in; an empty file is one piece of nothing. */
export function chunkCount(sizeBytes: number, chunkBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / chunkBytes));
}

/** The length of the piece at `offset`: the last one is what is left. */
export function chunkLength(sizeBytes: number, offset: number, chunkBytes: number): number {
  return Math.min(chunkBytes, sizeBytes - offset);
}

/** The size of a file on this computer. */
export async function fileBytes(path: string): Promise<number> {
  const found = await fs.stat(path);

  if (!found.isFile()) throw new Error(`There is no file at ${path}.`);

  return found.size;
}

/**
 * The `length` bytes of a file from `offset`. The file may be shorter than the registry says
 * (a copy that was cut short): then fewer bytes are read and the answer says how many, so that
 * the caller can see the file changed since the copy.
 */
export async function readChunk(path: string, offset: number, length: number): Promise<Buffer> {
  const handle = await fs.open(path, 'r');

  try {
    const buffer = Buffer.alloc(length);
    let read = 0;

    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, offset + read);

      if (bytesRead === 0) break;

      read += bytesRead;
    }

    return read === length ? buffer : buffer.subarray(0, read);
  } finally {
    await handle.close();
  }
}
