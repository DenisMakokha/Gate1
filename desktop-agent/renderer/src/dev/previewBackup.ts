// A stand-in for the main process's backup disk, so that Sync's card and Today's line can be seen
// and tried in a browser while they are built (04, section 16). main.tsx lets it in only when
// Vite's development server is running and the address asks for it (?preview&backup=…); nothing
// here is in what is built. It stands on Today's stand-in (previewToday.ts), installed first.
//
//   http://localhost:5173/?preview&today=caughtup&tab=sync&sync=empty&backup=code
//
//   backup  none (the default) | code (registered, never marked: the code is asked; LEAD42 marks it) |
//           copying (a run under way, moving) | reading (a read-back under way) | done (everything
//           new is on it) | failed (one did not copy) | full | stopped | ask (not the usual disk) |
//           idle (plugged in, nothing new) | lost | offline
import type { BackupView, BindAnswer } from '../backup/types';

const GB = 1024 ** 3;
const pause = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));

const base: BackupView = { state: 'none', disk: { id: null, label: null }, message: null, online: true, askToStart: false, plan: null, run: null, last: null, reading: null };
const archive = { id: 2, label: 'ARCHIVE-2' };

function shape(state: string): BackupView {
  const numbers = { planned: 48, copied: 12, failed: 0, skipped: 0, bytes: 38.4 * GB };

  switch (state) {
    case 'none': return { ...base };
    case 'code': return { ...base, state: 'unmarked', disk: { id: 9, label: 'ARCHIVE-3' }, message: 'ARCHIVE-3 cannot be written to.' };
    case 'copying': return { ...base, state: 'in_service', disk: archive, plan: { to_copy: 48, bytes: 154 * GB }, run: { ...numbers, percent: 25 } };
    case 'reading': return { ...base, state: 'in_service', disk: archive, reading: { done: 1204, total: 5311, wrong: 2 } };
    case 'done': return { ...base, state: 'in_service', disk: archive, last: { planned: 12, copied: 12, failed: 0, skipped: 0, bytes: 38.4 * GB, reason: 'finished', message: null } };
    case 'failed': return { ...base, state: 'in_service', disk: archive, last: { planned: 12, copied: 11, failed: 1, skipped: 0, bytes: 35.2 * GB, reason: 'finished', message: null } };
    case 'full': return { ...base, state: 'in_service', disk: archive, last: { planned: 12, copied: 7, failed: 0, skipped: 0, bytes: 22.1 * GB, reason: 'disk_full', message: 'The disk has 0 bytes left.' } };
    case 'stopped': return { ...base, state: 'in_service', disk: archive, last: { ...numbers, reason: 'stopped', message: null } };
    case 'ask': return { ...base, state: 'in_service', disk: { id: 3, label: 'ARCHIVE-4' }, askToStart: true, plan: { to_copy: 36, bytes: 412 * GB } };
    case 'idle': return { ...base, state: 'in_service', disk: archive, plan: { to_copy: 0, bytes: 0 } };
    case 'lost': return { ...base, state: 'lost', disk: archive, message: 'ARCHIVE-2 was marked lost. A backup lead must mark it found before it is used.' };
    case 'offline': return { ...base, state: 'offline', disk: { id: null, label: 'ARCHIVE-2' }, online: false };
    default: return { ...base };
  }
}

export function installBackupPreview(params: URLSearchParams) {
  const state = params.get('backup') ?? 'none';
  const before = window.gate1!;
  const listeners = new Set<(view: BackupView) => void>();
  let view = shape(state);
  const tell = () => { for (const call of listeners) call(view); };

  if (state === 'copying' || state === 'reading') {
    // The run moves about one clip in two seconds, the read-back about forty files in one
    window.setInterval(() => {
      if (view.run) {
        const { planned } = view.run;
        const next = { ...view.run, copied: view.run.copied + 1, bytes: view.run.bytes + 3.2 * GB, percent: Math.round(((view.run.copied + 1) / planned) * 100) };
        const over = next.copied >= planned;

        view = { ...view, run: over ? null : next, last: over ? { planned, copied: planned, failed: 0, skipped: 0, bytes: next.bytes, reason: 'finished', message: null } : null };
      } else if (view.reading) {
        const reading = view.reading.done >= view.reading.total ? view.reading : { ...view.reading, done: view.reading.done + 40 };
        view = { ...view, reading: reading.done >= reading.total ? null : reading };
      }
      tell();
    }, 500);
  }

  window.gate1 = {
    ...before,
    backup: {
      status: async () => view,
      bind: async ({ code }: { code: string }): Promise<BindAnswer> => {
        await pause();

        if (code !== 'LEAD42') return { ok: false, error: 'code_unknown', message: 'code_unknown.' };
        view = shape('copying');
        tell();

        return { ok: true, state: 'in_service', disk: archive };
      },
      start: async () => {
        await pause();
        view = shape('copying');
        tell();
        return true;
      },
      stop: async () => {
        if (!view?.run) return false;
        view = { ...view, run: null, last: { planned: view.run.planned, copied: view.run.copied, failed: view.run.failed, skipped: view.run.skipped, bytes: view.run.bytes, reason: 'stopped', message: null } };
        tell();
        return true;
      },
      onChanged: (handler: (view: BackupView) => void) => {
        listeners.add(handler);
        return () => { listeners.delete(handler); };
      },
    },
  };
}
