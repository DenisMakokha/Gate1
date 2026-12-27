import { execFileSync } from 'child_process';
import { X509Certificate } from 'crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { get as httpsGet, createServer, type Server } from 'https';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authorityFingerprint,
  inspectServerIdentity,
  isIdentityFailure,
  isIssuedBy,
  pinnedAgent,
} from '../config/certificatePin';

// A server made the way the NAS makes its own (deploy/nas/lib.sh): an authority, and a
// certificate it issues for the name the server is asked for by.
let dir: string;
let caPem: string;
let otherCaPem: string;
let serverOptions: { key: string; cert: string };
let leaf: X509Certificate;
const running: Server[] = [];

function openssl(args: string[]): string {
  return execFileSync('openssl', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

function makeAuthority(name: string): void {
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2', '-subj', `/O=Gate 1/CN=${name}`, '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`)]);
}

/** A server answering with the given body for the authority's file (none when null), and health at /api/health. */
async function startServer(authorityBody: string | null): Promise<string> {
  const server = createServer(serverOptions, (request, response) => {
    if (request.url === '/gate1-ca.crt' && authorityBody !== null) {
      response.end(authorityBody);
    } else if (request.url === '/api/health') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'healthy' }));
    } else {
      response.statusCode = 404;
      response.end('not found');
    }
  });

  running.push(server);

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();

  if (!address || typeof address === 'string') throw new Error('the test server has no port');

  // The certificate is issued for localhost, so that is the name it is asked for by
  return `https://localhost:${address.port}`;
}

function get(url: string, agent: ReturnType<typeof pinnedAgent>): Promise<{ status: number; body: string; error?: NodeJS.ErrnoException }> {
  return new Promise((resolve) => {
    const request = httpsGet(url, { agent }, (response) => {
      let body = '';

      response.on('data', (chunk: string) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
    });

    request.on('error', (error) => resolve({ status: 0, body: '', error: error as NodeJS.ErrnoException }));
  });
}



beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gate1-pin-'));

  makeAuthority('authority');
  makeAuthority('other');
  caPem = readFileSync(join(dir, 'authority.crt'), 'utf8');
  otherCaPem = readFileSync(join(dir, 'other.crt'), 'utf8');

  // The server's certificate, issued by the authority for localhost, as make_server_certificate does
  openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-keyout', join(dir, 'server.key'), '-out', join(dir, 'server.csr'), '-subj', '/O=Gate 1/CN=localhost']);
  writeFileSync(
    join(dir, 'server.ext'),
    'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n',
  );
  openssl(['x509', '-req', '-in', join(dir, 'server.csr'), '-CA', join(dir, 'authority.crt'), '-CAkey', join(dir, 'authority.key'), '-CAcreateserial', '-out', join(dir, 'server.crt'), '-days', '2', '-sha256', '-extfile', join(dir, 'server.ext')]);

  serverOptions = { key: readFileSync(join(dir, 'server.key'), 'utf8'), cert: readFileSync(join(dir, 'server.crt'), 'utf8') };
  leaf = new X509Certificate(serverOptions.cert);
});

afterAll(async () => {
  await Promise.all(running.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  rmSync(dir, { recursive: true, force: true });
});

// The test server's authority is Gate 1's own: no computer believes it by default
const trustsNothing = async () => false;

describe('the authority the server is trusted by', () => {
  let serverUrl: string;

  beforeAll(async () => {
    serverUrl = await startServer(caPem);
  });

  it('needs no pin from a server the computer already believes, and does not read its authority', async () => {
    expect(await inspectServerIdentity(serverUrl, { trusts: async () => true })).toEqual({ ok: true, kind: 'system-trusted' });
  });

  it('prints the fingerprint exactly as the NAS prints it', () => {
    const expected = execFileSync(
      'sh',
      ['-c', 'openssl x509 -in "$1" -noout -pubkey | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | base64', 'sh', join(dir, 'authority.crt')],
      { encoding: 'utf8' },
    ).trim();

    expect(authorityFingerprint(caPem)).toBe(`sha256/${expected}`);
    expect(authorityFingerprint(otherCaPem)).not.toBe(authorityFingerprint(caPem));
  });

  it('says whether an authority issued a certificate', () => {
    expect(isIssuedBy(leaf, new X509Certificate(caPem))).toBe(true);
    expect(isIssuedBy(leaf, new X509Certificate(otherCaPem))).toBe(false);
  });

  it('reads what the server presents, and believes the authority because it issued the certificate presented', async () => {
    expect(await inspectServerIdentity(serverUrl, { trusts: trustsNothing })).toEqual({
      ok: true,
      kind: 'pinned',
      fingerprint: authorityFingerprint(caPem),
      caPem,
      validTo: leaf.validTo,
    });
  });

  it('refuses an authority the server publishes that did not issue its certificate', async () => {
    const impostor = await startServer(otherCaPem);

    expect(await inspectServerIdentity(impostor, { trusts: trustsNothing })).toEqual({ ok: false, reason: 'authority-not-issued' });
  });

  it('says when the server publishes no authority, and when nothing answers', async () => {
    const silent = await startServer(null);

    expect(await inspectServerIdentity(silent, { trusts: trustsNothing })).toEqual({ ok: false, reason: 'authority-missing' });
    expect(await inspectServerIdentity(serverUrl, { authorityPath: '/nowhere', trusts: trustsNothing })).toEqual({ ok: false, reason: 'authority-missing' });
    expect(await inspectServerIdentity('https://127.0.0.1:1', { timeoutMs: 1500, trusts: trustsNothing })).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('lets a pinned connection through, and only to the server that authority issued', async () => {
    const trusted = await get(`${serverUrl}/api/health`, pinnedAgent(caPem));

    expect(trusted.status).toBe(200);
    expect(JSON.parse(trusted.body)).toEqual({ status: 'healthy' });

    const distrusted = await get(`${serverUrl}/api/health`, pinnedAgent(otherCaPem));

    expect(distrusted.status).toBe(0);
    expect(isIdentityFailure(distrusted.error)).toBe(true);
    expect(isIdentityFailure(Object.assign(new Error('down'), { code: 'ECONNREFUSED' }))).toBe(false);
  });
});
