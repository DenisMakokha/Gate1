import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClipRegistry, type HeldClip } from '../../ingest/registry';
import { Uploads } from '../resume';
import { TokenBucket } from '../throttle';
import { UploadQueue, policyOf, type ServerWord, type UploadApi, type UploadPolicy } from '../uploadQueue';

// The queue of clips going to the server (04, section 8), against a server that keeps its own
// count of the bytes it has, as the real one does, and can be made to answer as 03, section 6,
// says at any step. The pieces are 1000 bytes so that a clip is a few of them.

const CHUNK = 1000;
const POLICY: UploadPolicy = { chunk_bytes: CHUNK, per_editor_mb_s: 0, parallel_per_editor: 2 };

/** What the server answers a call it refuses with */
const refuses = (status: number, body: Record<string, unknown>) => Object.assign(new Error(`refused ${status}`), { response: { status, data: body } });
const offline = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

type Fault = { call: 'init' | 'chunk' | 'complete'; mediaId: string; nth?: number; answer: () => never | Record<string, unknown> };

/** A server that counts what arrived, clip by clip, and can be told to misbehave once at a step */
function server() {
  const offsets = new Map<string, number>();
  const tokens = new Map<string, string>();
  const stored = new Set<string>();
  const calls: Array<{ call: string; mediaId: string; args: Record<string, unknown> }> = [];
  const faults: Fault[] = [];
  let waiting: Record<string, number> | null = null;

  const failing = (call: Fault['call'], mediaId: string): Record<string, unknown> | undefined => {
    const at = faults.findIndex((fault) => fault.call === call && fault.mediaId === mediaId && (fault.nth ?? 1) === calls.filter((here) => here.call === call && here.mediaId === mediaId).length);

    if (at < 0) return undefined;

    const answer = faults.splice(at, 1)[0].answer();

    if (answer instanceof Error) throw answer;

    return answer;
  };

  const api: UploadApi = {
    init: async (mediaId, payload) => {
      calls.push({ call: 'init', mediaId, args: payload });

      const fault = failing('init', mediaId);

      if (fault) return fault;
      if (stored.has(mediaId)) return { media_id: mediaId, duplicate_of: null, storage_state: 'stored' };

      const token = `token-${mediaId}-${calls.filter((here) => here.call === 'init' && here.mediaId === mediaId).length}`;

      tokens.set(mediaId, token);

      return { media_id: mediaId, upload_id: 7, token, offset: offsets.get(mediaId) ?? 0, chunk_bytes: CHUNK, waiting };
    },
    chunk: async (mediaId, payload) => {
      calls.push({ call: 'chunk', mediaId, args: { offset: payload.offset, length: payload.body.length, token: payload.token } });

      const fault = failing('chunk', mediaId);

      if (fault) return fault;
      if (tokens.get(mediaId) !== payload.token) throw refuses(403, { error: 'upload_token_rejected' });

      const have = offsets.get(mediaId) ?? 0;

      if (payload.offset !== have) throw refuses(409, { error: 'offset_mismatch', offset: have });

      offsets.set(mediaId, have + payload.body.length);

      return { offset: have + payload.body.length };
    },
    complete: async (mediaId, payload) => {
      calls.push({ call: 'complete', mediaId, args: payload });

      const fault = failing('complete', mediaId);

      if (fault) return fault;
      if (tokens.get(mediaId) !== payload.token) throw refuses(403, { error: 'upload_token_rejected' });

      stored.add(mediaId);

      return { media_id: mediaId, duplicate_of: null, storage_state: 'stored' };
    },
    cancel: async (mediaId) => { calls.push({ call: 'cancel', mediaId, args: {} }); return {}; },
  };

  return { api, calls, faults, offsets, stored, setWaiting: (value: Record<string, number> | null) => { waiting = value; } };
}

const folders: string[] = [];
const queues: UploadQueue[] = [];

async function place(...sizes: number[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-queue-'));

  folders.push(folder);

  for (const [at, size] of sizes.entries()) await fs.writeFile(path.join(folder, `C000${at + 1}.MP4`), Buffer.alloc(size, at + 1));

  return folder;
}

afterEach(async () => {
  for (const queue of queues.splice(0)) queue.stop();
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

function held(folder: string, at: number, size: number, renamedAt: string, over: Partial<HeldClip> = {}): HeldClip {
  return {
    mediaId: `MED-${at}`, cardId: 31, cardLabel: 'SD-014', volumeId: 'VOL-1', eventCode: 'NAIROBI', path: `DCIM/100MEDIA/C000${at}.MP4`, name: `C000${at}.MP4`,
    size, mtime: 1_700_000_000, localPath: path.join(folder, `C000${at}.MP4`), sha256: String(at).repeat(64), sidecars: [], copiedAtIso: '2026-12-28T09:00:00.000Z',
    tag: { status: 'tagged', revision: 2, displayFilename: `MARY_${at}__C000${at}.mp4`, reported: true, atIso: renamedAt }, ...over,
  };
}

const queued = (at: number): ServerWord => ({ mediaId: `MED-${at}`, status: 'tagged', storageState: 'queued' });

async function setup(folder: string, clips: HeldClip[], api: UploadApi, extra: { online?: () => boolean; copy?: () => { underWay: boolean; hardDisk: boolean }; sleep?: (ms: number) => Promise<void> } = {}) {
  const registry = new ClipRegistry(path.join(folder, 'clips.json'));

  await registry.load();

  for (const clip of clips) await registry.put(clip);

  const sleeps: number[] = [];
  const changes: Array<string> = [];
  const queue = new UploadQueue({
    api, registry, uploads: new Uploads(path.join(folder, 'sync-uploads.json')), policy: () => POLICY,
    online: extra.online ?? (() => true), copy: extra.copy ?? (() => ({ underWay: false, hardDisk: false })), now: () => 't', sleep: extra.sleep ?? (async (ms) => { sleeps.push(ms); }),
  });

  queues.push(queue);

  queue.on('change', (view) => { for (const clip of view.clips) changes.push(`${clip.mediaId}:${clip.state}${clip.position !== null ? `#${clip.position}` : ''}`); });
  await queue.load();

  return { queue, registry, sleeps, changes, uploads: new Uploads(path.join(folder, 'sync-uploads.json')) };
}

describe('the queue of clips going to the server', () => {
  it('sends the renamed clips in pieces, the oldest renamed first, and each is stored', async () => {
    const folder = await place(2500, 1500);
    const { api, calls } = server();
    const { queue } = await setup(folder, [held(folder, 2, 1500, '2026-12-28T10:00:00.000Z'), held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1), queued(2)]);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'init').map((call) => call.mediaId)).toEqual(['MED-1', 'MED-2']);
    expect(calls.filter((call) => call.call === 'chunk' && call.mediaId === 'MED-1').map((call) => call.args.offset)).toEqual([0, 1000, 2000]);
    expect(calls.filter((call) => call.call === 'chunk' && call.mediaId === 'MED-2').map((call) => [call.args.offset, call.args.length])).toEqual([[0, 1000], [1000, 500]]);
    expect(calls.find((call) => call.call === 'init' && call.mediaId === 'MED-1')!.args).toEqual({ size_bytes: 2500, sha256: '1'.repeat(64) });

    const view = queue.view();

    expect(view.counting).toEqual({ queued: 0, uploading: 0, stored: 2, failed: 0, waiting: 0, skipped: 0 });
    expect(view.clips.map((clip) => [clip.mediaId, clip.name, clip.percent, clip.state])).toEqual([['MED-1', 'MARY_1__C0001.mp4', 100, 'stored'], ['MED-2', 'MARY_2__C0002.mp4', 100, 'stored']]);
  });

  it('after a restart, an upload continues from the bytes the server has, and no byte is sent twice', async () => {
    const folder = await place(2500);
    const { api, calls, offsets } = server();
    const first = await setup(folder, [held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api, { online: () => calls.filter((call) => call.call === 'chunk').length < 2 });

    await first.queue.rebuild([queued(1)]);
    await first.queue.idle();

    expect(first.queue.view().clips[0]).toMatchObject({ state: 'waiting', offset: 2000, percent: 80 });
    expect(offsets.get('MED-1')).toBe(2000);

    // A run again: the registry and the kept uploads are read, and the server's offset is taken
    const again = await setup(folder, [], api);

    await again.queue.rebuild([queued(1)]);
    await again.queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 2000]);
    expect(again.queue.view().clips[0].state).toBe('stored');
    expect(await (await again.uploads.get('MED-1'))!.state).toBe('stored');
  });

  it('the server having fewer bytes than were thought, the upload goes back to where it is', async () => {
    const folder = await place(2500);
    const { api, calls, offsets, faults } = server();

    offsets.set('MED-1', 0);
    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 2, answer: () => { offsets.set('MED-1', 500); return refuses(409, { error: 'offset_mismatch', offset: 500 }); } });
    const { queue } = await setup(folder, [held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 500, 1500]);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('a busy server gives a place in its queue and a time; the clip waits there and goes on', async () => {
    const folder = await place(1500);
    const { api, faults } = server();

    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 1, answer: () => refuses(429, { error: 'upload_busy', reason: 'no_slot', retry_after: 5, queue_position: 3 }) });
    const { queue, sleeps, changes } = await setup(folder, [held(folder, 1, 1500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(changes).toContain('MED-1:waiting#3');
    expect(sleeps).toEqual([5000]);
    expect(queue.view().clips[0]).toMatchObject({ state: 'stored', position: null });
  });

  it('a file that does not hash is failed with the server’s word, and Retry sends it again from zero', async () => {
    const folder = await place(1500);
    const { api, calls, offsets, faults } = server();

    faults.push({ call: 'complete', mediaId: 'MED-1', nth: 1, answer: () => { offsets.set('MED-1', 0); return refuses(422, { error: 'hash_mismatch' }); } });
    const { queue } = await setup(folder, [held(folder, 1, 1500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'failed', error: 'hash_mismatch' });
    expect(await queue.retry('MED-404')).toBe(false);

    expect(await queue.retry('MED-1')).toBe(true);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 0, 1000]);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('a token the server will not take has the clip asked for again, and it continues from where the server is', async () => {
    const folder = await place(2500);
    const { api, calls, faults } = server();

    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 2, answer: () => refuses(403, { error: 'upload_token_rejected' }) });
    const { queue } = await setup(folder, [held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 1000, 2000]);
    expect(calls.filter((call) => call.call === 'init')).toHaveLength(2);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('a token the server will not take, time after time: the clip is asked for once each time the queue is woken, not over and over', async () => {
    const folder = await place(1500);
    const { api, calls, faults } = server();

    for (const nth of [1, 2]) faults.push({ call: 'chunk', mediaId: 'MED-1', nth, answer: () => refuses(403, { error: 'upload_token_rejected' }) });
    const { queue } = await setup(folder, [held(folder, 1, 1500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    // The pass moved nothing, so the clip waits; nothing asks again until the queue is woken
    expect(queue.view().clips[0]).toMatchObject({ state: 'waiting', error: null });
    expect(calls.map((call) => call.call)).toEqual(['init', 'chunk']);

    queue.kick();
    await queue.idle();

    expect(calls.map((call) => call.call)).toEqual(['init', 'chunk', 'init', 'chunk']);
    expect(queue.view().clips[0].state).toBe('waiting');
  });

  it('a lost connection waits for the server; nothing is tried while it is away, and the clip goes on when it is back', async () => {
    const folder = await place(2500);
    const { api, calls, faults } = server();
    let online = true;

    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 3, answer: () => { online = false; return offline(); } });
    const { queue } = await setup(folder, [held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api, { online: () => online });

    await queue.rebuild([queued(1)]);
    await queue.idle();
    queue.kick();
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'waiting', offset: 2000 });
    expect(calls.filter((call) => call.call === 'chunk')).toHaveLength(3);

    online = true;
    queue.kick();
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 2000, 2000]);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('paused by the person: nothing starts; what is under way stops after its piece and goes on from there', async () => {
    const folder = await place(2500);
    const { api, calls } = server();
    const { queue } = await setup(folder, [held(folder, 1, 2500, '2026-12-28T09:00:00.000Z')], api);

    queue.pause();
    expect(queue.view().paused).toBe(true);

    await queue.rebuild([queued(1)]);
    await queue.idle();
    expect(calls).toHaveLength(0);

    queue.resume();
    await queue.idle();

    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('pausing while the clip waits for a slot: the server is not asked again until the person says go on', async () => {
    const folder = await place(1000);
    const { api, calls, setWaiting } = server();
    let queue!: UploadQueue;
    let pauseWhenWaiting = true;

    setWaiting({ queue_position: 2, retry_after: 1 });
    const made = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api, { sleep: async () => { if (pauseWhenWaiting) queue.pause(); } });

    queue = made.queue;

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view()).toMatchObject({ paused: true, clips: [{ state: 'queued', position: null }] });
    expect(calls.map((call) => call.call)).toEqual(['init']);

    setWaiting(null);
    pauseWhenWaiting = false;
    queue.resume();
    await queue.idle();

    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('the server not having the end of the file: the clip is asked for again and goes on from where the server is', async () => {
    const folder = await place(1500);
    const { api, calls, offsets, faults } = server();

    faults.push({ call: 'complete', mediaId: 'MED-1', nth: 1, answer: () => { offsets.set('MED-1', 1000); return refuses(422, { error: 'upload_incomplete', offset: 1000, total_bytes: 1500 }); } });
    const { queue } = await setup(folder, [held(folder, 1, 1500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 1000]);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('the server holding another size for the file: the clip is failed, and Retry sends it again from zero', async () => {
    const folder = await place(1500);
    const { api, calls, faults, offsets } = server();

    faults.push({ call: 'complete', mediaId: 'MED-1', nth: 1, answer: () => { offsets.set('MED-1', 0); return refuses(422, { error: 'upload_incomplete', offset: 1500, total_bytes: 2600 }); } });
    const { queue } = await setup(folder, [held(folder, 1, 1500, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'failed', error: 'file_changed', percent: 100 });

    expect(await queue.retry('MED-1')).toBe(true);
    await queue.idle();

    expect(calls.filter((call) => call.call === 'chunk').map((call) => call.args.offset)).toEqual([0, 1000, 0, 1000]);
    expect(queue.view().clips[0]).toMatchObject({ state: 'stored', error: null });
  });

  it('a copy that is not on the computer any more is failed, and nothing is sent', async () => {
    const folder = await place(1000);
    const { api, calls } = server();
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await fs.rm(path.join(folder, 'C0001.MP4'));
    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'failed', error: 'copy_missing' });
    expect(calls.map((call) => call.call)).toEqual(['init']);
  });

  it('stopping the app cuts a wait for the server’s word: the clip stands queued at the offset it had', async () => {
    const folder = await place(1000);
    const { api, calls, setWaiting } = server();

    setWaiting({ queue_position: 6, retry_after: 120 });
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api, { sleep: () => new Promise(() => {}) });

    await queue.rebuild([queued(1)]);
    queue.stop();
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'queued', offset: 0, position: null });
    expect(calls.map((call) => call.call)).toEqual(['init']);
  });

  it('the server’s list rules the queue: what it has is stored, what it no longer queues or never knew goes for nothing', async () => {
    const folder = await place(1000, 1000, 1000, 1000);
    const { api, calls } = server();
    const { queue } = await setup(folder, [
      held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'),
      held(folder, 2, 1000, '2026-12-28T09:01:00.000Z'),
      held(folder, 3, 1000, '2026-12-28T09:02:00.000Z'),
      held(folder, 4, 1000, '2026-12-28T09:03:00.000Z', { tag: { status: 'tagged', revision: 2, displayFilename: 'MARY_4__C0004.mp4', reported: false, atIso: '2026-12-28T09:03:00.000Z' } }),
    ], api);

    await queue.rebuild([
      { mediaId: 'MED-1', status: 'tagged', storageState: 'stored' },
      { mediaId: 'MED-2', status: 'discarded', storageState: 'skipped' },
      queued(3),
      queued(4),
    ]);
    await queue.idle();

    expect(queue.view().counting).toEqual({ queued: 0, uploading: 0, stored: 1, failed: 0, waiting: 0, skipped: 0 });
    expect(calls.map((call) => call.mediaId)).toEqual(['MED-3', 'MED-3', 'MED-3']);
    expect(queue.view().clips.map((clip) => clip.mediaId)).toEqual(['MED-3']);
  });

  it('a clip an administrator kept without a name goes up as it is, by the camera’s name for the file, on the server’s word', async () => {
    const folder = await place(1000, 1000);
    const { api, calls } = server();
    // This computer keeps no save for the first, and was told of the second: the server's list says of both
    const { queue } = await setup(folder, [
      held(folder, 1, 1000, '2026-12-28T09:00:00.000Z', { tag: undefined }),
      held(folder, 2, 1000, '2026-12-28T09:01:00.000Z', { tag: { status: 'untagged', revision: 1, atIso: 't0' } }),
    ], api);

    await queue.rebuild([{ mediaId: 'MED-1', status: 'untagged', storageState: 'queued' }, { mediaId: 'MED-2', status: 'untagged', storageState: 'queued' }], 'NAIROBI');
    await queue.idle();

    expect(queue.view().clips.map((clip) => [clip.mediaId, clip.name, clip.clipTag, clip.kept, clip.state])).toEqual([
      ['MED-1', 'C0001.MP4', 'C0001.MP4', true, 'stored'],
      ['MED-2', 'C0002.MP4', 'C0002.MP4', true, 'stored'],
    ]);
    expect(calls.filter((call) => call.call === 'complete').map((call) => call.mediaId)).toEqual(['MED-1', 'MED-2']);

    // While the server is away, the registry's word of a kept clip stands, as a named clip's does; of a clip it was never told of, nothing does
    const other = await place(1000, 1000);
    const away = await setup(other, [held(other, 1, 1000, '2026-12-28T09:00:00.000Z', { tag: { status: 'untagged', revision: 1, atIso: 't0' } }), held(other, 2, 1000, '2026-12-28T09:01:00.000Z', { tag: undefined })], api);

    await away.queue.rebuild(null);

    expect(away.queue.view().clips.map((clip) => [clip.mediaId, clip.kept])).toEqual([['MED-1', true]]);

    // Set aside since, on the server already, or still waiting for a name: nothing goes
    const third = await place(1000, 1000, 1000);
    const since = await setup(third, [1, 2, 3].map((at) => held(third, at, 1000, `2026-12-28T09:0${at}:00.000Z`, { tag: undefined })), api);
    const before = calls.length;

    await since.queue.rebuild([
      { mediaId: 'MED-1', status: 'discarded', storageState: 'skipped' },
      { mediaId: 'MED-2', status: 'untagged', storageState: 'stored' },
      { mediaId: 'MED-3', status: 'undecided', storageState: 'not_queued' },
    ], 'NAIROBI');
    await since.queue.idle();

    expect(since.queue.view().clips).toEqual([]);
    expect(since.queue.stateOf('MED-2')).toBe('stored');
    expect(calls).toHaveLength(before);
  });

  it('the server queueing again a clip this computer thought stored or skipped: it goes again from here', async () => {
    const folder = await place(1000, 1000);
    const { api, calls, faults } = server();

    faults.push({ call: 'init', mediaId: 'MED-1', answer: () => refuses(409, { error: 'clip_discarded' }) });
    const first = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'), held(folder, 2, 1000, '2026-12-28T09:01:00.000Z')], api);

    await first.queue.rebuild([queued(1), queued(2)]);
    await first.queue.idle();
    expect(first.queue.view().clips.map((clip) => clip.state)).toEqual(['skipped', 'stored']);

    const again = await setup(folder, [], api);
    const before = calls.length;

    await again.queue.rebuild([queued(1), queued(2)]);
    await again.queue.idle();

    expect(again.queue.view().clips.map((clip) => [clip.mediaId, clip.state, clip.error])).toEqual([['MED-1', 'stored', null], ['MED-2', 'stored', null]]);
    // Both go at once (two slots), each in its order
    expect(calls.slice(before).filter((call) => call.mediaId === 'MED-1').map((call) => call.call)).toEqual(['init', 'chunk', 'complete']);
    expect(calls.slice(before).filter((call) => call.mediaId === 'MED-2').map((call) => call.call)).toEqual(['init']);
  });

  it('the server’s list is of the meeting in progress: a clip of another meeting is not in it, and still goes up', async () => {
    const folder = await place(1000, 1000);
    const { api, calls } = server();
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'), held(folder, 2, 1000, '2026-12-28T09:01:00.000Z', { eventCode: 'MOMBASA' })], api);

    await queue.rebuild([queued(1)], 'NAIROBI');
    await queue.idle();

    expect(queue.view().clips.map((clip) => clip.mediaId)).toEqual(['MED-1', 'MED-2']);
    expect(calls.filter((call) => call.call === 'complete').map((call) => call.mediaId).sort()).toEqual(['MED-1', 'MED-2']);

    // In the list of its own meeting, a clip the server does not know goes for nothing
    const other = await place(1000);
    const second = await setup(other, [held(other, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await second.queue.rebuild([], 'NAIROBI');

    expect(second.queue.view().clips).toEqual([]);
  });

  it('a sign-in that ran out has the clip wait, with no failure shown, and go on when the queue is next woken', async () => {
    const folder = await place(1000);
    const { api, calls, faults } = server();

    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 1, answer: () => refuses(401, { error: 'token_unusable' }) });
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'waiting', error: null });
    expect(calls.map((call) => call.call)).toEqual(['init', 'chunk']);

    queue.kick();
    await queue.idle();

    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('a clip the server no longer has is not going, with that said', async () => {
    const folder = await place(1000);
    const { api, faults } = server();

    faults.push({ call: 'init', mediaId: 'MED-1', answer: () => refuses(404, { message: 'No query results for model [Media]' }) });
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips[0]).toMatchObject({ state: 'skipped', error: 'unknown_clip' });
  });

  it('a failure on the server’s own side: asked again after its word, as a busy server is', async () => {
    const folder = await place(1000);
    const { api, calls, faults } = server();

    faults.push({ call: 'chunk', mediaId: 'MED-1', nth: 1, answer: () => refuses(502, { message: 'Bad gateway' }) });
    const { queue, sleeps } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(sleeps).toEqual([30_000]);
    expect(calls.filter((call) => call.call === 'chunk')).toHaveLength(2);
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('the view says whether the server can be reached and whether a copy is under way', async () => {
    const folder = await place(1000);
    const { api } = server();
    let copy = { underWay: false, hardDisk: false };
    const { queue } = await setup(folder, [], api, { online: () => false, copy: () => copy });

    await queue.rebuild(null);
    expect(queue.view()).toMatchObject({ online: false, copy: { underWay: false, hardDisk: false } });

    copy = { underWay: true, hardDisk: true };
    expect(queue.view().copy).toEqual({ underWay: true, hardDisk: true });
  });

  it('a copy the person deleted from the computer goes for nothing, whatever the server’s list says of it', async () => {
    const folder = await place(1000);
    const { api, calls } = server();
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z', { deletedByUserAtIso: '2026-12-28T10:00:00.000Z', deletionTold: true })], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('while the server is away the queue is the registry’s word, and the server says at the first ask what it has', async () => {
    const folder = await place(1000, 1000);
    const { api, stored } = server();

    stored.add('MED-1');
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'), held(folder, 2, 1000, '2026-12-28T09:01:00.000Z')], api);

    await queue.rebuild(null);

    expect(queue.view().clips.map((clip) => clip.mediaId)).toEqual(['MED-1', 'MED-2']);
    await queue.idle();

    expect(queue.view().clips.map((clip) => clip.state)).toEqual(['stored', 'stored']);
  });

  it('a clip the server will not take (set aside from another computer, or another’s) is skipped with its word', async () => {
    const folder = await place(1000, 1000);
    const { api, faults } = server();

    faults.push({ call: 'init', mediaId: 'MED-1', answer: () => refuses(409, { error: 'clip_discarded' }) });
    faults.push({ call: 'init', mediaId: 'MED-2', answer: () => refuses(403, { error: 'not_your_clip' }) });
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'), held(folder, 2, 1000, '2026-12-28T09:01:00.000Z')], api);

    await queue.rebuild([queued(1), queued(2)]);
    await queue.idle();

    expect(queue.view().clips.map((clip) => [clip.state, clip.error])).toEqual([['skipped', 'clip_discarded'], ['skipped', 'not_your_clip']]);
    expect(queue.view().counting.skipped).toBe(2);
  });

  it('a clip removed from the server by a removal request (6.5) is skipped with the server’s word, and never asked for again from here', async () => {
    const folder = await place(1000, 1000);
    const { api, faults } = server();

    faults.push({ call: 'init', mediaId: 'MED-1', answer: () => refuses(409, { error: 'clip_removed' }) });
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], api);

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(queue.view().clips.map((clip) => [clip.state, clip.error])).toEqual([['skipped', 'clip_removed']]);
    expect(queue.view().counting.skipped).toBe(1);
  });

  it('a copy under way: one upload at a time; on a computer whose folder is a hard disk, nothing until the copy ends', async () => {
    const folder = await place(1000, 1000);
    const { api, calls } = server();
    let copy = { underWay: true, hardDisk: false };
    const { queue } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z'), held(folder, 2, 1000, '2026-12-28T09:01:00.000Z')], api, { copy: () => copy });

    await queue.rebuild([queued(1), queued(2)]);
    await queue.idle();

    // One at a time: the second is asked for only once the first is stored
    expect(calls.map((call) => `${call.call}:${call.mediaId}`)).toEqual(['init:MED-1', 'chunk:MED-1', 'complete:MED-1', 'init:MED-2', 'chunk:MED-2', 'complete:MED-2']);

    copy = { underWay: true, hardDisk: true };
    await queue.retry('MED-1');
    await queue.idle();
    expect(queue.view().clips[0].state).toBe('queued');

    copy = { underWay: false, hardDisk: true };
    queue.kick();
    await queue.idle();
    expect(queue.view().clips[0].state).toBe('stored');
  });

  it('waits for a slot when the server says so, and asks again after its word', async () => {
    const folder = await place(1000);
    const { api, calls, setWaiting } = server();
    let askings = 0;

    setWaiting({ queue_position: 4, retry_after: 2 });
    const { queue, sleeps, changes } = await setup(folder, [held(folder, 1, 1000, '2026-12-28T09:00:00.000Z')], { ...api, init: async (mediaId, payload) => { askings += 1; if (askings >= 2) setWaiting(null); return api.init(mediaId, payload); } });

    await queue.rebuild([queued(1)]);
    await queue.idle();

    expect(changes).toContain('MED-1:waiting#4');
    expect(sleeps).toEqual([2000]);
    expect(calls.filter((call) => call.call === 'init')).toHaveLength(2);
    expect(queue.view().clips[0].state).toBe('stored');
  });
});

describe('what is kept of the uploads', () => {
  it('is read again after a restart; an upload that was under way stands queued, at the offset it had', async () => {
    const folder = await place();
    const file = path.join(folder, 'sync-uploads.json');
    const uploads = new Uploads(file);

    await uploads.set('MED-1', { state: 'uploading', offset: 500, token: 't' }, 't1');
    await uploads.set('MED-2', { state: 'stored', offset: 100 }, 't1');
    await uploads.set('MED-3', { state: 'nonsense' }, 't1');

    const again = new Uploads(file);

    expect(await again.get('MED-1')).toMatchObject({ state: 'queued', offset: 500, token: 't' });
    expect(await again.get('MED-2')).toMatchObject({ state: 'stored' });
    expect(await again.get('MED-3')).toBeNull();
    expect((await again.all())['MED-1'].offset).toBe(500);

    await again.remove('MED-1');
    expect(await new Uploads(file).get('MED-1')).toBeNull();
  });

  it('a change of state is written at once; where the bytes stand alone waits for it', async () => {
    const folder = await place();
    const uploads = new Uploads(path.join(folder, 'sync-uploads.json'));

    await uploads.set('MED-1', { state: 'uploading', offset: 0, token: 't' }, 't1');
    await uploads.set('MED-1', { offset: 1000 }, 't2', { write: false });
    await uploads.set('MED-1', { offset: 2000 }, 't3', { write: false });

    expect(await uploads.get('MED-1')).toMatchObject({ offset: 2000, updatedAtIso: 't3' });
    expect(await new Uploads(path.join(folder, 'sync-uploads.json')).get('MED-1')).toMatchObject({ state: 'queued', offset: 0 });

    await uploads.set('MED-1', { state: 'stored', offset: 2500 }, 't4');
    expect(await new Uploads(path.join(folder, 'sync-uploads.json')).get('MED-1')).toMatchObject({ state: 'stored', offset: 2500 });
  });

  it('what was kept of a clip on the server, or not going, for thirty days is dropped at a start; what waits or failed stays', async () => {
    const folder = await place();
    const file = path.join(folder, 'sync-uploads.json');
    const now = Date.parse('2027-02-01T10:00:00.000Z');
    const uploads = new Uploads(file, () => now);

    await uploads.set('MED-1', { state: 'stored' }, '2026-12-28T09:00:00.000Z');
    await uploads.set('MED-2', { state: 'skipped', error: 'clip_discarded' }, '2026-12-28T09:00:00.000Z');
    await uploads.set('MED-3', { state: 'stored' }, '2027-01-20T09:00:00.000Z');
    await uploads.set('MED-4', { state: 'failed', error: 'hash_mismatch' }, '2026-12-01T09:00:00.000Z');
    await uploads.set('MED-5', { state: 'queued', offset: 500 }, '2026-12-01T09:00:00.000Z');

    const again = new Uploads(file, () => now);

    await again.load();

    expect(Object.keys(await again.all()).sort()).toEqual(['MED-3', 'MED-4', 'MED-5']);
    expect(Object.keys((await new Uploads(file).all())).sort()).toEqual(['MED-3', 'MED-4', 'MED-5']);
  });
});

describe('the settings as the device is told them', () => {
  it('are read in the queue’s own numbers, with the defaults where the server said nothing; nothing until it said', () => {
    expect(policyOf(undefined)).toBeNull();
    expect(policyOf({})).toEqual({ chunk_bytes: 16 * 1048576, per_editor_mb_s: 60, parallel_per_editor: 2 });
    expect(policyOf({ chunk_bytes: '8388608', per_editor_mb_s: 0, parallel_per_editor: '3' })).toEqual({ chunk_bytes: 8 * 1048576, per_editor_mb_s: 0, parallel_per_editor: 3 });
    expect(policyOf({ chunk_bytes: 'soon', per_editor_mb_s: -5, parallel_per_editor: 0 })).toEqual({ chunk_bytes: 16 * 1048576, per_editor_mb_s: 60, parallel_per_editor: 1 });
  });
});

describe('the share of the link, as the queue uses it', () => {
  it('takes a piece only when the allowance covers it', async () => {
    const bucket = new TokenBucket(100, 100);

    await bucket.take(100);
    expect(bucket.waitingCount).toBe(0);

    const waiting = bucket.take(50);

    expect(bucket.waitingCount).toBe(1);

    // The bucket is never asked for more than it is given; what waits goes when it is let go
    bucket.setRate(0);
    await waiting;
    expect(bucket.waitingCount).toBe(0);
  });
});
