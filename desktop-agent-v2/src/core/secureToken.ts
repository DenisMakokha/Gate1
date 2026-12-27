import { promises as fs } from 'fs';
import { KEYTAR_ACCOUNT_TOKEN, KEYTAR_ACCOUNT_TOKEN_EXPIRY, KEYTAR_SERVICE } from './constants';

// The agent's sign-in, and where it is kept (04, section 3): with the operating system's own
// safe storage, through Electron's safeStorage, instead of the key ring library used before.
// On a system that offers no safe place (Linux without a key ring) the session stays in memory
// only, and the person signs in again after each restart.

export type SafeStorage = {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

/** The one file the session lives in, when it lives anywhere. */
export type SessionFile = {
  read(): Promise<Buffer | null>;
  write(content: Buffer): Promise<void>;
  remove(): Promise<void>;
};

export type SavedSession = { token: string; expiryIso: string };

export type SessionKeeper = {
  /** `system`: encrypted by the operating system and kept on disk. `memory`: this run only. */
  readonly keptIn: 'system' | 'memory';
  save(session: SavedSession): Promise<void>;
  load(): Promise<SavedSession | null>;
  clear(): Promise<void>;
};

/** The session in one file, written whole each time. */
export function fileSession(filePath: string): SessionFile {
  return {
    read: () => fs.readFile(filePath).catch(() => null),
    write: async (content) => {
      await fs.writeFile(`${filePath}.new`, content, { mode: 0o600 });
      await fs.rename(`${filePath}.new`, filePath);
    },
    remove: async () => {
      await fs.rm(filePath, { force: true });
    },
  };
}

export function createSessionKeeper({ safe, file }: { safe: SafeStorage; file: SessionFile }): SessionKeeper {
  const keptIn = safe.isEncryptionAvailable() ? 'system' : 'memory';
  let inMemory: SavedSession | null = null;

  return {
    keptIn,

    async save(session) {
      if (keptIn === 'system') {
        await file.write(safe.encryptString(JSON.stringify(session)));
      } else {
        inMemory = session;
      }
    },

    async load() {
      if (keptIn !== 'system') return inMemory;

      const content = await file.read();

      if (!content || content.length === 0) return null;

      try {
        const session = JSON.parse(safe.decryptString(content));

        return typeof session?.token === 'string' && typeof session?.expiryIso === 'string' ? session : null;
      } catch {
        // Not readable any more: another system account, or a key ring that changed. The person signs in again.
        return null;
      }
    },

    async clear() {
      inMemory = null;
      await file.remove();
    },
  };
}

export type KeyRing = {
  getPassword(service: string, account: string): Promise<string | null>;
  deletePassword(service: string, account: string): Promise<unknown>;
};

/**
 * Brings a session the older agent kept in the key ring into the safe storage, once, and
 * forgets it there. Nothing is touched when there is a session already, or no safe place to
 * put one, or nothing in the key ring.
 */
export async function moveFromKeyRing(
  keeper: SessionKeeper,
  keyRing: KeyRing | null,
  names: { service: string; token: string; expiry: string } = { service: KEYTAR_SERVICE, token: KEYTAR_ACCOUNT_TOKEN, expiry: KEYTAR_ACCOUNT_TOKEN_EXPIRY },
): Promise<'moved' | 'nothing-to-move' | 'already-kept' | 'no-safe-place' | 'no-key-ring'> {
  if (!keyRing) return 'no-key-ring';
  if (keeper.keptIn !== 'system') return 'no-safe-place';
  if (await keeper.load()) return 'already-kept';

  const token = await keyRing.getPassword(names.service, names.token);
  const expiryIso = await keyRing.getPassword(names.service, names.expiry);

  if (!token || !expiryIso) return 'nothing-to-move';

  await keeper.save({ token, expiryIso });
  await keyRing.deletePassword(names.service, names.token);
  await keyRing.deletePassword(names.service, names.expiry);

  return 'moved';
}

// The app's one keeper. Configured once at start, before any session is read.

let keeper: SessionKeeper | null = null;

export function configureTokenStorage(deps: { safe: SafeStorage; file: SessionFile }): SessionKeeper {
  keeper = createSessionKeeper(deps);

  return keeper;
}

/** Where the session is kept: `null` until the app has configured it. */
export function tokenStorage(): SessionKeeper | null {
  return keeper;
}

function configured(): SessionKeeper {
  if (!keeper) throw new Error('Token storage was not configured: configureTokenStorage must run before any session is read');

  return keeper;
}

export async function setToken(token: string, expiryIso: string): Promise<void> {
  await configured().save({ token, expiryIso });
}

export async function getToken(): Promise<SavedSession | null> {
  return configured().load();
}

export async function clearToken(): Promise<void> {
  await configured().clear();
}

export function isTokenExpired(expiryIso: string, nowMs: number = Date.now()): boolean {
  const t = Date.parse(expiryIso);
  if (Number.isNaN(t)) return true;
  return t <= nowMs;
}
