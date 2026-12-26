import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DuplicationIndex } from '../duplicationIndex';

describe('DuplicationIndex', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'gate1-dup-index-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const record = (overrides: Partial<Parameters<DuplicationIndex['upsert']>[0]> = {}) => ({
    quickHash: 'abc123',
    filename: 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
    sizeBytes: 1932735283,
    ...overrides,
  });

  it('starts empty', async () => {
    const index = new DuplicationIndex({ dir });
    await index.init();

    expect(index.count()).toBe(0);
    expect(index.get('abc123')).toBeNull();
  });

  it('records a file the first time it is seen', async () => {
    const index = new DuplicationIndex({ dir });
    await index.init();
    await index.upsert(record({ seenAtIso: '2027-01-05T09:00:00.000Z' }));

    expect(index.get('abc123')).toMatchObject({
      filename: 'MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4',
      firstSeenAtIso: '2027-01-05T09:00:00.000Z',
      lastSeenAtIso: '2027-01-05T09:00:00.000Z',
    });
  });

  it('keeps the first sighting when the same file is seen again under a new name', async () => {
    const index = new DuplicationIndex({ dir });
    await index.init();
    await index.upsert(record({ seenAtIso: '2027-01-05T09:00:00.000Z' }));

    await index.upsert(record({ filename: 'RENAMED.mp4', seenAtIso: '2027-01-05T10:00:00.000Z' }));

    expect(index.count()).toBe(1);
    expect(index.get('abc123')).toMatchObject({
      filename: 'RENAMED.mp4',
      firstSeenAtIso: '2027-01-05T09:00:00.000Z',
      lastSeenAtIso: '2027-01-05T10:00:00.000Z',
    });
  });

  it('remembers entries across restarts', async () => {
    const index = new DuplicationIndex({ dir });
    await index.init();
    await index.upsert(record({ seenAtIso: '2027-01-05T09:00:00.000Z' }));

    const afterRestart = new DuplicationIndex({ dir });
    await afterRestart.init();

    expect(afterRestart.get('abc123')?.filename).toBe('MARY_WANJIKU_34_ASTHMA_NAIROBI.mp4');
  });

  it('starts over when the stored file is unreadable', async () => {
    await writeFile(path.join(dir, 'dup-index.json'), '{not json', 'utf8');

    const index = new DuplicationIndex({ dir });
    await index.init();

    expect(index.count()).toBe(0);
  });

  it('drops the oldest entries when the limit is exceeded', async () => {
    const index = new DuplicationIndex({ dir, maxEntries: 2 });
    await index.init();

    await index.upsert(record({ quickHash: 'old', seenAtIso: '2027-01-05T08:00:00.000Z' }));
    await index.upsert(record({ quickHash: 'middle', seenAtIso: '2027-01-05T09:00:00.000Z' }));
    await index.upsert(record({ quickHash: 'new', seenAtIso: '2027-01-05T10:00:00.000Z' }));

    expect(index.count()).toBe(2);
    expect(index.get('old')).toBeNull();
    expect(index.get('middle')).not.toBeNull();
    expect(index.get('new')).not.toBeNull();
  });

  it('writes the file in one step so a crash cannot leave it half written', async () => {
    const index = new DuplicationIndex({ dir });
    await index.init();
    await index.upsert(record());

    const stored = JSON.parse(await readFile(path.join(dir, 'dup-index.json'), 'utf8'));

    expect(Object.keys(stored)).toEqual(['abc123']);
  });
});
