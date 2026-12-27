// A stand-in for the main process, so that the first run can be seen and tried in a browser
// while it is built. main.tsx lets it in only when Vite's development server is running and
// the address asks for it (?preview); nothing here is in what is built.
//
//   http://localhost:5173/?preview&step=2&server=public
//
//   step     1 to 5: the screen to open (AppShell.tsx)
//   machine  mac (as this Mac) or windows: the default folder, the computer's name
//   server   pinned (the usual) | public (a certificate the computer already trusts) |
//            unreachable | strange (no Gate 1 authority)
//   folder   ok | hdd | missing | share | full
//   join     approved | pending (let in at the second asking) | revoked | other | refused
import type { Defaults, Enrolment, FolderReport, ServerCheck, SignInResult, TrustResult } from '../onboarding/types';

const FINGERPRINT = 'sha256/4k9XrT2mQ8vL5wR1sY4eA6bC0dH8nG2iU7jKlM9pZab=';

const pause = (ms = 350) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a server at that address would be in the preview, by its name */
function serverAt(address: string): ServerCheck {
  const typed = address.trim();

  if (!typed) return { ok: false, reason: 'empty' };
  if (!/^https:\/\//i.test(typed)) return { ok: false, reason: 'not-https' };

  const rest = typed.replace(/^https:\/\//i, '');
  const host = rest.split(/[/?#]/)[0];

  if (!host) return { ok: false, reason: 'no-host' };
  if (/@/.test(typed)) return { ok: false, reason: 'has-credentials' };
  if (rest.length > host.length) return { ok: false, reason: 'has-path' };
  if (/unreachable|down/i.test(host)) return { ok: false, reason: 'unreachable' };
  if (/strange/i.test(host)) return { ok: false, reason: 'authority-missing' };
  if (/public|cloud/i.test(host)) return { ok: true, kind: 'system-trusted' };

  return { ok: true, kind: 'pinned', fingerprint: FINGERPRINT, validTo: 'Dec 27 12:00:00 2027 GMT' };
}

/** The folder as each case would be found on a machine */
function folderCase(name: string): (folder: string) => FolderReport {
  const cases: Record<string, (folder: string) => FolderReport> = {
    ok: (folder) => ({ folder, exists: true, freeGb: 412, diskType: 'ssd', encryption: 'on', problems: [], warnings: [], ok: true }),
    hdd: (folder) => ({ folder, exists: true, freeGb: 412.3, diskType: 'hdd', encryption: 'off', problems: [], warnings: ['hard-disk', 'not-encrypted'], ok: true }),
    missing: (folder) => ({ folder, exists: false, freeGb: null, diskType: 'unknown', encryption: 'unknown', problems: ['missing'], warnings: [], ok: false }),
    share: (folder) => ({ folder, exists: true, freeGb: 900, diskType: 'unknown', encryption: 'unknown', problems: ['not-local'], warnings: [], ok: false }),
    full: (folder) => ({ folder, exists: true, freeGb: 18.2, diskType: 'ssd', encryption: 'on', problems: ['no-room'], warnings: [], ok: false }),
  };

  return cases[name] ?? cases.ok;
}

export function installPreview(params: URLSearchParams) {
  const ask = (name: string, fallback: string) => params.get(name) ?? fallback;
  const windows = ask('machine', 'mac') === 'windows';
  const reportOf = folderCase(ask('folder', 'ok'));
  const joinAs = ask('join', 'approved');

  const defaults: Defaults = windows
    ? { serverUrl: 'https://gate1.local', serverAlreadyChosen: false, workingFolder: 'C:\\Users\\Mary\\Videos\\Gate1', computerName: 'MARY-DESK', platform: 'windows', appVersion: '3.0.0', startAtLogin: true, neededFreeGb: 100 }
    : { serverUrl: 'https://gate1.local', serverAlreadyChosen: false, workingFolder: '/Users/mary/Movies/Gate1', computerName: 'Mary’s MacBook Air', platform: 'macos', appVersion: '3.0.0', startAtLogin: true, neededFreeGb: 100 };

  let askings = 0;

  const enrolment = (): Enrolment => {
    if (joinAs === 'pending') return { state: 'pending', agentId: 'EDT-042' };
    if (joinAs === 'revoked') return { state: 'revoked', agentId: 'EDT-042' };
    if (joinAs === 'other') return { state: 'owned-by-another' };
    if (joinAs === 'refused') return { state: 'refused', reason: 'server', message: 'Devices may join only from the venue’s network.' };
    return { state: 'approved', agentId: 'EDT-042' };
  };

  const other = windows ? 'D:\\Gate1' : '/Volumes/Work/Gate1';

  window.gate1 = {
    core: {
      getStatus: async () => ({ onboarded: false, serverUrl: null, agentId: null, device: null, hasToken: false, tokenExpired: null, online: false }),
    },
    onboarding: {
      defaults: async () => defaults,
      checkServer: async ({ serverUrl }) => {
        await pause();
        return serverAt(serverUrl);
      },
      trustServer: async (): Promise<TrustResult> => {
        await pause();
        return { ok: true };
      },
      signIn: async ({ password }): Promise<SignInResult> => {
        await pause();
        if (password === 'wrong') return { ok: false, reason: 'credentials', message: '' };
        if (password === 'waiting') return { ok: false, reason: 'waiting', message: 'Your account is waiting for approval.' };
        if (password === 'offline') return { ok: false, reason: 'unreachable', message: 'connect ECONNREFUSED' };
        return { ok: true, user: { name: 'Mary', email: 'mary@example.com' }, expiresAtIso: new Date(Date.now() + 3_600_000).toISOString() };
      },
      // The dialog gives another folder when the address says &pick=other
      chooseFolder: async () => ({ ok: true, cancelled: params.get('pick') !== 'other', folder: params.get('pick') === 'other' ? other : null }),
      inspectFolder: async ({ folder }) => {
        await pause();
        return reportOf(folder);
      },
      createFolder: async ({ folder }) => {
        await pause();
        const found = reportOf(folder);
        const made = { ...found, exists: true, problems: found.problems.filter((at) => at !== 'missing') };

        return params.get('folder') === 'blocked'
          ? { ok: false, message: 'EACCES: permission denied, mkdir' }
          : { ok: true, report: { ...made, ok: made.problems.length === 0 } };
      },
      enrol: async ({ workingFolder }) => {
        await pause(600);
        const folder = reportOf(workingFolder);

        // With &folder=lost, the folder that was fine on the fourth screen is gone by now
        const found = params.get('folder') === 'lost' ? { ...folder, exists: false, ok: false, problems: ['missing' as const] } : folder;

        return { folder: found, enrolment: enrolment() };
      },
      approval: async () => {
        await pause();
        askings += 1;
        return joinAs === 'pending' && askings < 2 ? { state: 'pending', agentId: 'EDT-042' } : { state: 'approved', agentId: 'EDT-042' };
      },
    },
    ui: {
      pickFolder: async () => ({ ok: true, canceled: true, path: null }),
      toast: async ({ title }: { title: string }) => ({ ok: true, title }),
    },
    events: { on: () => () => undefined },
  };

  if (params.get('folder') === 'missing' && params.get('pick') !== 'other') {
    Object.assign(defaults, { workingFolder: `${defaults.workingFolder} (not there yet)` });
  }
}
