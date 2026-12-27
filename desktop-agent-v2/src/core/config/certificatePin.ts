import { createHash, createPublicKey, type KeyObject, X509Certificate } from 'crypto';
import { IncomingMessage } from 'http';
import * as https from 'https';
import * as tls from 'tls';

// The pin (04, section 3): the authority the server's certificate is issued by. Every later
// connection must present a certificate that authority issued; a mismatch is a blocking screen,
// and nothing is sent. Renewing the server certificate does not change the pin, since the
// authority stays. The fingerprint is the form the NAS prints (deploy/nas/lib.sh,
// print_fingerprints): `sha256/`, then the SHA-256 of the authority's public key in base64.

/** The authority's public key in DER, the form it is hashed in. Node gives a key object, and before version 22 a PEM string. */
function publicKeyDer(certificate: X509Certificate): Buffer {
  const given = certificate.publicKey as unknown;

  if (given && typeof given === 'object' && typeof (given as KeyObject).export === 'function') {
    return (given as KeyObject).export({ type: 'spki', format: 'der' }) as Buffer;
  }

  return createPublicKey(String(given)).export({ type: 'spki', format: 'der' }) as Buffer;
}

/** The authority's fingerprint, in the form printed on the NAS and its welcome page. */
export function authorityFingerprint(caPem: string): string {
  return `sha256/${createHash('sha256').update(publicKeyDer(new X509Certificate(caPem))).digest('base64')}`;
}

/** Whether an authority issued a certificate: its key verifies the certificate's signature. */
export function isIssuedBy(certificate: X509Certificate, authority: X509Certificate): boolean {
  try {
    return certificate.verify(authority.publicKey);
  } catch {
    return false;
  }
}

export type PresentedIdentity =
  // A server whose certificate the computer already believes: a public authority, as the cloud has
  | { ok: true; kind: 'system-trusted' }
  // A server certified by Gate 1's own authority, which no computer believes until the person says so
  | { ok: true; kind: 'pinned'; fingerprint: string; caPem: string; validTo: string }
  | { ok: false; reason: 'unreachable' | 'no-certificate' | 'authority-missing' | 'authority-not-issued' };

/** Where the server hands out its authority's certificate: the welcome page's copy of it. */
export const AUTHORITY_PATH = '/gate1-ca.crt';

/** Asks the server whether it is well, believing the computer's own authorities and nothing more. */
export async function systemTrusts(serverUrl: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const request = https.get(`${serverUrl}/api/health`, { timeout: timeoutMs, agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode !== undefined && response.statusCode < 500);
    });

    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', () => resolve(false));
  });
}

function readBody(response: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];

    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    response.on('error', reject);
  });
}

type Read = { status: number; body: string; certificate?: X509Certificate };

/** One request to the server, believing nothing it presents yet. Used only to read; the pin is applied before anything is sent. */
function readUnverified(url: string, timeoutMs: number): Promise<Read> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { rejectUnauthorized: false, timeout: timeoutMs, agent: false },
      (response) => {
        response.setTimeout(timeoutMs, () => response.destroy(new Error('timeout')));
        const socket = response.socket;
        const raw = socket instanceof tls.TLSSocket ? socket.getPeerCertificate(true).raw : null;
        const certificate = raw ? new X509Certificate(raw) : undefined;

        readBody(response)
          .then((body) => resolve({ status: response.statusCode ?? 0, body, certificate }))
          .catch(reject);
      },
    );

    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', reject);
  });
}

/**
 * What the server presents, before anything is trusted.
 *
 * First, whether the computer already believes it: a certificate from an authority the system
 * knows needs no pin, and the person is told so. Otherwise the server is read without believing
 * anything: the certificate it handed out in the handshake, and the authority's certificate it
 * publishes at `authorityPath`. That authority is believed only when its key verifies the
 * certificate the server itself presented; otherwise the published file could be anyone's.
 * Nothing is sent but reads.
 */
export async function inspectServerIdentity(
  serverUrl: string,
  {
    authorityPath = AUTHORITY_PATH,
    timeoutMs = 10_000,
    trusts = systemTrusts,
  }: { authorityPath?: string; timeoutMs?: number; trusts?: (serverUrl: string, timeoutMs: number) => Promise<boolean> } = {},
): Promise<PresentedIdentity> {
  if (await trusts(serverUrl, timeoutMs)) return { ok: true, kind: 'system-trusted' };

  let read: Read;

  try {
    read = await readUnverified(`${serverUrl}${authorityPath}`, timeoutMs);
  } catch {
    return { ok: false, reason: 'unreachable' };
  }

  if (!read.certificate) return { ok: false, reason: 'no-certificate' };

  const published = read.status === 200 ? read.body : '';

  if (!published.includes('-----BEGIN CERTIFICATE-----')) return { ok: false, reason: 'authority-missing' };

  let authority: X509Certificate;

  try {
    authority = new X509Certificate(published);
  } catch {
    return { ok: false, reason: 'authority-missing' };
  }

  if (!isIssuedBy(read.certificate, authority)) return { ok: false, reason: 'authority-not-issued' };

  return { ok: true, kind: 'pinned', fingerprint: authorityFingerprint(published), caPem: published, validTo: read.certificate.validTo };
}

/** The errors Node gives when a certificate is not issued by the authorities believed, or is out of date, or is for another name. */
const PIN_FAILURE_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
]);

/** Whether a failed connection failed because of the certificate: the server's identity is not what was trusted. */
export function isIdentityFailure(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;

  return typeof code === 'string' && PIN_FAILURE_CODES.has(code);
}

/**
 * Believes one authority and no other. A connection through it succeeds only when the server's
 * certificate chains to that authority and is for the name asked for.
 */
export function pinnedAgent(caPem: string): https.Agent {
  return new https.Agent({ ca: caPem, minVersion: 'TLSv1.2' });
}
