import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Drive } from '../drives';
import { LARGE_FILE_BYTES } from '../ingest/engine';
import { ClipRegistry, inProcessRunner, Ingest, ReportLine, workerRunner, type IngestDeps, type IngestView, type Job, type Report } from '../ingest';

const MB = 1024 * 1024;
let root = '';
let card = '';
let work = '';
let data = '';

const at = (...parts: string[]) => join(...parts);
const sha = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const written = async (path: string, content: Buffer | string) => {
  await fs.mkdir(join(path, '..'), { recursive: true });
  await fs.writeFile(path, content);
};
const list = async (folder: string): Promise<string[]> => (await fs.readdir(folder)).sort();
const refused = (status: number, error: string, message = `${error}.`) => Object.assign(new Error('refused'), { response: { status, data: { error, message } } });
const down = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
const realList = {
  readdir: async (target: string) => (await fs.readdir(target, { withFileTypes: true })).map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() })),
  stat: async (target: string) => fs.stat(target),
};

const sd014: Drive = {
  id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: '', fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000,
  removable: true, bus: 'sd', device: null, serial: null,
};
const known = { id: 31, label: 'SD-014' };
const place = () => at(work, '2027-01-NAIROBI', 'SD-014', 'DCIM', '100MEDIA');
/** A, its sidecar, and B: 31,000 bytes in all */
const A = 'DCIM/100MEDIA/A.MP4';
const B = 'DCIM/100MEDIA/B.MOV';

type Server = {
  calls: { start: Array<Record<string, unknown>>; progress: Array<[number, Record<string, unknown>]>; reports: Report[] };
  answers: { clips?: unknown; start?: Error };
  /** How the server answers reports: 'online', 'offline', or by each report */
  takes: 'online' | 'offline' | ((report: Report) => Error | null);
  offline: boolean;
};

/** The server as a computer talks to it during a copy, remembering the order of what it heard */
function server(overrides: Partial<Server> = {}): Server {
  return { calls: { start: [], progress: [], reports: [] }, answers: {}, takes: 'online', offline: false, ...overrides };
}

function depsOf(state: Server, extra: Partial<IngestDeps> = {}): IngestDeps {
  return {
    dataDir: data,
    workingRoot: () => work,
    roomMarginBytes: 0,
    api: {
      ingestStart: async (payload) => {
        state.calls.start.push(payload);
        if (state.answers.start) throw state.answers.start;

        const files = payload.files as Array<{ path: string }>;

        return {
          session: { id: 88, state: 'active' },
          clips: state.answers.clips ?? files.map((file) => ({ media_id: `MED-${file.path.slice(-5, -4)}`, source_path: file.path, already_copied: false })),
          event: { id: 7, code: '2027-01-NAIROBI', name: 'Nairobi' },
        };
      },
      ingestProgress: async (sessionId, payload) => {
        state.calls.progress.push([sessionId, payload]);

        return {};
      },
    },
    send: async (report) => {
      if (state.offline) throw down();
      const refusal = typeof state.takes === 'function' ? state.takes(report) : state.takes === 'offline' ? down() : null;

      if (refusal) throw refusal;
      state.calls.reports.push(report);

      return report.endpoint.endsWith('/finish') ? { session: { state: (report.payload as { state: string }).state }, card: { id: 31 } } : { confirmed: true };
    },
    online: () => !state.offline,
    ...extra,
  };
}

function plugged(state: Server, extra: Partial<IngestDeps> = {}) {
  const events: Array<[string, any]> = [];
  const ingest = new Ingest(depsOf(state, extra));

  for (const event of ['progress', 'file-verified', 'file-failed', 'paused', 'resumed', 'finished', 'cancelled']) ingest.on(event, (payload) => events.push([event, payload]));

  return { ingest, events, named: (name: string) => events.filter(([event]) => event === name).map(([, payload]) => payload) };
}

/** A runner that brings A and its sidecar in, then does something (the card goes, usually), and only then turns to B */
function runnerAfterA(state: Server, leave: (ingest: Ingest) => Promise<void>, extra: Partial<IngestDeps> = {}) {
  let ingest!: Ingest;
  let once = false;
  const made = plugged(state, {
    ...extra,
    runner: async (jobs: Job[], hooks, signal) => {
      const ofB = (job: Job) => job.name === B;
      // A and what travels with it are whole and said before anything happens
      const said = await inProcessRunner(jobs.filter((job) => !ofB(job)), hooks, signal);

      await settledTurns();
      // Once: a copy that goes on again is not interrupted a second time
      if (!once) {
        once = true;
        await leave(ingest);
      }

      return [...said, ...(await inProcessRunner(jobs.filter(ofB), hooks, signal))];
    },
  });

  ingest = made.ingest;

  return made;
}

/** Lets what was said of the last file reach the session */
const settledTurns = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

const recordOnDisk = async () => JSON.parse(await fs.readFile(at(data, 'ingest-session.json'), 'utf8'));
const noRecord = () => existsSync(at(data, 'ingest-session.json')) === false;

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'gate1-session-'));
  card = at(root, 'card');
  work = at(root, 'work');
  data = at(root, 'data');
  await fs.mkdir(card);
  await fs.mkdir(work);
  sd014.mountPoint = card;
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
});

const clips = async (bBytes = 20_000) => {
  await written(at(card, 'DCIM', '100MEDIA', 'A.MP4'), Buffer.alloc(10_000, 1));
  await written(at(card, 'DCIM', '100MEDIA', 'A.JPG'), Buffer.alloc(1_000, 2));
  await written(at(card, ...B.split('/')), Buffer.alloc(bBytes, 3));
};

describe('a copy session', () => {
  it('writes down what the computer holds as each clip is verified, before the server hears of it', async () => {
    await clips();
    const state = server();
    const registry = new ClipRegistry(at(data, 'clips.json'));
    // Never loaded by hand: the first clips come in together, and the file is read once
    const { ingest } = plugged(state, { registry });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    // The server goes before it hears of any clip
    state.offline = true;
    await ingest.settled();
    expect(state.calls.reports).toEqual([]);

    expect(registry.all().map((clip) => [clip.mediaId, clip.path, clip.size, clip.volumeId, clip.eventCode, clip.sidecars.length, clip.clearedFromCardAtIso ?? null]).sort()).toEqual([
      ['MED-A', A, 10_000, sd014.id, '2027-01-NAIROBI', 1, null],
      ['MED-B', B, 20_000, sd014.id, '2027-01-NAIROBI', 0, null],
    ]);
    expect(registry.get('MED-A')).toMatchObject({ localPath: at(place(), 'A.MP4').replace(/\\/g, '/'), sha256: sha(Buffer.alloc(10_000, 1)), sidecars: [{ path: 'DCIM/100MEDIA/A.JPG', localPath: at(place(), 'A.JPG').replace(/\\/g, '/') }] });
    expect(JSON.parse(await fs.readFile(at(data, 'clips.json'), 'utf8')).clips).toHaveLength(2);
  });

  it('copies a card, says each clip as it is verified and the session over after all of them, keeping the card\'s layout under the meeting and the card', async () => {
    await clips();
    const state = server();
    const { ingest, named } = plugged(state);

    const begun = await ingest.start(sd014, known);
    await ingest.settled();

    expect(begun).toMatchObject({ ok: true, view: { state: 'copying', files: 2, bytesTotal: 31_000 } });
    expect(state.calls.start[0]).toMatchObject({ sd_card_id: 31, files: [{ path: A, name: 'A.MP4', size: 10_000, mtime: expect.any(Number) }, { path: B, name: 'B.MOV', size: 20_000 }] });
    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(sha(await fs.readFile(at(work, '2027-01-NAIROBI', 'SD-014', ...A.split('/'))))).toBe(sha(Buffer.alloc(10_000, 1)));

    // The line keeps the order: every clip before the session is said to be over
    expect(state.calls.reports.slice(0, 2).map((report) => report.endpoint).sort()).toEqual(['/agent/clips/MED-A/copied', '/agent/clips/MED-B/copied']);
    expect(state.calls.reports.at(-1)?.endpoint).toBe('/agent/ingest-sessions/88/finish');
    expect(state.calls.reports.find((report) => report.endpoint === '/agent/clips/MED-A/copied')?.payload).toEqual({ sha256: sha(Buffer.alloc(10_000, 1)), size_bytes: 10_000, local_path: at(work, '2027-01-NAIROBI', 'SD-014', ...A.split('/')).replace(/\\/g, '/') });
    expect(state.calls.reports.at(-1)?.payload).toEqual({ state: 'completed', failed: [] });

    expect(named('file-verified').map((clip) => [clip.mediaId, clip.said, clip.sidecars.length]).sort()).toEqual([['MED-A', true, 1], ['MED-B', true, 0]]);
    expect(named('finished')).toHaveLength(1);
    expect(named('finished')[0]).toMatchObject({ state: 'done', files: 2, filesVerified: 2, filesFailed: 0, bytesTotal: 31_000, bytesDone: 31_000, current: null, outcome: { kind: 'finished', state: 'completed', saidToServer: true, verified: 2, failed: [] } });
    expect(ingest.view()?.state).toBe('done');
    expect(noRecord()).toBe(true);

    // The server hears how far the copy is, with the clip being copied named
    expect(state.calls.progress.at(-1)?.[1]).toMatchObject({ bytes_copied: 31_000, files_verified: 2, files_failed: 0 });
    expect(state.calls.progress.some(([, payload]) => payload.current_media_id === 'MED-A' || payload.current_media_id === 'MED-B')).toBe(true);

    // A copy that is over lets the next card begin
    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();
  });

  it('does not copy a clip this computer brought in before, and counts it as verified', async () => {
    await clips();
    const state = server({ answers: { clips: [
      { media_id: 'MED-A', source_path: A, already_copied: false },
      { media_id: 'MED-B', source_path: B, already_copied: true },
    ] } });
    const { ingest, named } = plugged(state);

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4']);
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/finish']);
    expect(state.calls.reports[1].payload).toEqual({ state: 'completed', failed: [] });
    expect(named('finished')[0]).toMatchObject({ filesVerified: 2, outcome: { state: 'completed', verified: 2 } });
  });

  it('keeps copying when one file cannot be read and another cannot be sized, says both, and the session is partial', async () => {
    await written(at(card, ...A.split('/')), Buffer.alloc(10_000, 1));
    await fs.mkdir(at(card, ...B.split('/')));
    await written(at(card, 'DCIM', '100MEDIA', 'C.MP4'), Buffer.alloc(30_000, 4));
    const state = server();
    const { ingest, named } = plugged(state, {
      list: {
        // The card says B is a file; it cannot be read as one
        readdir: async (target: string) => (await realList.readdir(target)).map((entry) => ({ ...entry, isDirectory: entry.isDirectory && entry.name !== 'B.MOV' })),
        stat: async (target: string) => {
          if (target.endsWith('C.MP4')) throw Object.assign(new Error('EIO: input/output error'), { code: 'EIO' });

          return fs.stat(target);
        },
      },
    });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.MP4']);
    // The file that cannot be sized is said at once, and never read; the other as it fails
    expect(named('file-failed').map((clip) => [clip.mediaId, clip.reason])).toEqual([['MED-C', 'unreadable'], ['MED-B', 'copy_failed']]);
    expect(state.calls.reports.at(-1)?.payload).toEqual({
      state: 'partial',
      failed: [
        { media_id: 'MED-B', reason: 'copy_failed', error: expect.stringContaining('EISDIR') },
        { media_id: 'MED-C', reason: 'unreadable', error: 'EIO: input/output error' },
      ],
    });
    expect(named('finished')[0]).toMatchObject({ filesVerified: 1, filesFailed: 2, outcome: { kind: 'finished', state: 'partial', saidToServer: true, verified: 1 } });
  });

  it('refuses before anything is copied when the disk has no room, with the numbers', async () => {
    await clips();
    const state = server();
    const { ingest } = plugged(state, { roomMarginBytes: 2_000, statfs: async () => ({ bavail: 1, bsize: 1000 }) });

    expect(await ingest.start(sd014, known)).toMatchObject({ ok: false, reason: 'no-room', room: { ok: false, freeBytes: 1000, neededBytes: 33_000, missingBytes: 32_000 } });
    expect(state.calls.start).toEqual([]);
    expect(await list(work)).toEqual([]);
    expect(ingest.view()).toBeNull();
  });

  it('reads the server\'s refusals as what a person can do about them, and copies nothing', async () => {
    await clips();

    for (const [error, reason] of [
      [refused(409, 'session_open'), 'session-open'],
      [refused(409, 'no_active_event'), 'no-event'],
      [refused(404, 'card_not_found'), 'unknown-card'],
      [refused(422, 'sd_card_id', 'The card must be given.'), 'refused'],
      [down(), 'unreachable'],
    ] as const) {
      const state = server({ answers: { start: error } });
      const { ingest } = plugged(state);
      const answer = await ingest.start(sd014, known);

      expect(answer).toMatchObject({ ok: false, reason });
      expect((answer as { message: string }).message).not.toEqual('');
      expect(ingest.view()).toBeNull();
    }

    const gone = server({ offline: true });
    const { ingest } = plugged(gone);

    expect(await ingest.start(sd014, known)).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(gone.calls.start).toEqual([]);
    expect(await list(work)).toEqual([]);
  });

  it('says of a card with nothing on it that there is nothing to copy, and of one card at a time', async () => {
    await written(at(card, 'notes.txt'), 'not a clip');
    const state = server();
    const { ingest } = plugged(state);

    expect(await ingest.start(sd014, known)).toMatchObject({ ok: false, reason: 'nothing-to-copy' });

    await clips();
    expect((await ingest.start(sd014, known)).ok).toBe(true);
    expect(await ingest.start({ ...sd014, id: 'OTHER:1' }, { id: 32, label: 'SD-007' })).toMatchObject({ ok: false, reason: 'busy', message: expect.stringContaining('SD-014') });
    await ingest.settled();
  });
});

describe('the card going and coming back', () => {
  it('pauses when the card is taken out, says so, and goes on with the files that remain when it is back', async () => {
    await clips();
    const state = server();
    const { ingest, named } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4']);
    expect(named('paused')[0]).toMatchObject({ state: 'paused', pausedReason: 'card-removed', filesVerified: 1, files: 2, filesFailed: 0, current: null });
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/pause']);
    expect(await recordOnDisk()).toMatchObject({ sessionId: 88, phase: 'paused', pausedReason: 'card-removed' });

    // Another card does not continue it
    expect(await ingest.cardArrived({ ...sd014, id: 'OTHER:1' })).toBeUndefined();
    expect(state.calls.reports).toHaveLength(2);

    // Back in: only what remains is read
    expect((await ingest.cardArrived(sd014), await ingest.settled(), ingest.view()?.state)).toBe('done');
    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual([
      '/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/pause', '/agent/ingest-sessions/88/resume', '/agent/clips/MED-B/copied', '/agent/ingest-sessions/88/finish',
    ]);
    expect(named('resumed')[0]).toMatchObject({ state: 'copying', filesVerified: 1 });
    expect(named('finished')[0]).toMatchObject({ outcome: { kind: 'finished', state: 'completed', verified: 2 } });
  });

  it('pauses by itself when the card\'s files vanish before the drives module sees it, and does not blame the files', async () => {
    await clips();
    const state = server();
    const { ingest, named } = runnerAfterA(state, async () => {
      // The card's remaining file is gone from under the reader; the drive is still "mounted"
      await fs.rm(at(card, ...B.split('/')));
    });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(named('paused')[0]).toMatchObject({ state: 'paused', pausedReason: 'card-removed', filesFailed: 0, filesVerified: 1 });
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/pause']);
    expect((await recordOnDisk()).clips.map((clip: { path: string; failure?: unknown }) => [clip.path, clip.failure ?? null])).toEqual([[A, null], [B, null]]);

    // The drives module says what the session found out a moment before
    await ingest.cardLeft(sd014);
    expect(named('paused')).toHaveLength(1);
  });

  it('does not go on with a file the card no longer has as it was, and says so', async () => {
    await clips();
    const state = server();
    const { ingest, named } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    // Shot over while it was away
    await written(at(card, ...B.split('/')), Buffer.alloc(25_000, 9));

    expect((await ingest.cardArrived(sd014), await ingest.settled(), ingest.view()?.state)).toBe('done');
    expect(await list(place())).toEqual(['A.JPG', 'A.MP4']);
    expect(state.calls.reports.at(-1)?.payload).toEqual({ state: 'partial', failed: [{ media_id: 'MED-B', reason: 'copy_failed', error: 'The file on the card is not the size it was when the copy began.' }] });
    expect(named('finished')[0]).toMatchObject({ outcome: { kind: 'finished', state: 'partial', verified: 1 } });
  });

  it('waits, when the disk has no room for what remains, until there is', async () => {
    await clips();
    const state = server();
    let free = 100_000;
    const { ingest, named } = runnerAfterA(state, (it) => it.cardLeft(sd014), { statfs: async () => ({ bavail: free, bsize: 1 }) });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    free = 19_000;

    expect(await ingest.resume(sd014)).toMatchObject({ ok: false, reason: 'no-room', room: { ok: false, freeBytes: 19_000, neededBytes: 20_000, missingBytes: 1_000 } });
    expect(ingest.view()).toMatchObject({ state: 'paused', pausedReason: 'no-room' });
    expect(named('paused').at(-1)).toMatchObject({ pausedReason: 'no-room' });
    expect(state.calls.reports.map((report) => report.endpoint)).not.toContain('/agent/ingest-sessions/88/resume');

    // Room was made: the rest is read
    free = 100_000;

    expect((await ingest.resume(sd014)).ok).toBe(true);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(ingest.view()).toMatchObject({ state: 'done', outcome: { kind: 'finished', state: 'completed' } });
  });
});

describe('the server gone, or ending it', () => {
  it('copies and verifies here while the server is gone, keeps the reports in order, and sends them when it is back', async () => {
    await clips();
    const state = server();
    const { ingest, named } = plugged(state);

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    state.offline = true;
    await ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(named('file-verified').map((clip) => clip.said)).toEqual([false, false]);
    expect(ingest.view()).toMatchObject({ state: 'finishing', filesVerified: 2, unsaid: 3 });
    expect(named('finished')).toEqual([]);
    expect(await JSON.parse(await fs.readFile(at(data, 'ingest-reports.json'), 'utf8'))).toHaveLength(3);

    state.offline = false;
    await ingest.flush();

    expect(state.calls.reports.slice(0, 2).map((report) => report.endpoint).sort()).toEqual(['/agent/clips/MED-A/copied', '/agent/clips/MED-B/copied']);
    expect(state.calls.reports.at(-1)?.endpoint).toBe('/agent/ingest-sessions/88/finish');
    expect(ingest.view()).toMatchObject({ state: 'done', unsaid: 0, outcome: { kind: 'finished', saidToServer: true } });
    expect(named('finished')[0]).toMatchObject({ outcome: { kind: 'finished', state: 'completed' } });
    expect(noRecord()).toBe(true);
  });

  it('ends here as soon as the server says the session is over, and says nothing more of it', async () => {
    await clips();
    const state = server({ takes: (report) => (report.endpoint.endsWith('/pause') ? refused(409, 'session_closed', 'This copy is over already.') : null) });
    const { ingest, named } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(named('cancelled')[0]).toMatchObject({ state: 'done', outcome: { kind: 'closed-elsewhere', verified: 1 } });
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied']);
    expect(noRecord()).toBe(true);

    // Nothing goes on from here
    expect(await ingest.cardArrived(sd014)).toBeUndefined();
    expect(await list(place())).toEqual(['A.JPG', 'A.MP4']);
  });

  it('does not go on with a session the server ended while the card was away', async () => {
    await clips();
    const state = server({ takes: (report) => (report.endpoint.endsWith('/resume') ? refused(409, 'session_closed') : null) });
    const { ingest } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(await ingest.resume(sd014)).toMatchObject({ ok: false, reason: 'not-paused', message: expect.stringContaining('ended on the server') });
    expect(ingest.view()).toMatchObject({ state: 'done', outcome: { kind: 'closed-elsewhere' } });
    expect(await list(place())).toEqual(['A.JPG', 'A.MP4']);
    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/pause']);
    expect(noRecord()).toBe(true);
  });

  it('stops when the person says so, and cancels the session on the server', async () => {
    await clips();
    const state = server();
    const { ingest, named } = plugged(state);

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    expect(await ingest.cancel()).toBe(true);
    await ingest.settled();

    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/ingest-sessions/88/cancel']);
    expect(named('cancelled')[0]).toMatchObject({ state: 'done', outcome: { kind: 'cancelled', saidToServer: true, verified: 0 } });
    expect(await list(place())).toEqual([]);
    expect(noRecord()).toBe(true);
    expect(await ingest.cancel()).toBe(false);
  });

  it('stops when the person says so while the card is out, and waits for the server to hear it', async () => {
    await clips();
    const state = server();
    const { ingest, named } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    state.offline = true;
    expect(await ingest.cancel()).toBe(true);

    expect(ingest.view()).toMatchObject({ state: 'cancelling', pausedReason: 'person', unsaid: 1 });
    expect(named('cancelled')[0]).toMatchObject({ state: 'cancelling', pausedReason: 'person' });
    expect(named('cancelled')[0].outcome).toBeUndefined();
    expect(await recordOnDisk()).toMatchObject({ phase: 'cancelling' });

    // A card coming in changes nothing now
    await ingest.cardArrived(sd014);
    expect(await recordOnDisk()).toMatchObject({ phase: 'cancelling' });

    state.offline = false;
    await ingest.flush();

    expect(state.calls.reports.map((report) => report.endpoint)).toEqual(['/agent/clips/MED-A/copied', '/agent/ingest-sessions/88/pause', '/agent/ingest-sessions/88/cancel']);
    expect(ingest.view()).toMatchObject({ state: 'done', outcome: { kind: 'cancelled', saidToServer: true, verified: 1 } });
    expect(noRecord()).toBe(true);
  });
});

describe('after the agent stopped', () => {
  it('finds a copy that waited for its card, and goes on with it when the card is in', async () => {
    await clips();
    const state = server();
    const { ingest } = runnerAfterA(state, (it) => it.cardLeft(sd014));

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    // The agent stops with the card out, and starts again with it in
    const later = plugged(state);

    await later.ingest.restore();

    expect(later.ingest.view()).toMatchObject({ sessionId: 88, state: 'paused', pausedReason: 'card-removed', filesVerified: 1 });
    expect(later.named('finished')).toEqual([]);

    await later.ingest.cardArrived(sd014);
    await later.ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(state.calls.reports.slice(2).map((report) => report.endpoint)).toEqual(['/agent/ingest-sessions/88/resume', '/agent/clips/MED-B/copied', '/agent/ingest-sessions/88/finish']);
    expect(later.ingest.view()).toMatchObject({ state: 'done', outcome: { kind: 'finished', state: 'completed' } });
  });

  it('takes a copy that was being made when the agent stopped as waiting for its card', async () => {
    await clips();
    const state = server();

    // The agent stopped in the middle of a copy: the record was left as it was when it began
    await fs.mkdir(data);
    await fs.writeFile(at(data, 'ingest-session.json'), JSON.stringify({
      sessionId: 88, cardId: 31, cardLabel: 'SD-014', volumeId: sd014.id, eventCode: '2027-01-NAIROBI', eventName: 'Nairobi', mountPoint: card, startedAtMs: Date.now(), phase: 'copying',
      clips: [
        { mediaId: 'MED-A', path: A, name: 'A.MP4', size: 10_000, mtime: 1, sidecars: [] },
        { mediaId: 'MED-B', path: B, name: 'B.MOV', size: 20_000, mtime: 1, sidecars: [] },
      ],
    }));

    const { ingest, named } = plugged(state);

    await ingest.restore();

    expect(ingest.view()).toMatchObject({ state: 'paused', pausedReason: 'app-restarted' });
    expect(await recordOnDisk()).toMatchObject({ phase: 'paused', pausedReason: 'app-restarted' });

    await ingest.cardArrived(sd014);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.MP4', 'B.MOV']);
    expect(named('finished')[0]).toMatchObject({ outcome: { kind: 'finished', state: 'completed', verified: 2 } });
  });

  it('closes a copy whose last word went unsent once the server takes it, and says what the server said', async () => {
    await clips();
    const state = server({ takes: (report) => (report.endpoint.endsWith('/finish') ? down() : null) });
    const { ingest } = plugged(state);

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();
    expect(ingest.view()).toMatchObject({ state: 'finishing', unsaid: 1 });

    const later = plugged(state, { send: async (report) => ({ session: { state: 'partial' } }) });

    await later.ingest.restore();

    expect(later.ingest.view()).toMatchObject({ state: 'done', unsaid: 0, outcome: { kind: 'finished', state: 'partial', saidToServer: true } });
    expect(later.named('finished')).toHaveLength(1);
    expect(noRecord()).toBe(true);
  });

  it('measures the card\'s speed for the next estimate, and knows none the first time', async () => {
    await clips();
    let clock = 1_000_000;
    const state = server();
    const { ingest } = plugged(state, { now: () => clock, measuredAfterBytes: 1000 });

    expect(await ingest.plan(sd014)).toMatchObject({ files: 2, bytes: 31_000, estimateSeconds: null, unreadable: 0, skipped: [] });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    clock += 10_000;
    await ingest.settled();

    expect(await ingest.plan(sd014)).toMatchObject({ bytes: 31_000, estimateSeconds: 10 });
    expect(JSON.parse(await fs.readFile(at(data, 'copy-rates.json'), 'utf8'))[sd014.id].bytesPerSecond).toBe(3100);
    expect(await ingest.plan({ ...sd014, id: 'OTHER:1', mountPoint: at(root, 'none') })).toMatchObject({ files: 0, bytes: 0, estimateSeconds: null, skipped: expect.any(Array) });
  });
});

describe('the report line', () => {
  it('sends in the order given and stops at the first the server does not take', async () => {
    const heard: string[] = [];
    let takes = false;
    const line = new ReportLine({ file: at(data, 'line.json'), send: async (report) => { if (!takes) throw down(); heard.push(report.endpoint); return {}; } });

    await line.add({ endpoint: '/one', payload: {} });
    expect(line.size()).toBe(1);
    takes = true;
    await line.add({ endpoint: '/two', payload: {} });

    expect(heard).toEqual(['/one', '/two']);
    expect(line.size()).toBe(0);
    expect(await fs.readdir(data)).toEqual(['line.json']);
  });

  it('drops a report the server will never take, and goes on to the next', async () => {
    const heard: string[] = [];
    const dropped: string[] = [];
    const line = new ReportLine({
      file: at(data, 'line.json'),
      send: async (report) => { if (report.endpoint === '/no') throw refused(409, 'session_closed'); heard.push(report.endpoint); return {}; },
      onDropped: (report) => dropped.push(report.endpoint),
    });

    await line.add({ endpoint: '/no', payload: {} });
    await line.add({ endpoint: '/yes', payload: {} });

    expect(heard).toEqual(['/yes']);
    expect(dropped).toEqual(['/no']);
    expect(line.size()).toBe(0);
  });

  it('finds what was waiting when the agent stopped', async () => {
    const before = new ReportLine({ file: at(data, 'line.json'), send: async () => { throw down(); } });

    await before.add({ endpoint: '/one', payload: { a: 1 } });

    const heard: Report[] = [];
    const after = new ReportLine({ file: at(data, 'line.json'), send: async (report) => { heard.push(report); return {}; } });

    await after.load();
    expect(after.size()).toBe(1);
    expect(after.has((report) => report.endpoint === '/one')).toBe(true);
    await after.flush();

    expect(heard).toEqual([expect.objectContaining({ endpoint: '/one', payload: { a: 1 } })]);
    expect(after.size()).toBe(0);
  });

  it('takes a 403 as final and a 401 as not', async () => {
    const dropped: string[] = [];
    const line = new ReportLine({ file: at(data, 'line.json'), send: async (report) => { throw refused(report.endpoint === '/no' ? 403 : 401, 'x'); }, onDropped: (report) => dropped.push(report.endpoint) });

    await line.add({ endpoint: '/no', payload: {} });
    await line.add({ endpoint: '/later', payload: {} });

    expect(dropped).toEqual(['/no']);
    expect(line.size()).toBe(1);
  });
});

describe('the copy in its own thread', () => {
  const entry = at(process.cwd(), 'dist', 'core', 'ingest', 'worker.js');

  it.skipIf(!existsSync(entry))('brings the files in from a thread, saying each as it is done, and stops when told', async () => {
    await clips();
    const state = server();
    const { ingest, named } = plugged(state, { runner: workerRunner(entry) });

    expect((await ingest.start(sd014, known)).ok).toBe(true);
    await ingest.settled();

    expect(await list(place())).toEqual(['A.JPG', 'A.MP4', 'B.MOV']);
    expect(named('file-verified')).toHaveLength(2);
    expect(named('finished')[0]).toMatchObject({ outcome: { state: 'completed' } });

    // Stopped before the thread is up: nothing is begun
    const controller = new AbortController();

    controller.abort();
    const jobs: Job[] = [{ source: at(card, ...B.split('/')), target: at(work, 'thread', 'B.MOV'), size: 20_000, name: B }];
    const stopped = await workerRunner(entry)(jobs, { onBlock: () => undefined, onCopy: () => undefined, onDone: () => undefined }, controller.signal);

    expect(stopped.map((result) => (result.ok ? 'ok' : result.reason))).toEqual(['aborted']);
    expect(await list(work)).toEqual(['2027-01-NAIROBI']);
  });
});
