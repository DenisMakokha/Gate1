import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ClipRegistry, onComputer, type HeldClip } from '../../ingest/registry';
import { scanWorkingFolder } from '../../observe/scan';
import { ASK_EVERY_MS, Cleanup, REPORT_BATCH, TRASH_FOLDER, safeFolderName, trashFileOf } from '../index';
import type { Answer, Plan, PlanItem, ReportItem } from '../types';

const folders: string[] = [];

async function aFolder(): Promise<string> {
  const folder = await fs.mkdtemp(path.join(tmpdir(), 'gate1-cleanup-'));
  folders.push(folder);
  return folder;
}

async function aFile(file: string, content = 'x'): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);

afterEach(async () => {
  for (const folder of folders.splice(0)) await fs.rm(folder, { recursive: true, force: true });
});

/** The server's word when everything stands */
function okAnswer(items: ReportItem[]): Answer {
  const count = (action: string) => items.filter((item) => item.action === action).length;

  return { answered: items.map((item) => ({ media_id: item.media_id, action: item.action, ok: true })), trashed: count('trashed'), purged: count('purged'), put_back: count('put_back'), missing: count('missing'), failed: 0 };
}

/** The server's word when one copy may not be cleaned: put it back, with where it was */
const keepIt = (mediaId: string) => (items: ReportItem[]): Answer => ({
  ...okAnswer(items),
  answered: items.map((item) => item.media_id === mediaId
    ? { media_id: item.media_id, action: 'put_back', ok: false, error: 'keep_it', trash_path: item.trash_path ?? null, path: item.path ?? null }
    : { media_id: item.media_id, action: item.action, ok: true }),
});

/**
 * The computer: a working folder with three clips and their sidecars in it, the registry that
 * knows them, and a stand-in for the server whose plan the test changes before each run.
 */
async function made(answer: (items: ReportItem[]) => Answer = okAnswer) {
  const root = await aFolder();
  const registry = new ClipRegistry(path.join(root, '.gate1', 'clips.json'));
  const clips: HeldClip[] = [];
  let at = 0;

  for (const name of ['C0001.MP4', 'C0002.MP4', 'C0003.MP4']) {
    const tag = `A1B2C3${at++}`;
    const localPath = await aFile(path.join(root, 'NAIROBI-2027', 'Day 1', name), 'footage'.repeat(100));
    const sidecar = await aFile(path.join(root, 'NAIROBI-2027', 'Day 1', name.replace('.MP4', '.THM')), 'thumb');

    clips.push({
      mediaId: `MED-${tag}`, cardId: 1, cardLabel: 'CARD-1', volumeId: 'V', eventCode: 'NAIROBI-2027', path: `NAIROBI-2027/Day 1/${name}`, name, size: 800, mtime: 1,
      localPath, sha256: 'a'.repeat(64), sidecars: [{ path: `NAIROBI-2027/Day 1/${name.replace('.MP4', '.THM')}`, localPath: sidecar }], copiedAtIso: '2026-12-20T08:00:00.000Z',
    } as HeldClip);
  }

  await registry.load();
  for (const clip of clips) await registry.put(clip);

  const meeting = { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027', closed_at: '2026-12-28T18:00:00.000Z', trash_from: '2026-12-31T18:00:00.000Z', purge_after_days: 7, held: false };
  const plan: Plan = { enabled: true, trash_folder: 'Gate 1 Trash', meetings: [meeting], trash: [], purge: [], put_back: [] };
  const asked: string[] = [];
  const sent: ReportItem[][] = [];
  const errors: Array<[unknown, string]> = [];
  const logs: string[] = [];
  let copying = false;
  let waits = 0;
  let fails = false;

  const cleanup = new Cleanup({
    api: {
      request: async ({ method, url, data }) => {
        if (fails) throw new Error('connect ECONNREFUSED');

        if (method === 'GET' && url === '/agent/cleanup/plan') {
          asked.push(url);
          return plan;
        }

        if (method === 'POST' && url === '/agent/cleanup/report') {
          const items = (data as { items: ReportItem[] }).items;
          sent.push(items);
          return answer(items);
        }

        throw new Error(`unexpected ${method} ${url}`);
      },
    },
    registry,
    workingRoot: () => root,
    copying: () => copying,
    wait: async () => { waits++; copying = false; },
    onError: (error, what) => errors.push([error, what]),
    log: (event) => logs.push(event),
    now: () => '2026-12-31T19:00:00.000Z',
  });

  const item = (clip: HeldClip, over: Partial<PlanItem> = {}): PlanItem => ({ media_id: clip.mediaId, event_id: 7, clip_tag: clip.mediaId.slice(4), path: clip.localPath, bytes: 800, why: 'closed', ...over });
  const trashOf = (clip: HeldClip, name = clip.name) => trashFileOf(root, 'NAIROBI-2027', clip.mediaId.slice(4), name);

  /** As if the copy had been moved to the trash an earlier day: the files there, the registry saying so */
  const inTrashSince = async (clip: HeldClip) => {
    const file = trashOf(clip);
    const side = trashOf(clip, clip.name.replace('.MP4', '.THM'));

    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.rename(clip.localPath, file);
    if (await exists(clip.sidecars[0].localPath)) await fs.rename(clip.sidecars[0].localPath, side);
    await registry.patch(clip.mediaId, { trashedAtIso: '2026-12-30T19:00:00.000Z', trashPath: file, trashSidecars: [{ trashPath: side, originalPath: clip.sidecars[0].localPath }] });

    return { file, side };
  };

  return { root, registry, clips, cleanup, plan, meeting, asked, sent, errors, logs, item, trashOf, inTrashSince, waits: () => waits, setCopying: (value: boolean) => { copying = value; }, fail: () => { fails = true; } };
}

// ---------------------------------------------------------------- to the trash

describe('copies going to the trash', () => {
  it('are moved, with what travels with them, to the meeting’s folder under the trash, named for their clip, and said with where they went', async () => {
    const { root, registry, clips, cleanup, plan, sent, item, errors } = await made();
    plan.trash = [item(clips[0]), item(clips[1])];

    await cleanup.run();

    const first = trashFileOf(root, 'NAIROBI-2027', 'A1B2C30', 'C0001.MP4');
    expect(first).toBe(path.join(root, 'Gate 1 Trash', 'NAIROBI-2027', 'A1B2C30 C0001.MP4'));
    expect(await exists(first)).toBe(true);
    expect(await exists(clips[0].localPath)).toBe(false);
    expect(await exists(path.join(root, 'Gate 1 Trash', 'NAIROBI-2027', 'A1B2C30 C0001.THM'))).toBe(true);
    expect(await exists(clips[0].sidecars[0].localPath)).toBe(false);
    expect(await exists(clips[2].localPath)).toBe(true, 'not in the plan: not touched');

    const kept = registry.get(clips[0].mediaId)!;
    expect(kept.trashedAtIso).toBe('2026-12-31T19:00:00.000Z');
    expect(kept.trashPath).toBe(first);
    expect(kept.trashSidecars).toEqual([{ trashPath: path.join(root, 'Gate 1 Trash', 'NAIROBI-2027', 'A1B2C30 C0001.THM'), originalPath: clips[0].sidecars[0].localPath }]);
    expect(onComputer(kept)).toBe(false);
    expect(registry.onComputer()).toBe(1);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([
      { media_id: clips[0].mediaId, action: 'trashed', trash_path: first, path: clips[0].localPath },
      { media_id: clips[1].mediaId, action: 'trashed', trash_path: trashFileOf(root, 'NAIROBI-2027', 'A1B2C31', 'C0002.MP4'), path: clips[1].localPath },
    ]);
    expect(errors).toEqual([]);
    expect(cleanup.status()).toMatchObject({ running: false, inTrash: 2, inTrashBytes: 1600, purged: 0, failed: 0, nextPurgeIso: '2027-01-07T19:00:00.000Z', trashFolder: path.join(root, 'Gate 1 Trash') });
  });

  it('wait while a card is being copied, as the upload does', async () => {
    const { registry, clips, cleanup, plan, sent, item, setCopying, waits } = await made();
    plan.trash = [item(clips[0])];
    setCopying(true);

    await cleanup.run();

    expect(waits()).toBe(1);
    expect(registry.get(clips[0].mediaId)!.trashedAtIso).toBeDefined();
    expect(sent).toHaveLength(1);
  });

  it('a copy the computer moved already, whose word did not arrive, is said again with where it went and not moved twice', async () => {
    const { registry, clips, cleanup, plan, sent, item, trashOf, inTrashSince } = await made();
    plan.trash = [item(clips[0])];
    const { file } = await inTrashSince(clips[0]);

    await cleanup.run();

    expect(file).toBe(trashOf(clips[0]));
    expect(sent[0]).toEqual([{ media_id: clips[0].mediaId, action: 'trashed', trash_path: file, path: clips[0].localPath }]);
    expect(await exists(file)).toBe(true);
    expect(registry.get(clips[0].mediaId)!.trashedAtIso).toBe('2026-12-30T19:00:00.000Z', 'the first day is kept');
  });

  it('a copy that is not on the computer is said missing, and one the registry does not know is said failed: nothing is invented', async () => {
    const { registry, clips, cleanup, plan, sent, item, trashOf } = await made();
    plan.trash = [item(clips[0]), item(clips[1]), { media_id: 'MED-UNKNOWN', event_id: 7, clip_tag: 'UNKNOWN', path: '/nowhere/x.mp4' }];
    await fs.rm(clips[0].localPath);

    await cleanup.run();

    expect(sent[0]).toEqual([
      { media_id: clips[0].mediaId, action: 'missing', path: clips[0].localPath },
      { media_id: clips[1].mediaId, action: 'trashed', trash_path: trashOf(clips[1]), path: clips[1].localPath },
      { media_id: 'MED-UNKNOWN', action: 'failed', error: 'not_in_registry' },
    ]);
    expect(registry.get(clips[1].mediaId)!.trashedAtIso).toBeDefined();
  });

  it('what goes wrong on the disk is said with the copy, and the rest go on', async () => {
    const { root, registry, clips, cleanup, plan, sent, item, logs } = await made();
    plan.trash = [item(clips[0]), item(clips[1])];
    // A file where the trash folder should be: nothing can be moved into it
    await aFile(path.join(root, TRASH_FOLDER));

    await cleanup.run();

    expect(sent[0]).toHaveLength(2);
    for (const one of sent[0]) expect(one).toMatchObject({ action: 'failed', media_id: expect.stringMatching(/^MED-A1B2C3[01]$/) });
    expect(cleanup.status()).toMatchObject({ failed: 2, inTrash: 0 });
    expect(cleanup.status().lastError).toMatch(/EEXIST|ENOTDIR|not a directory/);
    expect(logs).toContain('cleanup.failed');
    expect(registry.get(clips[0].mediaId)!.trashedAtIso).toBeUndefined();
    expect(await exists(clips[0].localPath)).toBe(true);
  });
});

// ---------------------------------------------------------------- purged

describe('copies purged from the trash', () => {
  it('are removed for good, with what travelled with them; the meeting’s folder goes when nothing is left in it; the registry says purged', async () => {
    const { root, registry, clips, cleanup, plan, sent, inTrashSince } = await made();
    const one = await inTrashSince(clips[0]);
    const two = await inTrashSince(clips[1]);
    plan.purge = [{ media_id: clips[0].mediaId, copy_id: 1, trash_path: one.file, bytes: 800, why: 'closed' }];

    await cleanup.run();

    expect(await exists(one.file)).toBe(false);
    expect(await exists(one.side)).toBe(false);
    expect(await exists(two.file)).toBe(true);
    expect(await exists(path.join(root, 'Gate 1 Trash', 'NAIROBI-2027'))).toBe(true, 'one copy still in it');
    expect(registry.get(clips[0].mediaId)).toMatchObject({ purgedAtIso: '2026-12-31T19:00:00.000Z', trashPath: undefined, sidecars: [] });
    expect(registry.get(clips[0].mediaId)!.trashSidecars).toBeUndefined();
    expect(sent[0]).toEqual([{ media_id: clips[0].mediaId, action: 'purged', trash_path: one.file }]);
    expect(cleanup.status()).toMatchObject({ inTrash: 1, purged: 1, purgedBytes: 800 });

    // The last one, named by the server's path only: the folder goes with it
    plan.purge = [{ media_id: clips[1].mediaId, trash_path: two.file, bytes: 800, why: 'closed' }];
    await cleanup.run();
    expect(await exists(path.join(root, 'Gate 1 Trash', 'NAIROBI-2027'))).toBe(false);
    expect(cleanup.status()).toMatchObject({ inTrash: 0, purged: 2, nextPurgeIso: null });

    // Said again, a purge changes nothing
    plan.purge = [{ media_id: clips[0].mediaId, trash_path: one.file, bytes: 800, why: 'closed' }];
    await cleanup.run();
    expect(sent[2]).toEqual([{ media_id: clips[0].mediaId, action: 'purged', trash_path: one.file }]);
  });

  it('a copy the server names without a trash path is said failed, not guessed at', async () => {
    const { clips, cleanup, plan, sent } = await made();
    plan.purge = [{ media_id: clips[0].mediaId, bytes: 800, why: 'closed' }];

    await cleanup.run();

    expect(sent[0]).toEqual([{ media_id: clips[0].mediaId, action: 'failed', error: 'not_in_trash' }]);
    expect(await exists(clips[0].localPath)).toBe(true);
  });
});

// ---------------------------------------------------------------- put back

describe('copies put back', () => {
  it('the plan says so: the copy is back where it was, with what travelled with it, and the registry has it on the computer again', async () => {
    const { registry, clips, cleanup, plan, sent, item, inTrashSince } = await made();
    const { file } = await inTrashSince(clips[0]);
    plan.put_back = [item(clips[0], { trash_path: file })];

    await cleanup.run();

    expect(await exists(clips[0].localPath)).toBe(true);
    expect(await exists(clips[0].sidecars[0].localPath)).toBe(true);
    expect(await exists(file)).toBe(false);
    expect(registry.get(clips[0].mediaId)).toMatchObject({ trashedAtIso: undefined, trashPath: undefined });
    expect(onComputer(registry.get(clips[0].mediaId)!)).toBe(true);
    expect(sent[0]).toEqual([{ media_id: clips[0].mediaId, action: 'put_back', path: clips[0].localPath }]);
  });

  it('at the server’s word on a report: a copy it will not have cleaned goes back at once, and that is said too', async () => {
    let keep: string | null = null;
    const { registry, clips, cleanup, plan, sent, item, trashOf } = await made((items) => (keep ? keepIt(keep)(items) : okAnswer(items)));
    plan.trash = [item(clips[0]), item(clips[1])];
    keep = clips[0].mediaId;

    await cleanup.run();

    expect(await exists(clips[0].localPath)).toBe(true, 'back where it was');
    expect(await exists(trashOf(clips[0]))).toBe(false);
    expect(onComputer(registry.get(clips[0].mediaId)!)).toBe(true);
    expect(await exists(trashOf(clips[1]))).toBe(true, 'the other stands');
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual([{ media_id: clips[0].mediaId, action: 'put_back', path: clips[0].localPath }]);
    expect(cleanup.status().failed).toBe(0);
  });

  it('a copy the trash no longer holds is said failed, and the server is left to know', async () => {
    const { registry, clips, cleanup, plan, sent, item, trashOf } = await made();
    await registry.patch(clips[0].mediaId, { trashedAtIso: '2026-12-30T19:00:00.000Z', trashPath: trashOf(clips[0]) });
    await fs.rm(clips[0].localPath);
    plan.put_back = [item(clips[0], { trash_path: trashOf(clips[0]) })];

    await cleanup.run();

    expect(sent[0]).toEqual([{ media_id: clips[0].mediaId, action: 'failed', error: 'not_in_trash' }]);
  });
});

// ---------------------------------------------------------------- asking for the plan

describe('a removal asked for a copy (6.5)', () => {
  it('it is trashed and purged in the same run, said in order, with what travelled with it; the registry has it purged', async () => {
    const { cleanup, plan, item, clips, sent, registry, trashOf } = await made();
    plan.trash = [item(clips[0], { why: 'removed', purge_at_once: true })];

    await cleanup.run();

    expect(await exists(clips[0].localPath)).toBe(false);
    expect(await exists(trashOf(clips[0]))).toBe(false);
    expect(await exists(clips[0].sidecars[0].localPath)).toBe(false);
    expect(await exists(trashOf(clips[0], clips[0].name.replace('.MP4', '.THM')))).toBe(false);
    expect(sent.flat().map((one) => [one.media_id, one.action])).toEqual([[clips[0].mediaId, 'trashed'], [clips[0].mediaId, 'purged']]);

    const held = await registry.get(clips[0].mediaId);

    expect(held?.purgedAtIso).toBe('2026-12-31T19:00:00.000Z');
    expect(onComputer(held!)).toBe(false);
    expect(cleanup.status().inTrash).toBe(0);
    expect(cleanup.status().purged).toBe(1);
  });

  it('it goes with the policy switched off and in a meeting still in progress, which no other copy does', async () => {
    const { cleanup, plan, item, clips, sent } = await made();
    plan.enabled = false;
    plan.meetings = [{ ...plan.meetings[0], closed_at: null, trash_from: null, held: true }];
    plan.trash = [item(clips[0], { why: 'removed', purge_at_once: true }), item(clips[1])];
    plan.put_back = [];

    await cleanup.run();

    expect(await exists(clips[0].localPath)).toBe(false);
    expect(await exists(clips[1].localPath)).toBe(true, 'the policy is off: any other copy stays');
    expect(sent.flat().map((one) => [one.media_id, one.action])).toEqual([[clips[0].mediaId, 'trashed'], [clips[0].mediaId, 'purged']]);
  });

  it('said again by the next plan after the word did not arrive, a copy purged here is said missing: nothing is invented', async () => {
    const { cleanup, plan, item, clips, sent } = await made();
    plan.trash = [item(clips[0], { why: 'removed', purge_at_once: true })];
    let drop = true;

    await cleanup.run();
    sent.length = 0;

    // The registry says purged; the server, whose word never came, asks for the copy again
    plan.trash = [item(clips[0], { why: 'removed', purge_at_once: true })];
    await cleanup.run();

    expect(sent.flat().map((one) => [one.media_id, one.action])).toEqual([[clips[0].mediaId, 'missing']]);
  });
});

describe('asking for the plan', () => {
  it('happens when the heartbeat says the cleanup could touch this computer; after a plan with nothing to do, not again for ten minutes unless the server comes back', async () => {
    const { cleanup, asked } = await made();

    await cleanup.due();
    expect(asked).toHaveLength(1);
    await cleanup.due();
    expect(asked).toHaveLength(1);

    cleanup.back();
    await cleanup.due();
    expect(asked).toHaveLength(2);
    expect(ASK_EVERY_MS).toBe(10 * 60 * 1000);
  });

  it('a plan that cannot be read is said once a run and changes nothing', async () => {
    const { registry, clips, cleanup, plan, errors, fail, item } = await made();
    plan.trash = [item(clips[0])];
    fail();

    await cleanup.run();

    expect(errors).toEqual([[expect.any(Error), 'cleanup.plan']]);
    expect(cleanup.status()).toMatchObject({ lastError: 'connect ECONNREFUSED', inTrash: 0, failed: 0 });
    expect(await exists(clips[0].localPath)).toBe(true);
    expect(registry.get(clips[0].mediaId)!.trashedAtIso).toBeUndefined();
  });

  it('a policy switched off is an empty plan, and nothing moves', async () => {
    const { clips, cleanup, plan, asked, item } = await made();
    plan.enabled = false;
    plan.trash = [item(clips[0])];

    await cleanup.run();

    expect(asked).toHaveLength(1);
    expect(await exists(clips[0].localPath)).toBe(true);
    expect(cleanup.status().inTrash).toBe(0);
  });

  it('a long list is said in batches of a hundred', async () => {
    const { cleanup, plan, sent } = await made();
    plan.put_back = Array.from({ length: 250 }, (_, index) => ({ media_id: `MED-X${index}`, trash_path: `/nowhere/${index}.mp4`, path: `/nowhere/${index}.mp4` }));

    await cleanup.run();

    expect(sent.map((batch) => batch.length)).toEqual([100, 100, 50]);
    expect(REPORT_BATCH).toBe(100);
  });
});

// ---------------------------------------------------------------- the trash is nobody else's business

describe('the trash folder', () => {
  it('is not looked into by the observer, so a copy in it is never taken for one put in the folder or for one deleted', async () => {
    const root = await aFolder();
    await aFile(path.join(root, 'Gate 1 Trash', 'NAIROBI-2027', 'A1B2C30 C0001.MP4'));
    await aFile(path.join(root, 'Day 1', 'C0009.MP4'));

    const seen = await scanWorkingFolder(root, ['mp4'], undefined, [TRASH_FOLDER]);

    expect(seen.found.map((one) => one.path)).toEqual([path.join(root, 'Day 1', 'C0009.MP4')]);
  });

  it('has a name any system takes for a folder, and a clip’s tag before its own name', () => {
    expect(safeFolderName('NAIROBI 2027/Day:1')).toBe('NAIROBI 2027-Day-1');
    expect(safeFolderName('.hidden')).toBe('meeting-hidden');
    expect(safeFolderName('')).toBe('meeting-x');
    expect(path.basename(trashFileOf('/work', 'NAIROBI-2027', 'A1B2C30', 'C0001.MP4'))).toBe('A1B2C30 C0001.MP4');
  });
});
