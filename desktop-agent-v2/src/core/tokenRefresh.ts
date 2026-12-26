/**
 * A sign-in token runs out after an hour. The agent replaces it before that
 * happens, and once more when the server refuses it, so that a copy session in
 * progress keeps registering clips. Only a refusal from the server itself ends
 * the sign-in; being offline does not.
 */
export type TokenState = {
  token: string;
  expiresAtMs: number;
  lifetimeMs: number;
};

export type RenewedToken = { token: string; expiresAtMs: number; lifetimeMs: number };

/**
 * Why a renewal did not happen. `refused` means the person has to sign in
 * again; anything else may pass on its own.
 */
export type RenewalFailure = { kind: 'refused' | 'unavailable'; reason: string };

/** The token is replaced after half its life, and never less than this before it runs out. */
const MIN_MARGIN_MS = 2 * 60_000;

/** A renewal that could not reach the server is not tried again at once. */
const RETRY_AFTER_MS = 30_000;

/** A request refused right after a renewal left before that renewal; it is not given another. */
const JUST_RENEWED_MS = 10_000;

export function shouldRefresh(state: TokenState | null, nowMs: number = Date.now()): boolean {
  if (!state) return false;

  return nowMs >= state.expiresAtMs - Math.max(state.lifetimeMs / 2, MIN_MARGIN_MS);
}

/**
 * Reads the outcome of a renewal request. Only the server saying who the
 * person is no longer allowed ends the sign-in; a server that is down, busy
 * or unreachable does not.
 */
export function classifyRenewalError(error: { response?: { status?: number } } | undefined | null): RenewalFailure {
  const status = error?.response?.status;

  if (status === 401) return { kind: 'refused', reason: 'token_unusable' };
  if (status === 403) return { kind: 'refused', reason: 'account_not_active' };

  return { kind: 'unavailable', reason: status ? `server_${status}` : 'network' };
}

/**
 * Keeps one usable token for the whole agent. Renewals are single-flight:
 * ten tasks that are refused at the same moment cause one request.
 */
export type TokenRefreshDeps = {
  /** The token the agent holds now, if any. */
  read: () => Promise<TokenState | null>;
  /** Asks the server for a new token in place of this one. */
  renew: (token: string) => Promise<RenewedToken | RenewalFailure>;
  /** Keeps the new token where the agent will find it. */
  save: (state: TokenState) => Promise<void>;
  /** The person has to sign in again; the token is given up. */
  signedOut: (reason: string) => Promise<void> | void;
  nowMs?: () => number;
};

export class TokenRefresher {
  private inflight: Promise<boolean> | null = null;
  private lastSuccessMs = 0;
  private retryAtMs = 0;
  private readonly nowMs: () => number;

  constructor(private deps: TokenRefreshDeps) {
    this.nowMs = deps.nowMs ?? (() => Date.now());
  }

  /** Replaces the token ahead of time once it is past half its life. True when a token can be used. */
  async ensureFresh(): Promise<boolean> {
    const state = await this.deps.read();

    if (!state) return false;
    if (!shouldRefresh(state, this.nowMs())) return true;

    return this.renew(state);
  }

  /** The server refused the token a request was sent with. */
  async afterUnauthorized(): Promise<boolean> {
    const state = await this.deps.read();

    if (!state) return false;
    // The renewal that just finished already replaced the token that was refused
    if (this.nowMs() - this.lastSuccessMs < JUST_RENEWED_MS) return true;

    return this.renew(state);
  }

  private async renew(state: TokenState): Promise<boolean> {
    if (this.inflight) return this.inflight;
    if (this.nowMs() < this.retryAtMs) return false;

    this.inflight = this.renewNow(state);

    try {
      return await this.inflight;
    } finally {
      this.inflight = null;
    }
  }

  private async renewNow(state: TokenState): Promise<boolean> {
    const result = await this.deps.renew(state.token);

    if ('kind' in result) {
      if (result.kind === 'refused') {
        await this.deps.signedOut(result.reason);
      } else {
        this.retryAtMs = this.nowMs() + RETRY_AFTER_MS;
      }

      return false;
    }

    const next: TokenState = { token: result.token, expiresAtMs: result.expiresAtMs, lifetimeMs: result.lifetimeMs };

    await this.deps.save(next);
    this.lastSuccessMs = this.nowMs();

    return true;
  }
}
