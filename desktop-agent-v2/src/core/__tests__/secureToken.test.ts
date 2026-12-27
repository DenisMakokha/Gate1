import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearToken,
  configureTokenStorage,
  createSessionKeeper,
  fileSession,
  getToken,
  isTokenExpired,
  moveFromKeyRing,
  setToken,
  tokenStorage,
  type KeyRing,
  type SafeStorage,
  type SavedSession,
  type SessionFile,
} from '../secureToken';

const session: SavedSession = { token: 'a.sign-in.token', expiryIso: '2026-12-27T15:00:00.000Z' };

/** A safe place made with a real cipher, so that what is written is really not the session. */
function makeSafeStorage(key = randomBytes(32)): SafeStorage {
  return {
    isEncryptionAvailable: () => true,
    encryptString(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);

      return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
    },
    decryptString(encrypted) {
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));

      decipher.setAuthTag(encrypted.subarray(12, 28));

      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

const noSafeStorage = (): SafeStorage => ({ ...makeSafeStorage(), isEncryptionAvailable: () => false });

/** A file that is only in memory, with what was written to it. */
function memoryFile(): SessionFile & { contents: Buffer | null; writes: number; removed: number } {
  const file = {
    contents: null as Buffer | null,
    writes: 0,
    removed: 0,
    async read() {
      return file.contents;
    },
    async write(content: Buffer) {
      file.contents = content;
      file.writes += 1;
    },
    async remove() {
      file.contents = null;
      file.removed += 1;
    },
  };

  return file;
}

/** A key ring that knows its service names, as a real one does. */
function keyRingWith(entries: Record<string, string>): KeyRing & { deleted: string[] } {
  const key = (service: string, account: string) => `${service}/${account}`;

  return {
    deleted: [],
    async getPassword(service, account) {
      return entries[key(service, account)] ?? null;
    },
    async deletePassword(service, account) {
      this.deleted.push(account);
      delete entries[key(service, account)];
    },
  };
}

const names = { service: 'gate1.test', token: 'jwt_token', expiry: 'jwt_token_expiry_iso' };

beforeEach(() => {
  configureTokenStorage({ safe: makeSafeStorage(), file: memoryFile() });
});

afterEach(() => {
  tokenStorage()?.clear();
});

describe('the session keeper', () => {
  it('keeps the session in a file, encrypted by the system, and finds it again after a restart', async () => {
    const file = memoryFile();
    const safe = makeSafeStorage();
    const first = createSessionKeeper({ safe, file });

    expect(first.keptIn).toBe('system');
    await first.save(session);

    expect(file.writes).toBe(1);
    expect(file.contents?.includes(Buffer.from(session.token))).toBe(false);

    const afterRestart = createSessionKeeper({ safe, file });

    expect(await afterRestart.load()).toEqual(session);
  });

  it('keeps the session in memory only where the system offers no safe place, and loses it at a restart', async () => {
    const file = memoryFile();
    const keeper = createSessionKeeper({ safe: noSafeStorage(), file });

    expect(keeper.keptIn).toBe('memory');
    await keeper.save(session);

    expect(await keeper.load()).toEqual(session);
    expect(file.writes).toBe(0);
    expect(await createSessionKeeper({ safe: noSafeStorage(), file }).load()).toBeNull();
  });

  it('forgets the session on request, on disk and in memory', async () => {
    const file = memoryFile();
    const keeper = createSessionKeeper({ safe: makeSafeStorage(), file });

    await keeper.save(session);
    await keeper.clear();

    expect(await keeper.load()).toBeNull();
    expect(file.removed).toBe(1);

    const inMemory = createSessionKeeper({ safe: noSafeStorage(), file: memoryFile() });

    await inMemory.save(session);
    await inMemory.clear();
    expect(await inMemory.load()).toBeNull();
  });

  it('treats a session it can no longer read as none, so the person signs in again', async () => {
    const file = memoryFile();

    await createSessionKeeper({ safe: makeSafeStorage(), file }).save(session);

    // The same files under another key, as after a key ring was reset
    expect(await createSessionKeeper({ safe: makeSafeStorage(), file }).load()).toBeNull();
  });

  it('writes the file whole each time, next to its place, and reads nothing where there is none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gate1-session-'));

    try {
      const file = fileSession(join(dir, 'session'));

      expect(await file.read()).toBeNull();

      await createSessionKeeper({ safe: makeSafeStorage(), file }).save(session);

      expect(readFileSync(join(dir, 'session')).includes(Buffer.from(session.token))).toBe(false);
      await file.remove();
      expect(await file.read()).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the session the older agent kept in the key ring', () => {
  it('is brought over once, and forgotten there', async () => {
    const file = memoryFile();
    const keeper = createSessionKeeper({ safe: makeSafeStorage(), file });
    const keyRing = keyRingWith({ [`${names.service}/jwt_token`]: session.token, [`${names.service}/jwt_token_expiry_iso`]: session.expiryIso });

    expect(await moveFromKeyRing(keeper, keyRing, names)).toBe('moved');
    expect(await keeper.load()).toEqual(session);
    expect(keyRing.deleted).toEqual(['jwt_token', 'jwt_token_expiry_iso']);

    expect(await moveFromKeyRing(keeper, keyRing, names)).toBe('already-kept');
  });

  it('is left alone when there is nothing to bring, no key ring, or no safe place', async () => {
    const keyRing = keyRingWith({ [`${names.service}/jwt_token`]: session.token, [`${names.service}/jwt_token_expiry_iso`]: session.expiryIso });

    expect(await moveFromKeyRing(createSessionKeeper({ safe: makeSafeStorage(), file: memoryFile() }), keyRing, { ...names, service: 'another' })).toBe('nothing-to-move');
    expect(await moveFromKeyRing(createSessionKeeper({ safe: makeSafeStorage(), file: memoryFile() }), null, names)).toBe('no-key-ring');
    expect(await moveFromKeyRing(createSessionKeeper({ safe: noSafeStorage(), file: memoryFile() }), keyRing, names)).toBe('no-safe-place');
    expect(keyRing.deleted).toEqual([]);
  });
});

describe('the functions the app calls', () => {
  it('save, give back and forget the one session', async () => {
    expect(await getToken()).toBeNull();

    await setToken(session.token, session.expiryIso);
    expect(await getToken()).toEqual(session);

    await clearToken();
    expect(await getToken()).toBeNull();
  });

  it('refuse, saying why, before the app has said where sessions live', async () => {
    vi.resetModules();

    const fresh = await import('../secureToken');

    expect(fresh.tokenStorage()).toBeNull();
    await expect(fresh.getToken()).rejects.toThrow(/not configured/);
    await expect(fresh.setToken('t', session.expiryIso)).rejects.toThrow(/not configured/);
  });

  it('knows when a session has run out', () => {
    expect(isTokenExpired(session.expiryIso, Date.parse('2026-12-27T14:59:59.000Z'))).toBe(false);
    expect(isTokenExpired(session.expiryIso, Date.parse(session.expiryIso))).toBe(true);
    expect(isTokenExpired('not a date')).toBe(true);
  });
});
