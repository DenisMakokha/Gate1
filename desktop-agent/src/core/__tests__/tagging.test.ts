import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClipRegistry, type HeldClip } from '../ingest/registry';
import { Drafts } from '../tagging/drafts';
import { renameClip } from '../tagging/rename';
import { Tagging, type ServerClip, type TaggingApi } from '../tagging/queue';
import { defaultForm, type TagValues } from '../tagging/template';

const values: TagValues = { full_name: 'Mary Wanjiku', age: 34, condition: 'asthma', region: 'nairobi', consent_status: 'yes' };
const NAME = 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.mp4';

/** What the server answers a call it refuses with */
const refuses = (status: number, body: Record<string, unknown>) => Object.assign(new Error(`refused ${status}`), { response: { status, data: body } });
const offline = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

const folders: string[] = [];

async function place(...files: string[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gate1-tagging-'));

  folders.push(folder);

  for (const file of files) await fs.writeFile(path.join(folder, file), 'bytes');

  return folder;
}

afterEach(async () => {
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

function held(folder: string, over: Partial<HeldClip> = {}): HeldClip {
  return {
    mediaId: 'MED-7F3A91C2', cardId: 31, cardLabel: 'SD-014', volumeId: 'VOL-1', eventCode: 'NAIROBI', path: 'DCIM/100MEDIA/C0001.MP4', name: 'C0001.MP4',
    size: 1000, mtime: 1_700_000_000, localPath: path.join(folder, 'C0001.MP4'), sha256: 'a'.repeat(64),
    sidecars: [{ path: 'DCIM/100MEDIA/C0001.JPG', localPath: path.join(folder, 'C0001.JPG') }], copiedAtIso: '2026-12-28T09:00:00.000Z', ...over,
  };
}

function told(over: Partial<ServerClip> = {}): ServerClip {
  return {
    media_id: 'MED-7F3A91C2', clip_tag: '7F3A91C2', event: { id: 7, code: 'NAIROBI', name: 'Nairobi 2027' }, card: { id: 31, label: 'SD-014' }, status: 'undecided', revision: 1,
    values: null, display_filename: null, discard: null, ingest_state: 'local_verified', storage_state: 'not_queued', local_path: '/elsewhere/C0001.MP4', size_bytes: 1000,
    sha256: 'a'.repeat(64), original_filename: 'C0001.MP4', copied_at: '2026-12-28T09:00:00.000Z', ...over,
  };
}

/** A server that answers from a script, and keeps what it was asked */
function server(script: { list?: ServerClip[] | Error; tag?: Record<string, unknown> | Error; discard?: Record<string, unknown> | Error; undiscard?: Record<string, unknown> | Error } = {}) {
  const calls: Array<{ call: string; args: unknown }> = [];
  const answer = <T>(name: string, what: T | Error | undefined, fallback: T) => {
    if (what instanceof Error) throw what;

    return what ?? fallback;
  };

  const api: TaggingApi = {
    clips: async (params) => { calls.push({ call: 'clips', args: params }); return answer('clips', script.list, [told()]); },
    tag: async (mediaId, payload) => { calls.push({ call: 'tag', args: [mediaId, payload] }); return answer('tag', script.tag, { revision: 2, display_filename: NAME }); },
    discard: async (mediaId, payload) => { calls.push({ call: 'discard', args: [mediaId, payload] }); return answer('discard', script.discard, { tag_status: 'discarded' }); },
    undiscard: async (mediaId) => { calls.push({ call: 'undiscard', args: [mediaId] }); return answer('undiscard', script.undiscard, { tag_status: 'pending' }); },
    renamed: async (mediaId, payload) => { calls.push({ call: 'renamed', args: [mediaId, payload] }); return { filename: (payload as { filename: string }).filename }; },
  };

  return { api, calls, asked: (name: string) => calls.filter((here) => here.call === name) };
}

async function setup(folder: string, api: TaggingApi, clips: HeldClip[] = [held(folder)]) {
  const registry = new ClipRegistry(path.join(folder, 'clips.json'));

  for (const clip of clips) await registry.put(clip);

  const drafts = new Drafts(path.join(folder, 'tagging-drafts.json'));
  let clock = 0;
  const tagging = new Tagging({ registry, drafts, api, form: defaultForm, eventId: () => 7, now: () => `t${clock++}` });

  return { registry, drafts, tagging };
}

describe('drafts', () => {
  it('keep what was typed across a restart, clip by clip, until each is saved', async () => {
    const folder = await place();
    const file = path.join(folder, 'drafts.json');
    const drafts = new Drafts(file);

    expect(await drafts.get('MED-1')).toBeNull();

    await drafts.set('MED-1', values);
    await drafts.set('MED-2', { full_name: 'John Kamau' });
    await drafts.set('MED-1', { ...values, age: 35 });

    const again = new Drafts(file);

    expect(await again.get('MED-1')).toEqual({ ...values, age: 35 });
    expect(Object.keys(await again.all()).sort()).toEqual(['MED-1', 'MED-2']);

    await again.clear('MED-1');
    expect(await again.get('MED-1')).toBeNull();
    expect(await again.get('MED-2')).toEqual({ full_name: 'John Kamau' });
  });

  it('survive a file that cannot be read', async () => {
    const folder = await place();
    const file = path.join(folder, 'drafts.json');

    await fs.writeFile(file, '{not json');

    const drafts = new Drafts(file);

    expect(await drafts.get('MED-1')).toBeNull();
    await drafts.set('MED-1', values);
    expect(await drafts.get('MED-1')).toEqual(values);
  });
});

describe('giving the copy its name', () => {
  it('renames the copy in its folder, and what travelled with it takes the same name', async () => {
    const folder = await place('C0001.MP4', 'C0001.JPG', 'C0001.THM');
    const sidecars = [{ path: 'DCIM/C0001.JPG', localPath: path.join(folder, 'C0001.JPG') }, { path: 'DCIM/C0001.THM', localPath: path.join(folder, 'C0001.THM') }];

    const result = await renameClip(path.join(folder, 'C0001.MP4'), NAME, sidecars);

    expect(result).toMatchObject({ ok: true, changed: true, path: path.join(folder, NAME) });
    expect((await fs.readdir(folder)).sort()).toEqual(['MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.JPG', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.THM', NAME].sort());
    expect(result.ok && result.sidecars.map((sidecar) => sidecar.localPath)).toEqual([path.join(folder, 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.JPG'), path.join(folder, 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.THM')]);
  });

  it('leaves a copy that already carries the name as it is', async () => {
    const folder = await place(NAME);

    expect(await renameClip(path.join(folder, NAME), NAME)).toMatchObject({ ok: true, changed: false, path: path.join(folder, NAME) });
  });

  it('never overwrites: a file that has the name already is left alone and said', async () => {
    const folder = await place('C0001.MP4', NAME);

    expect(await renameClip(path.join(folder, 'C0001.MP4'), NAME)).toEqual({ ok: false, reason: 'taken', message: 'A file with that name is already in the folder.' });
    expect((await fs.readdir(folder)).sort()).toEqual(['C0001.MP4', NAME].sort());
  });

  it('says when the copy is not there any more', async () => {
    const folder = await place();

    expect(await renameClip(path.join(folder, 'C0001.MP4'), NAME)).toEqual({ ok: false, reason: 'missing', message: 'The file is not on this computer any more.' });
  });

  it('a sidecar whose new name is taken stays where it is; a sidecar that is gone is not mourned', async () => {
    const folder = await place('C0001.MP4', 'C0001.JPG', 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.JPG');
    const sidecars = [{ path: 'DCIM/C0001.JPG', localPath: path.join(folder, 'C0001.JPG') }, { path: 'DCIM/C0001.THM', localPath: path.join(folder, 'C0001.THM') }];

    const result = await renameClip(path.join(folder, 'C0001.MP4'), NAME, sidecars);

    expect(result.ok).toBe(true);
    expect(result.ok && result.sidecars.map((sidecar) => path.basename(sidecar.localPath))).toEqual(['C0001.JPG', 'C0001.THM']);
  });

  it('says when the computer refuses the rename', async () => {
    const folder = await place('C0001.MP4');

    expect(await renameClip(path.join(folder, 'C0001.MP4'), NAME, [], { rename: async () => { throw new Error('EBUSY: resource busy or locked'); } })).toEqual({ ok: false, reason: 'failed', message: 'EBUSY: resource busy or locked' });
  });
});

describe('tagging the clips this computer holds', () => {
  it('lists them as the server says, with where the copy is on this computer and whether a draft waits', async () => {
    const folder = await place('C0001.MP4');
    const { api } = server({ list: [told(), told({ media_id: 'MED-OTHER', status: 'tagged', revision: 3, values, display_filename: NAME }), told({ media_id: 'MED-FAILED', status: 'failed', ingest_state: 'copy_failed' })] });
    const { tagging, drafts } = await setup(folder, api);

    await drafts.set('MED-OTHER', { full_name: 'Draft' });
    const listed = await tagging.list();

    expect(listed).toMatchObject({ ok: true, from: 'server' });
    expect(listed.ok && listed.clips.map((clip) => [clip.mediaId, clip.status, clip.localPath === path.join(folder, 'C0001.MP4'), clip.hasDraft])).toEqual([
      ['MED-7F3A91C2', 'undecided', true, false],
      ['MED-OTHER', 'tagged', false, true],
      ['MED-FAILED', 'failed', false, false],
    ]);
    expect(tagging.undecided()).toBe(1);
  });

  it('while one listing is under way, a second waits for it', async () => {
    const folder = await place();
    let letGo: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { letGo = resolve; });
    const { api, asked } = server();
    const slow: TaggingApi = { ...api, clips: async (params) => { await gate; return api.clips(params); } };
    const { tagging } = await setup(folder, slow);

    const first = tagging.list();
    const second = tagging.list();

    letGo();

    expect(await first).toMatchObject({ ok: true });
    expect(await second).toMatchObject({ ok: true });
    expect(asked('clips')).toHaveLength(1);
  });

  it('when the server is away, says what this computer keeps of its clips, by what was done with them here', async () => {
    const folder = await place('C0001.MP4');
    const { api } = server({ list: offline() });
    const { tagging, drafts } = await setup(folder, api, [
      held(folder),
      held(folder, { mediaId: 'MED-TAGGED', tag: { status: 'tagged', revision: 2, displayFilename: NAME, values, atIso: 't0' } }),
      held(folder, { mediaId: 'MED-ASIDE', tag: { status: 'discarded', revision: 1, atIso: 't0' } }),
    ]);

    await drafts.set('MED-7F3A91C2', { full_name: 'Typed while away' });
    const listed = await tagging.list();

    expect(listed).toMatchObject({ ok: true, from: 'this-computer' });
    expect(listed.ok && listed.clips.map((clip) => [clip.mediaId, clip.status, clip.values, clip.hasDraft])).toEqual([
      ['MED-7F3A91C2', 'undecided', { full_name: 'Typed while away' }, true],
      ['MED-TAGGED', 'tagged', values, false],
      ['MED-ASIDE', 'discarded', null, false],
    ]);
  });

  it('opens a clip with the form and its draft', async () => {
    const folder = await place();
    const { api } = server();
    const { tagging, drafts } = await setup(folder, api);

    expect((await tagging.open('MED-7F3A91C2')).ok).toBe(true);
    expect(await tagging.open('MED-NOTHING')).toEqual({ ok: false, reason: 'unknown', message: 'This clip is not on this computer.' });

    await drafts.set('MED-7F3A91C2', values);
    const opened = await tagging.open('MED-7F3A91C2');

    expect(opened.ok && opened.draft).toEqual(values);
    expect(opened.ok && opened.clip.hasDraft).toBe(true);
  });

  it('a save sends the values with the revision, then the copy takes the name the server made, and the server is told', async () => {
    const folder = await place('C0001.MP4', 'C0001.JPG');
    const { api, calls, asked } = server();
    const { tagging, drafts, registry } = await setup(folder, api);

    await tagging.list();
    await drafts.set('MED-7F3A91C2', values);
    const answer = await tagging.save('MED-7F3A91C2', values, 1);

    expect(asked('tag')[0].args).toEqual(['MED-7F3A91C2', { revision: 1, values }]);
    expect(answer).toMatchObject({ ok: true, renamed: 'yes', clip: { status: 'tagged', revision: 2, displayFilename: NAME, localPath: path.join(folder, NAME), hasDraft: false } });
    expect(asked('renamed')[0].args).toEqual(['MED-7F3A91C2', { filename: NAME, local_path: path.join(folder, NAME) }]);
    expect((await fs.readdir(folder)).sort()).toEqual(['MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.JPG', NAME, 'clips.json', 'tagging-drafts.json'].sort());

    const kept = (await registry.get('MED-7F3A91C2'))!;

    expect(kept.localPath).toBe(path.join(folder, NAME));
    expect(kept.sidecars[0].localPath).toBe(path.join(folder, 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.JPG'));
    expect(kept.tag).toMatchObject({ status: 'tagged', revision: 2, displayFilename: NAME, values });
    expect(await drafts.get('MED-7F3A91C2')).toBeNull();
    expect(tagging.undecided()).toBe(0);
    expect(calls.map((call) => call.call)).toEqual(['clips', 'tag', 'renamed']);
  });

  it('a copy that already carries its name is not touched, and a clip this computer does not hold is only saved', async () => {
    const named = await place(NAME);
    const { api: first, asked: askedFirst } = server();
    const { tagging: here } = await setup(named, first, [held(named, { localPath: path.join(named, NAME), sidecars: [] })]);

    await here.list();
    expect(await here.save('MED-7F3A91C2', values, 1)).toMatchObject({ ok: true, renamed: 'already' });
    expect(askedFirst('renamed')[0].args).toEqual(['MED-7F3A91C2', { filename: NAME, local_path: path.join(named, NAME) }]);

    const { api: second, asked: askedSecond } = server();
    const { tagging: elsewhere } = await setup(named, second, []);

    await elsewhere.list();
    expect(await elsewhere.save('MED-7F3A91C2', values, 1)).toMatchObject({ ok: true, renamed: 'no' });
    expect(askedSecond('renamed')).toHaveLength(0);
  });

  it('when the name is taken, the save stands and the person is told that the file kept its name', async () => {
    const folder = await place('C0001.MP4', NAME);
    const { api, asked } = server();
    const { tagging, registry } = await setup(folder, api);

    await tagging.list();
    const answer = await tagging.save('MED-7F3A91C2', values, 1);

    expect(answer).toMatchObject({ ok: true, renamed: 'no', renameProblem: 'A file with that name is already in the folder.', clip: { status: 'tagged', localPath: path.join(folder, 'C0001.MP4') } });
    expect(asked('renamed')).toHaveLength(0);
    expect((await registry.get('MED-7F3A91C2'))!.localPath).toBe(path.join(folder, 'C0001.MP4'));
  });

  it('what is wrong is said before anything is sent', async () => {
    const folder = await place();
    const { api, asked } = server();
    const { tagging } = await setup(folder, api);

    const answer = await tagging.save('MED-7F3A91C2', { full_name: '', condition: 'flu' }, 1);

    expect(answer).toMatchObject({ ok: false, reason: 'invalid', errors: { full_name: ['Enter the full name.'], condition: ['That condition is not on the list.'] } });
    expect(asked('tag')).toHaveLength(0);
  });

  it.each([
    [409, { error: 'revision_conflict', message: 'This clip was updated by someone else.', current_revision: 4, current_values: values }, { ok: false, reason: 'conflict', currentRevision: 4, currentValues: values, message: 'This clip was updated by someone else.' }],
    [422, { message: 'x', errors: { age: ['The age is a whole number from 0 to 200.'] } }, { ok: false, reason: 'invalid', errors: { age: ['The age is a whole number from 0 to 200.'] } }],
    [423, { error: 'meeting_closed', message: 'This meeting is closed.' }, { ok: false, reason: 'closed', message: 'This meeting is closed.' }],
    [409, { error: 'clip_not_copied', message: 'This clip has no verified copy on a computer yet.' }, { ok: false, reason: 'not-copied', message: 'This clip has no verified copy on a computer yet.' }],
    [403, { error: 'not_your_clip', message: 'Only the editor of a clip tags it.' }, { ok: false, reason: 'not-yours', message: 'Only the editor of a clip tags it.' }],
  ])('a save the server refuses with %i comes back as it was said', async (status, body, expected) => {
    const folder = await place('C0001.MP4');
    const { api, asked } = server({ tag: refuses(status as number, body as Record<string, unknown>) });
    const { tagging } = await setup(folder, api);

    await tagging.list();
    expect(await tagging.save('MED-7F3A91C2', values, 1)).toEqual(expected);
    expect(asked('renamed')).toHaveLength(0);
    expect((await fs.readdir(folder)).sort()).toEqual(['C0001.MP4', 'clips.json'].sort());
  });

  it('a server that cannot be reached changes nothing, and the draft stays', async () => {
    const folder = await place('C0001.MP4');
    const { api, asked } = server({ tag: offline() });
    const { tagging, drafts } = await setup(folder, api);

    await tagging.list();
    await drafts.set('MED-7F3A91C2', values);
    const answer = await tagging.save('MED-7F3A91C2', values, 1);

    expect(answer).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(asked('renamed')).toHaveLength(0);
    expect(await drafts.get('MED-7F3A91C2')).toEqual(values);
  });

  it('setting a clip aside keeps the file, says why, and takes it back', async () => {
    const folder = await place('C0001.MP4');
    const { api, asked } = server();
    const { tagging, drafts, registry } = await setup(folder, api);

    await tagging.list();
    await drafts.set('MED-7F3A91C2', values);

    expect(await tagging.discard('MED-7F3A91C2', 'bored')).toMatchObject({ ok: false, reason: 'invalid', errors: { reason: ['That reason is not on the list.'] } });
    expect(asked('discard')).toHaveLength(0);

    const aside = await tagging.discard('MED-7F3A91C2', 'duplicate', 'The same take as C0002');

    expect(aside).toMatchObject({ ok: true, clip: { status: 'discarded', discard: { reason: 'duplicate', note: 'The same take as C0002' }, hasDraft: false, localPath: path.join(folder, 'C0001.MP4') } });
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ status: 'discarded' });
    expect(await drafts.get('MED-7F3A91C2')).toBeNull();

    const back = await tagging.undiscard('MED-7F3A91C2');

    // Never saved, so there are no saved values to keep: the clip is as it was before anything was typed
    expect(back).toMatchObject({ ok: true, clip: { status: 'undecided', discard: null, values: null } });
    expect((await registry.get('MED-7F3A91C2'))!.tag).toBeUndefined();
  });

  it.each([
    [409, { error: 'clip_stored', message: 'This clip is on the server already.' }, 'stored'],
    [423, { error: 'meeting_closed', message: 'This meeting is closed.' }, 'closed'],
  ])('a clip the server will not set aside, %i', async (status, body, reason) => {
    const folder = await place();
    const { api } = server({ discard: refuses(status as number, body as Record<string, unknown>) });
    const { tagging } = await setup(folder, api);

    expect(await tagging.discard('MED-7F3A91C2', 'duplicate')).toEqual({ ok: false, reason, message: body.message });
  });

  it('a draft is kept while the person types and sends nothing, and is dropped when they choose to leave the clip undecided', async () => {
    const folder = await place();
    const { api, asked } = server();
    const { tagging } = await setup(folder, api);

    await tagging.list();
    await tagging.keepDraft('MED-7F3A91C2', { full_name: 'Mary' });
    await tagging.keepDraft('MED-7F3A91C2', { full_name: 'Mary Wanjiku' });

    expect((await tagging.open('MED-7F3A91C2'))).toMatchObject({ ok: true, draft: { full_name: 'Mary Wanjiku' }, clip: { hasDraft: true, status: 'undecided', values: { full_name: 'Mary Wanjiku' } } });
    expect(asked('tag')).toHaveLength(0);
    expect(asked('discard')).toHaveLength(0);

    await tagging.dropDraft('MED-7F3A91C2');

    expect((await tagging.open('MED-7F3A91C2'))).toMatchObject({ ok: true, draft: null, clip: { hasDraft: false, values: null } });
  });
});
