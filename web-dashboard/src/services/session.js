// The dashboard's sign-in token: where it is kept, and when it is replaced.
// A token runs out after an hour. It is replaced after half its life, and once
// more when the server refuses it, so that nobody is signed out in the middle
// of their work. Only the server itself ending the sign-in signs the person out.

const TOKEN_KEY = 'token';
const EXPIRES_AT_KEY = 'token_expires_at';
const LIFETIME_KEY = 'token_lifetime_ms';
const USER_KEY = 'user';

// A token is replaced after half its life, and at the latest this long before it runs out.
const MIN_MARGIN_MS = 2 * 60_000;

const DEFAULT_LIFETIME_MS = 60 * 60_000;

/**
 * The stored sign-in, if any. A token stored before the expiry was recorded has none.
 */
export function readSession(storage = localStorage) {
  const token = storage.getItem(TOKEN_KEY);
  if (!token) return null;

  return {
    token,
    expiresAtMs: Number(storage.getItem(EXPIRES_AT_KEY)) || null,
    lifetimeMs: Number(storage.getItem(LIFETIME_KEY)) || null,
  };
}

/** Stores a token and how long the server said it lasts. */
export function keepSession(storage, authorization) {
  const lifetimeMs = authorization.expires_in * 1000;

  storage.setItem(TOKEN_KEY, authorization.token);
  storage.setItem(EXPIRES_AT_KEY, String(Date.now() + lifetimeMs));
  storage.setItem(LIFETIME_KEY, String(lifetimeMs));
}

/** Forgets the sign-in and the person stored with it. */
export function endSession(storage) {
  [TOKEN_KEY, EXPIRES_AT_KEY, LIFETIME_KEY, USER_KEY].forEach((key) => storage.removeItem(key));
}

/** True when the token should be replaced before it runs out. */
export function shouldRefresh(session, nowMs = Date.now()) {
  if (!session) return false;

  // Without a recorded expiry the token may run out at any moment
  if (!session.expiresAtMs) return true;

  const lifetimeMs = session.lifetimeMs || DEFAULT_LIFETIME_MS;

  return nowMs >= session.expiresAtMs - Math.max(lifetimeMs / 2, MIN_MARGIN_MS);
}

/**
 * Replaces the token when needed. Several requests refused at the same moment
 * cause one call to the server.
 */
export function createSessionKeeper({ storage = localStorage, renewRequest, onSignedOut, now = Date.now }) {
  let inflight = null;

  /** Asks the server for a new token in place of the stored one. Null when there is none to use. */
  async function renew() {
    const session = readSession(storage);
    if (!session) return null;
    if (inflight) return inflight;

    inflight = (async () => {
      try {
        const authorization = await renewRequest(session.token);

        keepSession(storage, authorization);

        return authorization;
      } catch (error) {
        const status = error?.response?.status;

        // The server saying the token or the account is no longer accepted ends the sign-in;
        // a server that is down, busy or unreachable does not
        if (status === 401 || status === 403) {
          endSession(storage);
          await onSignedOut(status === 403 ? 'account_not_active' : 'token_unusable');
        }

        return null;
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  }

  return {
    renew,
    /** Replaces the token once it is past half its life. True while a token can be used. */
    async keepFresh() {
      const session = readSession(storage);

      if (!session) return false;
      if (!shouldRefresh(session, now())) return true;

      return (await renew()) !== null;
    },
  };
}
