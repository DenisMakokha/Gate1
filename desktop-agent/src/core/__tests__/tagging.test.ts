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
function server(script: { list?: ServerClip[] | Error; tag?: Record<string, unknown> | Error; discard?: Record<string, unknown> | Error; undiscard?: Record<string, unknown> | Error; renamed?: Record<string, unknown> | Error | Array<Record<string, unknown> | Error> } = {}) {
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
    renamed: async (mediaId, payload) => {
      calls.push({ call: 'renamed', args: [mediaId, payload] });

      // A script with more than one answer gives them in turn, the last one ever after
      const what = Array.isArray(script.renamed) ? (script.renamed[Math.min(asked(calls, 'renamed').length - 1, script.renamed.length - 1)] ?? {}) : script.renamed;

      if (what instanceof Error) throw what;

      return { ...(what as Record<string, unknown> | undefined), filename: (payload as { filename: string }).filename };
    },
  };

  return { api, calls, asked: (name: string) => asked(calls, name) };
}

const asked = (calls: Array<{ call: string }>, name: string) => calls.filter((here) => here.call === name);

/** What a person has to look at, as the engine keeps it */
function troubles() {
  const kept: Array<{ code: string; acknowledged: boolean; data?: unknown }> = [];

  return { kept, issues: { list: () => kept, add: async (issue: { code: string; acknowledged?: boolean; data?: unknown }) => { kept.push({ ...issue, acknowledged: false }); } } };
}

async function setup(folder: string, api: TaggingApi, clips: HeldClip[] = [held(folder)], issues?: ReturnType<typeof troubles>['issues']) {
  const registry = new ClipRegistry(path.join(folder, 'clips.json'));

  // What a run before kept of its clips is there already
  await registry.load();

  for (const clip of clips) await registry.put(clip);

  const drafts = new Drafts(path.join(folder, 'tagging-drafts.json'));
  let clock = 0;
  const tagging = new Tagging({ registry, drafts, api, form: defaultForm, eventId: () => 7, now: () => `t${clock++}`, ...(issues ? { issues } : {}) });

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

  it('a clip whose file is already named as the form names a clip opens with the values the server read from the name; a draft comes first', async () => {
    const folder = await place();
    const read = { full_name: 'Mary Wanjiku', age: '34', condition: 'asthma', region: 'nairobi' };
    const { api } = server({ list: [told({ proposed: { values: read, clip_tag: '7F3A91C2', tag_matches: true } })] });
    const { tagging, drafts } = await setup(folder, api);

    const listed = await tagging.list();

    expect(listed.ok && listed.clips[0]).toMatchObject({ mediaId: 'MED-7F3A91C2', proposed: read, values: null });

    // What was typed before comes first: then nothing is proposed
    await drafts.set('MED-7F3A91C2', { full_name: 'Typed before' });
    const withDraft = await tagging.list();

    expect(withDraft.ok && withDraft.clips[0]).toMatchObject({ proposed: null, values: { full_name: 'Typed before' } });
  });

  it('while the server is away, the name is read here by the same rule, from the copy’s path', async () => {
    const name = 'MARY_WANJIKU_34_ASTHMA_NAIROBI__7F3A91C2.MP4';
    const folder = await place(name);
    const { api } = server({ list: offline() });
    const { tagging } = await setup(folder, api, [held(folder, { name, path: `DCIM/100MEDIA/${name}`, localPath: path.join(folder, name) })]);

    const listed = await tagging.list();

    expect(listed).toMatchObject({ ok: true, from: 'this-computer' });
    expect(listed.ok && listed.clips[0]?.proposed).toEqual({ full_name: 'Mary Wanjiku', age: '34', condition: 'asthma', region: 'nairobi' });

    // A file with a camera's name carries nothing
    const plain = await place('C0001.MP4');
    const away = server({ list: offline() });
    const { tagging: plainTagging } = await setup(plain, away.api, [held(plain)]);
    const plainList = await plainTagging.list();

    expect(plainList.ok && plainList.clips[0]?.proposed).toBeNull();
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

  it('a clip an administrator kept without a name is a status of its own: not waiting for this editor, not to be named here, and still theirs to set aside', async () => {
    const folder = await place('C0001.MP4', 'C0001.JPG');
    const kept = "This clip is kept without a name by an administrator's decision; it can no longer be named from an editor's computer.";
    const { api } = server({ tag: refuses(409, { error: 'clip_untagged', message: kept }) });
    let word: ServerClip[] | Error = [told()];
    let asks = 0;
    const changing: TaggingApi = { ...api, clips: async (params) => { asks += 1; if (word instanceof Error) throw word; return word; } };
    const { tagging, registry } = await setup(folder, changing);

    // Read while the server still said it was waiting for a name
    expect(await tagging.list()).toMatchObject({ ok: true });
    expect(tagging.undecided()).toBe(1);

    // The server's word now: kept without a name, and on its way
    word = [told({ status: 'untagged', storage_state: 'queued' })];

    const listed = await tagging.list();

    expect(listed.ok && listed.clips.map((clip) => [clip.status, clip.storageState, clip.values])).toEqual([['untagged', 'queued', null]]);
    expect(tagging.undecided()).toBe(0, 'not waiting for this editor any more');
    expect(registry.get('MED-7F3A91C2')?.tag).toMatchObject({ status: 'untagged', revision: 1 });
    expect(asks).toBe(2);

    // The server away: this computer says of the clip what the server last said
    word = offline();

    const offlineList = await tagging.list();

    expect(offlineList).toMatchObject({ ok: true, from: 'this-computer' });
    expect(offlineList.ok && offlineList.clips.map((clip) => clip.status)).toEqual(['untagged']);
    expect(tagging.undecided()).toBe(0);

    // A save is refused in the server's words; nothing here was renamed, and the list is read again
    word = [told({ status: 'untagged', storage_state: 'queued' })];
    const before = asks;

    expect(await tagging.save('MED-7F3A91C2', values, 1)).toEqual({ ok: false, reason: 'untagged', message: kept });
    expect(asks).toBe(before + 1);
    expect((await fs.readdir(folder)).sort()).toEqual(['C0001.JPG', 'C0001.MP4', 'clips.json']);

    // Set aside is still the editor's to do: the camera's footage is theirs
    const aside = await tagging.discard('MED-7F3A91C2', 'duplicate');

    expect(aside.ok && aside.clip.status).toBe('discarded');
    expect(registry.get('MED-7F3A91C2')?.tag).toMatchObject({ status: 'discarded' });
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
    const { tagging: elsewhere } = await setup(await place(NAME), second, []);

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

    // Since 31 December 2026 Condition is typed into, the list offered as suggestions: a value on no list is taken
    expect(answer).toMatchObject({ ok: false, reason: 'invalid', errors: { full_name: ['Enter the full name.'] } });
    expect(asked('tag')).toHaveLength(0);
  });

  it('a value is sent as the server keeps it: trimmed, and a condition or a region spelled as the list spells it', async () => {
    const folder = await place();
    const { api, asked } = server();
    const { tagging } = await setup(folder, api);

    await tagging.save('MED-7F3A91C2', { full_name: '  Mary Wanjiku  ', age: 34, condition: 'Flu', region: 'NAIROBI', consent_status: 'yes' }, 1);

    expect(asked('tag')[0].args).toEqual(['MED-7F3A91C2', { revision: 1, values: { full_name: 'Mary Wanjiku', age: 34, condition: 'Flu', region: 'nairobi', consent_status: 'yes' } }]);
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

describe('a file renamed in the folder (3.5; 04, section 9)', () => {
  /** The server's list once the clip is named, its file being where the person put it */
  const named = (file: string) => server({ list: [told({ status: 'tagged', revision: 2, values, display_filename: NAME, local_path: file })] });

  /** A clip saved here, whose file the person then renamed in the folder (the observer kept the new path) */
  async function renamedInFolder(): Promise<{ folder: string; renamed: string; registry: ClipRegistry }> {
    const folder = await place('C0001.MP4');
    const { tagging, registry } = await setup(folder, server().api);

    await tagging.list();
    await tagging.save('MED-7F3A91C2', values, 1);

    const renamed = path.join(folder, 'interview-take-2.mp4');

    await fs.rename(path.join(folder, NAME), renamed);
    await registry.patch('MED-7F3A91C2', { localPath: renamed, tag: { ...(await registry.get('MED-7F3A91C2'))!.tag!, reported: true } });

    return { folder, renamed, registry };
  }

  it('the clip is listed as needing its name, the rename work leaves it alone, and giving it its name renames the file back and tells the server', async () => {
    const { folder, renamed } = await renamedInFolder();
    const back = named(renamed);
    const { tagging, registry } = await setup(folder, back.api, []);

    const listed = await tagging.list();

    expect(listed.ok && listed.clips[0]).toMatchObject({ status: 'tagged', displayFilename: NAME, localPath: renamed, needsName: true });

    // The server was told where the file is, as the person's rename: nothing is owed
    expect(await tagging.settle()).toEqual({ settled: 0, owed: 0 });
    expect(await fs.stat(renamed).then(() => true)).toBe(true);

    expect(await tagging.nameFile('MED-7F3A91C2')).toMatchObject({ ok: true, clip: { needsName: false, localPath: path.join(folder, NAME), displayFilename: NAME } });
    expect(await fs.stat(path.join(folder, NAME)).then(() => true)).toBe(true);
    expect(await fs.stat(renamed).then(() => true, () => false)).toBe(false);
    expect(back.asked('renamed').at(-1)!.args).toEqual(['MED-7F3A91C2', { filename: NAME, local_path: path.join(folder, NAME) }]);
    expect((await registry.get('MED-7F3A91C2'))!).toMatchObject({ localPath: path.join(folder, NAME), tag: { displayFilename: NAME, reported: true } });
  });

  it('a clip with no name on this computer has nothing to give its file; a name another file has is not forced', async () => {
    const folder = await place('C0001.MP4');
    const { tagging } = await setup(folder, server().api);

    await tagging.list();
    expect(await tagging.nameFile('MED-7F3A91C2')).toMatchObject({ ok: false, reason: 'unknown' });

    const there = await renamedInFolder();
    const { tagging: again } = await setup(there.folder, named(there.renamed).api, []);

    await fs.writeFile(path.join(there.folder, NAME), 'another file with the name');

    expect(await again.nameFile('MED-7F3A91C2')).toMatchObject({ ok: false, reason: 'taken' });
    expect(await fs.readFile(path.join(there.folder, NAME), 'utf8')).toBe('another file with the name');
  });
});

describe('the rename work (3.3): a telling that did not arrive is said again, and a name that is not so yet is made so', () => {
  it('a telling that does not arrive is owed, and said on the next pass', async () => {
    const folder = await place('C0001.MP4');
    const away = server({ renamed: offline() });
    const { tagging, registry } = await setup(folder, away.api);

    await tagging.list();
    expect(await tagging.save('MED-7F3A91C2', values, 1)).toMatchObject({ ok: true, renamed: 'yes' });
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ status: 'tagged', displayFilename: NAME, reported: false });

    // The server is back: the work says where the copy is, and it is no longer owed
    const back = server();
    const { tagging: again, registry: same } = await setup(folder, back.api, []);

    expect(await again.settle()).toEqual({ settled: 1, owed: 0 });
    expect(back.asked('renamed').map((call) => call.args)).toEqual([['MED-7F3A91C2', { filename: NAME, local_path: path.join(folder, NAME) }]]);
    expect((await same.get('MED-7F3A91C2'))!.tag).toMatchObject({ reported: true });
    expect(await again.settle()).toEqual({ settled: 0, owed: 0 });
  });

  it('a name the computer would not give just then (a file being read) is made so on a later pass, and then told', async () => {
    const folder = await place('C0001.MP4');
    const { api, asked } = server();
    const { tagging, registry } = await setup(folder, api);

    await tagging.list();
    await fs.chmod(folder, 0o555);

    try {
      expect(await tagging.save('MED-7F3A91C2', values, 1)).toMatchObject({ ok: true, renamed: 'no' });
    } finally {
      await fs.chmod(folder, 0o755);
    }

    expect(asked('renamed')).toHaveLength(0);
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ reported: false });

    expect(await tagging.settle()).toEqual({ settled: 1, owed: 0 });
    expect((await fs.readdir(folder)).includes(NAME)).toBe(true);
    expect((await registry.get('MED-7F3A91C2'))!).toMatchObject({ localPath: path.join(folder, NAME), tag: { displayFilename: NAME, reported: true } });
    expect(asked('renamed')).toHaveLength(1);
  });

  it('the server’s word stands for the name: told the clip has another, the copy takes that one', async () => {
    const folder = await place('C0001.MP4');
    const other = 'MARY_WANJIRU_34_ASTHMA_NAIROBI__7F3A91C2.mp4';
    const { api, asked } = server({ renamed: [offline(), refuses(409, { error: 'filename_mismatch', expected: other }), {}] });
    const { tagging, registry } = await setup(folder, api);

    await tagging.list();
    await tagging.save('MED-7F3A91C2', values, 1);
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ displayFilename: NAME, reported: false });

    expect(await tagging.settle()).toEqual({ settled: 1, owed: 0 });
    expect((await fs.readdir(folder)).sort()).toEqual([other, 'clips.json']);
    expect((await registry.get('MED-7F3A91C2'))!).toMatchObject({ localPath: path.join(folder, other), tag: { displayFilename: other, reported: true } });
    expect(asked('renamed').map((call) => (call.args[1] as { filename: string }).filename)).toEqual([NAME, NAME, other]);
  });

  it('a name another file has is an issue, once, and the work goes on asking until that file goes', async () => {
    const folder = await place('C0001.MP4', NAME, 'C0001.JPG');
    const { api, asked } = server();
    const { kept, issues } = troubles();
    const { tagging, registry } = await setup(folder, api, [held(folder)], issues);

    await tagging.list();
    expect(await tagging.save('MED-7F3A91C2', values, 1)).toMatchObject({ ok: true, renamed: 'no' });

    expect(await tagging.settle()).toEqual({ settled: 0, owed: 1 });
    expect(await tagging.settle()).toEqual({ settled: 0, owed: 1 });
    expect(kept.map((issue) => issue.code)).toEqual(['RENAME_NAME_TAKEN']);
    expect((kept[0].data as { mediaId: string }).mediaId).toBe('MED-7F3A91C2');
    expect(asked('renamed')).toHaveLength(0);

    // The other file goes: the copy takes its name, and the server is told
    await fs.rename(path.join(folder, NAME), path.join(folder, 'elsewhere.mp4'));
    expect(await tagging.settle()).toEqual({ settled: 1, owed: 0 });
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ displayFilename: NAME, reported: true });
    expect(asked('renamed')).toHaveLength(1);
  });

  it('a copy that is gone is let go, and a person is told', async () => {
    const folder = await place('C0001.MP4');
    const { api } = server({ renamed: offline() });
    const { kept, issues } = troubles();
    const { tagging, registry } = await setup(folder, api, [held(folder)], issues);

    await tagging.list();
    await tagging.save('MED-7F3A91C2', values, 1);
    await fs.unlink(path.join(folder, NAME));

    expect(await tagging.settle()).toEqual({ settled: 1, owed: 0 });
    expect(kept.map((issue) => [issue.code, issue.severity])).toEqual([['RENAME_COPY_MISSING', 'error']]);
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ reported: true });
  });

  it('a server that will not hear of the copy is answered as told: there is nothing more to say', async () => {
    const folder = await place('C0001.MP4');
    const { api } = server({ renamed: refuses(404, { error: 'clip_not_here' }) });
    const { tagging, registry } = await setup(folder, api);

    await tagging.list();
    await tagging.save('MED-7F3A91C2', values, 1);
    expect((await registry.get('MED-7F3A91C2'))!.tag).toMatchObject({ reported: true });
    expect(await tagging.settle()).toEqual({ settled: 0, owed: 0 });
  });
});
