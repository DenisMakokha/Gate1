import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { fileResponse, rangeOf, typeOf } from '../tagging/serve';
import { WORKSPACES, workspaceBounds } from '../tagging/window';

const folders: string[] = [];

async function file(bytes: number): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-serve-'));

  folders.push(folder);

  const clip = path.join(folder, 'clip.mp4');

  await fs.writeFile(clip, Buffer.from(Array.from({ length: bytes }, (_, at) => at % 251)));

  return clip;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

const body = async (response: Response): Promise<number[]> => [...new Uint8Array(await response.arrayBuffer())];

describe('a player\'s range of a file', () => {
  it('the whole file when none is asked for', () => {
    expect(rangeOf(null, 100)).toBeNull();
    expect(rangeOf('', 100)).toBeNull();
    expect(rangeOf('bytes=', 100)).toBeNull();
  });

  it('from one byte to another, to the end, or the last so many', () => {
    expect(rangeOf('bytes=0-99', 100)).toEqual({ from: 0, to: 99 });
    expect(rangeOf('bytes=10-', 100)).toEqual({ from: 10, to: 99 });
    expect(rangeOf('bytes=-20', 100)).toEqual({ from: 80, to: 99 });
    // A range longer than the file ends at the file's end
    expect(rangeOf('bytes=10-500', 100)).toEqual({ from: 10, to: 99 });
  });

  it('none, when it starts past the end or asks for nothing', () => {
    expect(rangeOf('bytes=100-200', 100)).toBe('unsatisfiable');
    expect(rangeOf('bytes=-0', 100)).toBe('unsatisfiable');
  });
});

describe('a clip handed to the player', () => {
  it('the whole file, with the headers a player seeks by', async () => {
    const clip = await file(3000);
    const response = await fileResponse(clip, {});

    expect(response.status).toBe(200);
    expect(response.headers.get('Accept-Ranges')).toBe('bytes');
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(response.headers.get('Content-Length')).toBe('3000');
    expect(await body(response)).toHaveLength(3000);
  });

  it('the piece asked for, as 206, with no byte more', async () => {
    const clip = await file(3000);
    const response = await fileResponse(clip, { range: 'bytes=1000-1999' });

    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 1000-1999/3000');
    expect(response.headers.get('Content-Length')).toBe('1000');
    expect(await body(response)).toEqual(Array.from({ length: 1000 }, (_, at) => (1000 + at) % 251));
  });

  it('the last part from where a player resumes', async () => {
    const clip = await file(3000);
    const response = await fileResponse(clip, { range: 'bytes=2000-' });

    expect(response.status).toBe(206);
    expect(await body(response)).toHaveLength(1000);
  });

  it('nothing for a range past the end, and 404 for a file that is not there', async () => {
    const clip = await file(3000);

    expect((await fileResponse(clip, { range: 'bytes=3000-' })).status).toBe(416);
    expect((await fileResponse(clip + '.gone', {})).status).toBe(404);
  });

  it('only its length for a HEAD', async () => {
    const clip = await file(3000);
    const response = await fileResponse(clip, { method: 'HEAD' });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Length')).toBe('3000');
    expect(await body(response)).toHaveLength(0);
  });

  it('is called what it is on the web', () => {
    expect(typeOf('C0001.MOV')).toBe('video/quicktime');
    expect(typeOf('clip.MTS')).toBe('video/mp2t');
    expect(typeOf('clip.xyz')).toBe('application/octet-stream');
  });
});

describe('the window\'s two sizes', () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 };

  it('tagging is a larger window that the person can resize, inside the smallest size made for it', () => {
    expect(WORKSPACES.tagging).toMatchObject({ width: 980, height: 660, minWidth: 800, minHeight: 560, resizable: true });
    expect(WORKSPACES.today).toMatchObject({ width: 460, height: 680, resizable: false });
  });

  it('stays where the window was, and is brought inside the screen where its size would run off', () => {
    expect(workspaceBounds('tagging', { x: 100, y: 100, width: 460, height: 680 }, screen)).toEqual({ x: 100, y: 100, width: 980, height: 660 });
    expect(workspaceBounds('tagging', { x: 1100, y: 300, width: 460, height: 680 }, screen)).toEqual({ x: 460, y: 240, width: 980, height: 660 });
    // Back to the small size from the far corner: the corner of the screen, as far as it goes
    expect(workspaceBounds('today', { x: 1200, y: 600, width: 980, height: 660 }, screen)).toEqual({ x: 980, y: 220, width: 460, height: 680 });
  });

  it('is never larger than the screen', () => {
    const small = { x: 0, y: 0, width: 900, height: 500 };

    expect(workspaceBounds('tagging', { x: 0, y: 0, width: 460, height: 680 }, small)).toEqual({ x: 0, y: 0, width: 900, height: 500 });
  });
});
