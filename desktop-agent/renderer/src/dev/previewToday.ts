// A stand-in for the main process, so that Today can be seen and tried in a browser while it is
// built. main.tsx lets it in only when Vite's development server is running and the address asks
// for it (?preview, without a step); nothing here is in what is built.
//
//   http://localhost:5173/?preview&today=copying
//
//   today  caughtup (the default: no card, nothing under way) | known | unknown | relink |
//          unanswered | unreadable | copying | paused-out | paused-person | no-room | finishing |
//          done (the clear prompt) | blocked | clearing | cleared | cleared-some | partial |
//          stopped | offline | signedout
//   tab    sync | issues | settings (the page to open)
import type { Card, Diagnostics, IngestView, Plan, Seen, Note, OwnCounts } from '../today/types';

const pause = (ms = 250) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let ISSUE_LIST: any[] = [
  { id: 'issue-1', createdAtIso: new Date(Date.now() - 4 * 60_000).toISOString(), severity: 'warning', code: 'INGEST_FILE_FAILED', message: 'FILE0008.MP4 on SD-014 could not be copied (copy_failed: EIO: i/o error, read)', data: { cardId: 31, sessionId: 88, mediaId: 'MED-7', path: 'DCIM/100MEDIA/FILE0008.MP4', reason: 'copy_failed', error: 'EIO: i/o error, read' }, acknowledged: false },
  { id: 'issue-2', createdAtIso: new Date(Date.now() - 40 * 60_000).toISOString(), severity: 'warning', code: 'SHAKY', message: 'Shaky or unusable [Clip: A001_C003_0101AB] — the camera was knocked at the start', data: { clipName: 'A001_C003_0101AB', notes: 'the camera was knocked at the start' }, acknowledged: false },
  { id: 'issue-3', createdAtIso: new Date(Date.now() - 26 * 3_600_000).toISOString(), severity: 'warning', code: 'VIDEO_CORRUPT', message: 'The video is corrupt or will not play [Clip: A001_C002_0112AB]', data: { clipName: 'A001_C002_0112AB' }, acknowledged: true, acknowledgedAtIso: new Date(Date.now() - 20 * 3_600_000).toISOString() },
];

const drive = { id: '4E3A-1B2C:63986471936', label: 'SD-014', mountPoint: '/Volumes/SD-014', fileSystem: 'fat32', sizeBytes: 63986471936, freeBytes: 12000000000, removable: true, bus: 'sd', device: 'disk4s1', serial: null };
const card = { id: 31, label: 'SD-014', card_status: 'received' as Card['card_status'], camera_number: 14, volume_id: drive.id, capacity_bytes: 63986471936, last_seen_at: null, last_editor: null, current_event_id: 7 };
const sighting = { volume_id: drive.id, label: 'SD-014', capacity_bytes: 63986471936, free_bytes: 12000000000, mount: drive.mountPoint, filesystem: 'fat32' };
const plan: Plan = { files: 12, bytes: 62_616_964_910, unreadable: 0, skipped: [], estimateSeconds: 600 };
/** The scenarios with a session behind them; a known card not yet copied has none */
const SESSIONS = new Set(['copying', 'paused-out', 'paused-person', 'no-room', 'finishing', 'done', 'blocked', 'clearing', 'cleared', 'cleared-some', 'partial', 'stopped']);
const files = Array.from({ length: 12 }, (_, at) => ({ mediaId: `MED-${at}`, path: `DCIM/100MEDIA/FILE00${String(at).padStart(2, '0')}.MP4`, size: 5_218_080_000 }));

function seenOf(today: string): Seen[] {
  if (['known', 'copying', 'paused-out', 'paused-person', 'no-room', 'finishing', 'done', 'blocked', 'clearing', 'cleared', 'cleared-some', 'partial', 'offline'].includes(today)) {
    const status = ['done', 'clearing', 'cleared', 'cleared-some', 'blocked'].includes(today) ? 'copied' : today === 'copying' || today === 'finishing' ? 'copying' : 'received';

    return [{ drive, sighting, card: { ...card, card_status: status }, answer: { status: 'known', card: { ...card, card_status: status }, open_session: null } }];
  }
  if (today === 'unknown') return [{ drive, sighting, card: null, answer: { status: 'unknown', card: null, relink_candidate: null, open_session: null } }];
  if (today === 'relink') return [{ drive, sighting, card: null, answer: { status: 'relink_suggested', card: null, relink_candidate: { ...card, volume_id: 'OLD:1' }, open_session: null } }];
  if (today === 'unanswered' || today === 'offline') return [{ drive, sighting, card: null, answer: { status: 'unanswered', message: 'connect ECONNREFUSED 10.0.0.5:443' } }];

  return [];
}

function viewOf(today: string): IngestView | null {
  // Only a card that was copied has a session behind it
  if (!SESSIONS.has(today)) return null;

  const base: IngestView = { sessionId: 88, cardId: 31, cardLabel: 'SD-014', volumeId: drive.id, mountPoint: drive.mountPoint, eventName: 'Nairobi 2027', state: 'done', files: 12, bytesTotal: plan.bytes, bytesDone: plan.bytes, filesVerified: 12, filesFailed: 0, current: null, rateBytesPerSecond: 104_000_000, unsaid: 0 };

  switch (today) {
    case 'copying': return { ...base, state: 'copying', bytesDone: plan.bytes * 0.58, filesVerified: 7, current: { path: 'DCIM/100MEDIA/FILE0008.MP4', bytesDone: 2_000_000_000, bytesTotal: 5_218_080_000 } };
    case 'paused-out': return { ...base, state: 'paused', pausedReason: 'card-removed', bytesDone: plan.bytes * 0.42, filesVerified: 5, current: null, rateBytesPerSecond: null };
    case 'paused-person': return { ...base, state: 'paused', pausedReason: 'person', bytesDone: plan.bytes * 0.42, filesVerified: 5, current: null, rateBytesPerSecond: null };
    case 'no-room': return { ...base, state: 'paused', pausedReason: 'no-room', bytesDone: plan.bytes * 0.42, filesVerified: 5, current: null, rateBytesPerSecond: null };
    case 'finishing': return { ...base, state: 'finishing', unsaid: 13 };
    case 'stopped': return { ...base, outcome: { kind: 'cancelled', saidToServer: true, verified: 5 } };
    case 'known': return null;
    case 'partial': return { ...base, filesVerified: 10, filesFailed: 2, outcome: { kind: 'finished', state: 'partial', saidToServer: true, verified: 10, failed: [{ media_id: 'MED-3', path: 'DCIM/100MEDIA/FILE0004.MP4', reason: 'copy_failed', error: 'EIO' }, { media_id: 'MED-7', path: 'DCIM/100MEDIA/FILE0008.MP4', reason: 'unreadable', error: 'EIO' }], seconds: 600 } };
    default: return { ...base, outcome: { kind: 'finished', state: 'completed', saidToServer: true, verified: 12, failed: [], seconds: 600 } };
  }
}

export function installTodayPreview(params: URLSearchParams) {
  const today = params.get('today') ?? 'caughtup';
  const tab = params.get('tab');
  const offline = today === 'offline';
  const signedOut = today === 'signedout';
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const emit = (channel: string, payload: unknown) => { for (const call of listeners.get(channel) ?? []) call(payload); };
  let cardsSeen = seenOf(today);
  let view = viewOf(today);
  const diagnostics: Diagnostics = { rates: [{ volumeId: drive.id, bytesPerSecond: 104_000_000, atIso: '2026-12-27T10:00:00.000Z' }], workingRoot: '/Users/mary/Movies/Gate1', held: 12, reportsWaiting: view?.unsaid ?? 0, appVersion: '3.0.0' };
  let clearing: { done: number; total: number } | null = null;
  let timer: number | null = null;

  const startTicking = () => {
    if (timer !== null) return;
    timer = window.setInterval(() => {
      view = view ? { ...view, bytesDone: Math.min(view.bytesTotal, view.bytesDone + view.bytesTotal / 40), filesVerified: Math.min(view.files, view.filesVerified + (view.bytesDone > view.bytesTotal / 12 * (view.filesVerified + 1) ? 1 : 0)) } : null;
      emit('ingest:progress', view);
    }, 600);
  };

  if (today === 'copying') startTicking();
  if (today === 'clearing') { clearing = { done: 3, total: 12 }; timer = window.setInterval(() => { clearing = { done: Math.min(12, clearing!.done + 1), total: 12 }; emit('card:clear-progress', { card: { id: 31, label: 'SD-014' }, done: clearing.done, total: 12, path: files[clearing.done - 1].path, deleted: true, kept: false }); if (clearing.done === 12) { window.clearInterval(timer ?? undefined); emit('card:cleared', { ok: true, card: { id: 31, label: 'SD-014' }, deleted: files.map((file) => ({ mediaId: file.mediaId, path: file.path, sidecars: [] })), kept: [], saidToServer: true }); } }, 500); }

  // The person's own numbers as the server counts them (05, section 3.6), and what it has told them (section 5):
  // &own=0 hides the numbers; &nudge=1 brings a leader's nudge a moment after the screen is up, &nudge=alert a critical one
  const ownOn = params.get('own') !== '0' && !signedOut;
  const nudge = params.get('nudge');
  const OWN = { ok: true as const, event: { id: 7, code: 'NAIROBI-2027', name: 'Nairobi 2027' }, updated_at: new Date().toISOString(), counts: { loaded: 30, renamed: 21, undecided: 9, on_nas: 18, sync_queued: 3, syncing: 0, sync_failed: 0, copy_failed: 0, backlog_bytes: 0 }, card: null, alerts: [], presence: 'online' };

  // &closeout=open|ready|signed|exempt|closed puts the meeting at its close-out, this person where the word says
  const closeout = params.get('closeout');
  const atClose = closeout ? { ...OWN, closeout: { state: closeout === 'closed' ? 'closed' : closeout === 'ready' ? 'ready' : 'in_progress', started_at: new Date(Date.now() - 31 * 60_000).toISOString(), signoff: closeout === 'closed' ? 'signed_off' : closeout, undecided: closeout === 'open' ? 9 : 0, sync_pending: closeout === 'open' ? 3 : 0 } } : OWN;
  if (ownOn || nudge) {
    window.setTimeout(() => { if (ownOn) emit('oversight:me', atClose); }, 900);
    if (nudge) window.setTimeout(() => emit('notify:note', nudge === 'alert'
      ? { id: 12, type: 'deleted_locally', severity: 'critical', title: 'Clip deleted locally', body: '1 clip(s) of Mary were deleted from their computer before reaching the server.', created_at: new Date().toISOString(), read_at: null }
      : { id: 11, type: 'nudge', severity: 'info', title: 'A nudge from Leader East', body: 'Card SD-014 is needed at camera 4', created_at: new Date().toISOString(), read_at: null }), 1800);
    // As the main process does while the window has not said it showed the note
    if (nudge) window.setInterval(() => emit('notify:note', nudge === 'alert'
      ? { id: 12, type: 'deleted_locally', severity: 'critical', title: 'Clip deleted locally', body: '1 clip(s) of Mary were deleted from their computer before reaching the server.', created_at: new Date().toISOString(), read_at: null }
      : { id: 11, type: 'nudge', severity: 'info', title: 'A nudge from Leader East', body: 'Card SD-014 is needed at camera 4', created_at: new Date().toISOString(), read_at: null }), 5000);
  }

  const status = () => ({
    onboarded: true, serverUrl: 'https://gate1.local', hasToken: !signedOut, tokenExpired: signedOut ? null : false, signedOutReason: signedOut ? 'session-expired' : null,
    agentId: 'EDT-042', device: { agentId: 'EDT-042', state: 'approved', joinedAtIso: '2026-12-27T09:00:00.000Z' },
    online: !offline, autoStart: true, appVersion: '3.0.0', activeEvent: { id: 7, name: 'Nairobi 2027', fetchedAtIso: null },
  });

  window.gate1 = {
    core: { getStatus: async () => status() },
    auth: { login: async () => ({ user: { id: 1, name: 'Mary' } }), me: async () => ({ id: 1, name: 'Mary' }), logout: async () => ({ ok: true }) },
    events: { on: (channel: string, call: (payload: unknown) => void) => { listeners.set(channel, [...(listeners.get(channel) ?? []), call]); return () => { listeners.set(channel, (listeners.get(channel) ?? []).filter((other) => other !== call)); }; } },
    issues: {
      list: async () => ISSUE_LIST,
      onUpdated: () => () => undefined,
      report: async (payload: { code?: string; message: string; data?: unknown }) => { ISSUE_LIST = [{ id: `issue-${Date.now()}`, createdAtIso: new Date().toISOString(), severity: 'warning', code: payload.code, message: payload.message, data: payload.data ?? null, acknowledged: false }, ...ISSUE_LIST]; emit('issues:updated', ISSUE_LIST); return { ok: true }; },
      ack: async ({ id }: { id: string }) => { ISSUE_LIST = ISSUE_LIST.map((issue) => issue.id === id ? { ...issue, acknowledged: true, acknowledgedAtIso: new Date().toISOString() } : issue); emit('issues:updated', ISSUE_LIST); return true; },
      clear: async () => ({ ok: true }),
    },
    ui: { pickFolder: async () => ({ ok: true, canceled: true, path: null }), toast: async ({ title }: { title: string }) => ({ ok: true, title }) },
    notify: { onNote: (call: (note: Note) => void) => { listeners.set('notify:note', [...(listeners.get('notify:note') ?? []), call as (payload: unknown) => void]); return () => undefined; }, shown: async () => undefined },
    oversight: { onMe: (call: (mine: OwnCounts) => void) => { listeners.set('oversight:me', [...(listeners.get('oversight:me') ?? []), call as (payload: unknown) => void]); return () => undefined; } },
    onboarding: { chooseFolder: async () => ({ ok: true, cancelled: true, folder: null }) } as unknown as NonNullable<Window['gate1']>['onboarding'],
    settings: { setWorkingFolder: async () => ({ ok: true, folder: { folder: '/Volumes/Video/Gate1', exists: true, freeGb: 412, diskType: 'ssd', encryption: 'on', problems: [], warnings: ['not-encrypted'], ok: true }, kept: true, said: true }), setStartAtLogin: async ({ enabled }: { enabled: boolean }) => ({ ok: enabled }), signOut: async () => ({ ok: true }) },
    ingest: {
      status: async () => view,
      diagnostics: async () => diagnostics,
      plan: async () => { await pause(); return plan; },
      start: async () => { await pause(500); view = viewOf('copying'); emit('ingest:progress', view); startTicking(); return { ok: true, view }; },
      pause: async () => { view = { ...viewOf('paused-person')!, state: 'paused', pausedReason: 'person' }; emit('ingest:paused', view); return true; },
      resume: async () => { view = { ...view!, state: 'copying', pausedReason: undefined }; emit('ingest:resumed', view); return { ok: true, view }; },
      cancel: async () => { window.clearInterval(timer ?? undefined); view = viewOf('stopped'); cardsSeen = seenOf('known'); emit('card:seen', cardsSeen[0]); emit('ingest:cancelled', view); return true; },
      onProgress: (call: (v: IngestView) => void) => { listeners.set('ingest:progress', [...(listeners.get('ingest:progress') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onPaused: (call: (v: IngestView) => void) => { listeners.set('ingest:paused', [...(listeners.get('ingest:paused') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onResumed: (call: (v: IngestView) => void) => { listeners.set('ingest:resumed', [...(listeners.get('ingest:resumed') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onFinished: (call: (v: IngestView) => void) => { listeners.set('ingest:finished', [...(listeners.get('ingest:finished') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onCancelled: (call: (v: IngestView) => void) => { listeners.set('ingest:cancelled', [...(listeners.get('ingest:cancelled') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onFileVerified: () => () => undefined, onFileFailed: () => () => undefined,
    },
    cards: {
      list: async () => cardsSeen,
      seen: async () => cardsSeen[0] ?? null,
      register: async () => { await pause(); cardsSeen = seenOf('known'); emit('card:named', cardsSeen[0]); return { ok: true, card: cardsSeen[0]!.card }; },
      relink: async () => { await pause(); cardsSeen = seenOf('known'); emit('card:relinked', cardsSeen[0]); return { ok: true, card: cardsSeen[0]!.card, changed: true }; },
      lost: async () => true,
      releaseCheck: async () => (today === 'blocked'
        ? { ok: false, reason: 'not-ready', message: 'Not every clip has a verified copy.', blocked: [{ media_id: 'MED-3', path: 'DCIM/100MEDIA/FILE0004.MP4', reason: 'copy_failed' }, { media_id: 'MED-7', path: 'DCIM/100MEDIA/FILE0008.MP4', reason: 'not_on_this_computer' }] }
        : { ok: true, card: { id: 31, label: 'SD-014' }, files: cardsSeen[0]?.card?.card_status === 'clear_ready' ? files.filter((file) => file.mediaId === 'MED-5') : files }),
      clear: async () => {
        await pause(600);
        const kept = today === 'cleared-some' ? [{ mediaId: 'MED-5', path: 'DCIM/100MEDIA/FILE0006.MP4', reason: 'EBUSY: resource busy or locked' }] : [];
        const result = { ok: true, card: { id: 31, label: 'SD-014' }, deleted: files.filter((file) => file.mediaId !== 'MED-5').map((file) => ({ mediaId: file.mediaId, path: file.path, sidecars: [] })), kept, saidToServer: true };

        cardsSeen = [{ drive, sighting, card: { ...card, card_status: kept.length ? 'clear_ready' as const : 'cleared' as const }, answer: { status: 'known', card: { ...card, card_status: kept.length ? 'clear_ready' as const : 'cleared' as const }, open_session: null } }];
        emit('card:seen', cardsSeen[0]);
        emit('card:cleared', result);

        return result;
      },
      onSeen: (call: (s: Seen) => void) => { listeners.set('card:seen', [...(listeners.get('card:seen') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onGone: (call: (s: Seen) => void) => { listeners.set('card:gone', [...(listeners.get('card:gone') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onNotCard: (call: (p: { drive: unknown }) => void) => { listeners.set('card:not-card', [...(listeners.get('card:not-card') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onNotCardGone: (call: (p: { drive: unknown }) => void) => { listeners.set('card:not-card-gone', [...(listeners.get('card:not-card-gone') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onNamed: (call: (s: Seen) => void) => { listeners.set('card:named', [...(listeners.get('card:named') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onRelinked: (call: (s: Seen) => void) => { listeners.set('card:relinked', [...(listeners.get('card:relinked') ?? []), call as (payload: unknown) => void]); return () => undefined; },
      onUnreadable: (call: (p: unknown) => void) => { listeners.set('card:unreadable', [...(listeners.get('card:unreadable') ?? []), call]); return () => undefined; },
      onClearProgress: (call: (p: unknown) => void) => { listeners.set('card:clear-progress', [...(listeners.get('card:clear-progress') ?? []), call]); return () => undefined; },
      onCleared: (call: (p: unknown) => void) => { listeners.set('card:cleared', [...(listeners.get('card:cleared') ?? []), call]); return () => undefined; },
    },
  };

  if (today === 'unreadable') window.setTimeout(() => emit('card:unreadable', { drive, card: { ...card, card_status: 'received' }, said: true }), 300);
  if (tab) window.history.replaceState(null, '', window.location.pathname + `?preview&today=${today}&tab=${tab}`);
  (window as unknown as { __previewTab?: string }).__previewTab = tab ?? 'today';
}
