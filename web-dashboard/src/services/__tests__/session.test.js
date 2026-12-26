import { describe, expect, it, vi } from 'vitest';
import { createSessionKeeper, endSession, keepSession, readSession, shouldRefresh } from '../session';

const HOUR_MS = 60 * 60_000;

function storageWith(initial = {}) {
  const map = new Map(Object.entries(initial));

  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
  };
}

const renewed = { authorization: { token: 'new', type: 'bearer', expires_in: HOUR_MS / 1000 } };
const refusal = (status) => ({ response: { status } });

describe('the stored sign-in', () => {
  it('is absent when no token was kept', () => {
    expect(readSession(storageWith())).toBeNull();
  });

  it('keeps the token with the moment it runs out and how long it lasts', () => {
    const now = 1_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const storage = storageWith();

    keepSession(storage, renewed.authorization);

    expect(readSession(storage)).toEqual({ token: 'new', expiresAtMs: now + HOUR_MS, lifetimeMs: HOUR_MS });
  });

  it('has no expiry for a token kept before the expiry was recorded', () => {
    expect(readSession(storageWith({ token: 'old' }))).toEqual({ token: 'old', expiresAtMs: null, lifetimeMs: null });
  });

  it('is forgotten together with the person', () => {
    const storage = storageWith({ token: 'old', token_expires_at: '1', token_lifetime_ms: '1', user: '{}' });

    endSession(storage);

    expect([storage.getItem('token'), storage.getItem('user')]).toEqual([null, null]);
    expect(storage.getItem('token_expires_at')).toBeNull();
    expect(storage.getItem('token_lifetime_ms')).toBeNull();
  });
});

describe('shouldRefresh', () => {
  const issuedAt = 2_000_000_000;

  it('leaves a token alone before half its life has passed', () => {
    const session = { token: 'old', expiresAtMs: issuedAt + HOUR_MS, lifetimeMs: HOUR_MS };

    expect(shouldRefresh(session, issuedAt + 29 * 60_000)).toBe(false);
  });

  it('replaces it once half its life has passed', () => {
    const session = { token: 'old', expiresAtMs: issuedAt + HOUR_MS, lifetimeMs: HOUR_MS };

    expect(shouldRefresh(session, issuedAt + 31 * 60_000)).toBe(true);
  });

  it('always leaves at least two minutes before the token runs out, however short its life', () => {
    const session = { token: 'old', expiresAtMs: issuedAt + 3 * 60_000, lifetimeMs: 3 * 60_000 };

    expect(shouldRefresh(session, issuedAt + 90_000)).toBe(true);
  });

  it('replaces a token whose expiry was never recorded, so that it becomes known', () => {
    expect(shouldRefresh({ token: 'old', expiresAtMs: null, lifetimeMs: null }, issuedAt)).toBe(true);
  });

  it('has nothing to replace without a token', () => {
    expect(shouldRefresh(null, issuedAt)).toBe(false);
  });
});

describe('createSessionKeeper', () => {
  function setup({ stored, renew } = {}) {
    const storage = storageWith(stored ?? { token: 'old', token_expires_at: String(Date.now() + HOUR_MS), token_lifetime_ms: String(HOUR_MS) });
    const onSignedOut = vi.fn();
    const renewRequest = vi.fn(renew ?? (async () => renewed.authorization));

    const keeper = createSessionKeeper({ storage, renewRequest, onSignedOut });

    return { keeper, storage, onSignedOut, renewRequest };
  }

  it('leaves a young token alone', async () => {
    const { keeper, renewRequest } = setup();

    expect(await keeper.keepFresh()).toBe(true);
    expect(renewRequest).not.toHaveBeenCalled();
  });

  it('replaces a token that is past half its life, and keeps the new one', async () => {
    const { keeper, storage } = setup({ stored: { token: 'old', token_expires_at: String(Date.now() + 10 * 60_000), token_lifetime_ms: String(HOUR_MS) } });

    expect(await keeper.keepFresh()).toBe(true);
    expect(readSession(storage).token).toBe('new');

    // The new token is young, so it is left alone
    expect(await keeper.keepFresh()).toBe(true);
  });

  it('asks once when several requests are refused at the same moment', async () => {
    const { keeper, renewRequest } = setup();

    expect(await Promise.all([keeper.renew(), keeper.renew(), keeper.renew()])).toHaveLength(3);
    expect(renewRequest).toHaveBeenCalledTimes(1);
  });

  it('sends the token being replaced', async () => {
    const { keeper, renewRequest } = setup();

    await keeper.renew();

    expect(renewRequest).toHaveBeenCalledWith('old');
  });

  it.each([401, 403])('ends the sign-in when the server answers %s, and says why', async (status) => {
    const { keeper, storage, onSignedOut } = setup({ renew: async () => Promise.reject(refusal(status)) });

    expect(await keeper.renew()).toBeNull();
    expect(readSession(storage)).toBeNull();
    expect(onSignedOut).toHaveBeenCalledWith(status === 403 ? 'account_not_active' : 'token_unusable');
  });

  it.each([undefined, 429, 500, 503])('keeps the sign-in when the server is unreachable or struggling (%s)', async (status) => {
    const { keeper, storage, onSignedOut } = setup({ renew: async () => Promise.reject(status ? refusal(status) : new Error('Network Error')) });

    expect(await keeper.renew()).toBeNull();
    expect(readSession(storage).token).toBe('old');
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it('has nothing to renew without a token', async () => {
    const { keeper, renewRequest } = setup({ stored: {} });

    expect(await keeper.renew()).toBeNull();
    expect(await keeper.keepFresh()).toBe(false);
    expect(renewRequest).not.toHaveBeenCalled();
  });
});
