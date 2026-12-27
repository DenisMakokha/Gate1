// Where the agent finds its server (04, section 3). The address is a setting since the venue
// has its own NAS: a new install is asked for it, and an install that already talked to the
// cloud before the address became a setting keeps doing so.

/** What a new install is offered: the venue's server answers at this name. */
export const DEFAULT_SERVER_URL = 'https://gate1.local';

/** The server the agent was fixed to before its address became a setting. */
export const LEGACY_SERVER_URL = 'https://api.gate1.cloud';

export type ServerAddress =
  | { ok: true; url: string }
  | { ok: false; reason: 'empty' | 'no-host' | 'not-https' | 'has-credentials' | 'has-path' };

/**
 * Reads what a person typed: a name or an address, with or without `https://`.
 * The server answers at its root, so a path is a mistake worth naming; a port is allowed.
 */
export function normalizeServerUrl(input: string): ServerAddress {
  let text = input.trim();

  if (!text) return { ok: false, reason: 'empty' };

  // A space in the middle is a pasted label, not an address
  if (/\s/.test(text)) return { ok: false, reason: 'no-host' };

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    text = `https://${text}`;
  }

  let parsed: URL;

  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, reason: 'no-host' };
  }

  if (parsed.protocol !== 'https:') return { ok: false, reason: 'not-https' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'has-credentials' };

  // The old address ended in /api; it is accepted and dropped, since the API hangs off the root
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');

  if (path) return { ok: false, reason: 'has-path' };

  return { ok: true, url: parsed.origin };
}

/** Where the server's API hangs off its address. */
export function apiUrlFor(serverUrl: string): string {
  return `${serverUrl}/api`;
}

/** The authority this install trusted, when it has trusted one. */
export type CertificatePin = {
  /** The authority's certificate, in PEM: what every later connection is verified against */
  caPem: string;
  /** As the NAS prints it, for the person to compare again if ever needed */
  fingerprint: string;
  trustedAtIso: string;
};

export type ServerSettings = {
  serverUrl?: string;
  certificate?: CertificatePin;
  /** The API address as it was stored before the address became a setting */
  apiUrl?: string;
};

/**
 * The server address to settle on when the agent starts:
 * the one already set; else the cloud, for an install that has a sign-in and so was at work
 * before addresses became settings; else none, and the first run asks for it.
 */
export function settleServerUrl(
  settings: ServerSettings,
  hasSignIn: boolean,
  nowIso: string = new Date().toISOString(),
): ServerSettings {
  if (settings.serverUrl) return settings;

  const wasAtCloud = settings.apiUrl === `${LEGACY_SERVER_URL}/api`;

  if (hasSignIn && wasAtCloud) {
    return { ...settings, serverUrl: LEGACY_SERVER_URL };
  }

  return settings;
}
