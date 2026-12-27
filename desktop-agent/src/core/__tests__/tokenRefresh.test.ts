import { describe, expect, it, vi } from 'vitest';
import {
  TokenRefresher,
  classifyRenewalError,
  shouldRefresh,
  type RenewalFailure,
  type RenewedToken,
  type TokenRefreshDeps,
  type TokenState,
} from '../tokenRefresh';

const HOUR_MS = 60 * 60_000;

function token(overrides: Partial<TokenState> = {}): TokenState {
  // Issued now, lasts an hour
  return { token: 'old', expiresAtMs: Date.now() + HOUR_MS, lifetimeMs: HOUR_MS, ...overrides };
}

describe('shouldRefresh', () => {
  it('keeps a token that is younger than half its life', () => {
    const issuedAt = 1_000_000_000;

    expect(shouldRefresh(token({ expiresAtMs: issuedAt + HOUR_MS }), issuedAt + 29 * 60_000)).toBe(false);
  });

  it('replaces a token once half its life has passed', () => {
    const issuedAt = 1_000_000_000;

    expect(shouldRefresh(token({ expiresAtMs: issuedAt + HOUR_MS }), issuedAt + 31 * 60_000)).toBe(true);
  });

  it('always leaves at least two minutes before the token runs out, however short its life', () => {
    const issuedAt = 1_000_000_000;

    expect(shouldRefresh(token({ expiresAtMs: issuedAt + 3 * 60_000, lifetimeMs: 3 * 60_000 }), issuedAt + 90_000)).toBe(true);
  });

  it('replaces a token that has already run out', () => {
    expect(shouldRefresh(token({ expiresAtMs: 1_000_000 }), 1_000_001)).toBe(true);
  });

  it('has nothing to replace without a token', () => {
    expect(shouldRefresh(null, 1_000_000)).toBe(false);
  });
});

describe('classifyRenewalError', () => {
  it('a token the server no longer accepts ends the sign-in', () => {
    expect(classifyRenewalError({ response: { status: 401 } })).toEqual({ kind: 'refused', reason: 'token_unusable' });
  });

  it('an account that was switched off ends the sign-in', () => {
    expect(classifyRenewalError({ response: { status: 403 } })).toEqual({ kind: 'refused', reason: 'account_not_active' });
  });

  it.each([undefined, 429, 500, 502, 503])('a server that is unreachable or struggling (%s) does not', (status) => {
    expect(classifyRenewalError({ response: status ? { status } : undefined }).kind).toBe('unavailable');
  });
});

describe('TokenRefresher', () => {
  const newToken: RenewedToken = { token: 'new', expiresAtMs: Date.now() + HOUR_MS, lifetimeMs: HOUR_MS };
  const unreachable: RenewalFailure = { kind: 'unavailable', reason: 'network' };

  /** A refresher over a token stored in memory, as the agent keeps it in the system keychain. */
  function setup(overrides: Partial<TokenRefreshDeps> = {}, initial: TokenState | null = token()) {
    let stored = initial;
    const signedOut = vi.fn(async (_reason: string) => {
      stored = null;
    });
    const { renew: renewImpl, ...rest } = overrides;
    const renew = vi.fn<TokenRefreshDeps['renew']>(renewImpl ?? (async () => newToken));

    const refresher = new TokenRefresher({
      read: async () => stored,
      renew,
      save: async (state) => {
        stored = state;
      },
      signedOut,
      ...rest,
    });

    return { refresher, renew, signedOut, stored: () => stored };
  }

  it('leaves a young token alone', async () => {
    const { refresher, renew, stored } = setup();

    expect(await refresher.ensureFresh()).toBe(true);
    expect(renew).not.toHaveBeenCalled();
    expect(stored()?.token).toBe('old');
  });

  it('replaces a token that is due and keeps the new one', async () => {
    const { refresher, renew, stored } = setup({}, token({ expiresAtMs: Date.now() + 10 * 60_000 }));

    expect(await refresher.ensureFresh()).toBe(true);
    expect(stored()?.token).toBe('new');
    expect(stored()?.expiresAtMs).toBe(newToken.expiresAtMs);

    // The new token is young, so it is left alone
    expect(await refresher.ensureFresh()).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('renews once when several tasks need it at the same moment', async () => {
    let finish!: (value: RenewedToken) => void;
    const pending = new Promise<RenewedToken>((resolve) => {
      finish = resolve;
    });
    const { refresher, renew } = setup({ renew: () => pending });

    const tasks = [refresher.afterUnauthorized(), refresher.afterUnauthorized(), refresher.afterUnauthorized()];
    finish(newToken);

    expect(await Promise.all(tasks)).toEqual([true, true, true]);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('does not renew again for a request that was refused just after a renewal', async () => {
    const { refresher, renew } = setup();

    expect(await refresher.afterUnauthorized()).toBe(true);
    expect(await refresher.afterUnauthorized()).toBe(true);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('ends the sign-in when the server refuses the token, and says so', async () => {
    const { refresher, signedOut, stored } = setup({
      renew: async () => ({ kind: 'refused', reason: 'token_unusable' }),
    });

    expect(await refresher.afterUnauthorized()).toBe(false);
    expect(signedOut).toHaveBeenCalledWith('token_unusable');
    expect(stored()).toBeNull();
    expect(await refresher.ensureFresh()).toBe(false);
  });

  it('keeps the token and the sign-in when the server cannot be reached', async () => {
    const { refresher, signedOut, stored } = setup({ renew: async () => unreachable });

    expect(await refresher.afterUnauthorized()).toBe(false);
    expect(signedOut).not.toHaveBeenCalled();
    expect(stored()?.token).toBe('old');
  });

  it('waits before trying an unreachable server again', async () => {
    let now = 5_000_000;
    let stored: TokenState | null = token({ expiresAtMs: now + 60_000 });
    const renew = vi.fn<TokenRefreshDeps['renew']>(async () => unreachable);

    const refresher = new TokenRefresher({
      read: async () => stored,
      renew,
      save: async (state) => {
        stored = state;
      },
      signedOut: async () => undefined,
      nowMs: () => now,
    });

    expect(await refresher.ensureFresh()).toBe(false);
    now += 10_000;
    expect(await refresher.ensureFresh()).toBe(false);
    expect(renew).toHaveBeenCalledTimes(1);

    now += 60_000;
    expect(await refresher.ensureFresh()).toBe(false);
    expect(renew).toHaveBeenCalledTimes(2);
  });
});
