// A stand-in for the main process's tagging work, so that the tagging screen can be seen and
// tried in a browser while it is built (04, section 7). main.tsx lets it in only when Vite's
// development server is running and the address asks for it (?preview&tagging=…); nothing here
// is in what is built. It stands on Today's stand-in (previewToday.ts), which is installed first.
//
//   http://localhost:5173/?preview&tagging=ready
//
//   tagging  ready (the default: three clips waiting and one named; the first plays in the window) |
//            hevc (the first clip plays in the system's player) | discarded (the first is set aside) |
//            offline (counted by this computer) | empty | done | skipped (the ending after some were
//            left) | failed (the list cannot be read) | conflict | closed | refused (what the next
//            save answers)
import sample from './sample.mp4';
import { DEFAULT_FIELDS } from '../../../src/core/tagging/template';
import type { ClipAnswer, ClipView, DiscardAnswer, FieldErrors, ListAnswer, NameFileAnswer, Playback, SaveAnswer, TagForm, TagValues, UndiscardAnswer } from '../tagging/types';

const pause = (ms = 250) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const form: TagForm = {
  required: { full_name: true, age: false, condition: true, region: true, consent: true },
  fields: { ...DEFAULT_FIELDS },
  conditions: [{ value: 'stable', label: 'Stable' }, { value: 'critical', label: 'Critical' }, { value: 'recovering', label: 'Recovering' }],
  regions: [{ value: 'nairobi', label: 'Nairobi' }, { value: 'mombasa', label: 'Mombasa' }, { value: 'kisumu', label: 'Kisumu' }],
  discard_reasons: [{ value: 'duplicate', label: 'Same take as another clip' }, { value: 'unusable', label: 'Unusable' }, { value: 'wrong_card', label: 'Wrong card' }],
  filename_template: '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}',
};

const inTheWindow: Playback = { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' };
const hevc: Playback = { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' };

const saved: TagValues = { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu', consent_status: 'yes', consent_note: null, notes: 'Second interview' };

function clip(at: number, over: Partial<ClipView> = {}): ClipView {
  const tag = `C000${at}`;

  return {
    mediaId: `MED-${at}`, clipTag: tag, eventName: 'Nairobi 2027', cardLabel: 'SD-014', status: 'undecided', revision: 1, values: null, proposed: null, displayFilename: null, discard: null,
    storageState: 'not_queued', localPath: `/Users/mary/Movies/Gate1/SD-014/${tag}.MP4`, sizeBytes: 52_180_800, originalFilename: `${tag}.MP4`, hasDraft: false, needsName: false, ...over,
  };
}

function clipsFor(state: string): ClipView[] {
  switch (state) {
    case 'empty': return [];
    case 'renamed': return [clip(1, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_34_STABLE_KISUMU__C0001.mp4', localPath: '/Users/mary/Movies/Gate1/SD-014/interview-take-2.mp4', needsName: true }), clip(2), clip(3)];
    case 'done': return [clip(1, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_34_STABLE_KISUMU__C0001.mp4' }), clip(2, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_34_STABLE_KISUMU__C0002.mp4' })];
    case 'skipped': return [clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), clip(2, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_34_STABLE_KISUMU__C0002.mp4' }), clip(3)];
    case 'discarded': return [clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: 'Same take as C0004' } }), clip(2), clip(3)];
    case 'kept': return [clip(1, { status: 'untagged', storageState: 'queued', originalFilename: 'FILE0001.MP4', localPath: '/Users/mary/Movies/Gate1/SD-014/FILE0001.MP4' }), clip(2), clip(3)];
    default: return [clip(1), clip(2), clip(3), clip(4, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_34_STABLE_KISUMU__C0004.mp4' })];
  }
}

export function installTaggingPreview(params: URLSearchParams) {
  const state = params.get('tagging') ?? 'ready';
  let clips = clipsFor(state);
  const drafts = new Map<string, TagValues>();
  const named = state === 'skipped' || state === 'done' ? clips.filter((here) => here.status === 'tagged').length : 0;
  const list = async (): Promise<ListAnswer> => {
    await pause();

    if (state === 'failed') return { ok: false, reason: 'unreachable', message: 'connect ECONNREFUSED 10.0.0.5:443' };

    return { ok: true, clips, from: state === 'offline' ? 'this-computer' : 'server', atIso: new Date().toISOString() };
  };
  const playbackOf = (mediaId: string): Playback => (mediaId === 'MED-2' || (state === 'hevc' && mediaId === 'MED-1') ? hevc : inTheWindow);
  const keep = (mediaId: string, change: Partial<ClipView>) => {
    clips = clips.map((here) => (here.mediaId === mediaId ? { ...here, ...change, hasDraft: false } : here));
    drafts.delete(mediaId);

    // Today's count follows what is waiting
    const before = window.gate1!;
    const getStatus = before.core.getStatus;

    before.core.getStatus = async () => ({ ...(await getStatus()), undecided: clips.filter((here) => here.status === 'undecided').length, undecidedKnownBy: state === 'offline' ? 'this-computer' : 'server' });
  };
  /** What is wrong with a save, as the rules of core/tagging/template.ts would say it */
  const problems = (values: TagValues): FieldErrors => {
    const errors: FieldErrors = {};

    if (!String(values.full_name ?? '').trim()) errors.full_name = ['Enter the full name.'];
    if (!String(values.condition ?? '').trim()) errors.condition = ['Choose a condition.'];
    if (!String(values.region ?? '').trim()) errors.region = ['Choose a region.'];
    if (!String(values.consent_status ?? '').trim()) errors.consent_status = ['Say whether the person agreed to be filmed.'];

    return errors;
  };

  const tagging = {
    list,
    get: async ({ mediaId }: { mediaId: string }): Promise<ClipAnswer> => {
      await pause();
      const found = clips.find((here) => here.mediaId === mediaId);

      if (!found) return { ok: false, reason: 'unknown', message: 'This clip is not on this computer.' };

      const playback = playbackOf(mediaId);

      return { ok: true, clip: found, form, draft: drafts.get(mediaId) ?? null, playback, src: playback.how === 'window' ? sample : '' };
    },
    draft: async ({ mediaId, values }: { mediaId: string; values: TagValues }) => {
      drafts.set(mediaId, values);

      return { ok: true as const };
    },
    dropDraft: async ({ mediaId }: { mediaId: string }) => {
      drafts.delete(mediaId);

      return { ok: true as const };
    },
    save: async ({ mediaId, values, revision }: { mediaId: string; values: TagValues; revision: number }): Promise<SaveAnswer> => {
      await pause(400);

      if (state === 'refused') return { ok: false, reason: 'unreachable', message: 'connect ECONNREFUSED 10.0.0.5:443' };
      if (state === 'closed') return { ok: false, reason: 'closed', message: 'This meeting is closed. Its clips can no longer be changed from this computer.' };
      if (state === 'conflict') return { ok: false, reason: 'conflict', message: 'The clip was saved from another computer.', currentRevision: revision + 1, currentValues: saved };

      const errors = problems(values);

      if (Object.keys(errors).length > 0) return { ok: false, reason: 'invalid', errors };

      // The name the template gives, as the rules would write it
      const slug = (text: unknown) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9\s]/g, '').trim().replace(/\s+/g, '_');
      const displayFilename = `${[slug(values.full_name), values.age ? String(Math.trunc(Number(values.age))) : '', slug(values.condition), slug(values.region)].filter(Boolean).join('_')}__${clips.find((here) => here.mediaId === mediaId)?.clipTag ?? ''}.mp4`;

      keep(mediaId, { status: 'tagged', revision: revision + 1, values, displayFilename });

      return { ok: true, clip: clips.find((here) => here.mediaId === mediaId)!, renamed: 'yes' };
    },
    discard: async ({ mediaId, reason, note }: { mediaId: string; reason: string; note?: string | null }): Promise<DiscardAnswer> => {
      await pause(400);

      if (reason === '') return { ok: false, reason: 'invalid', errors: { reason: ['Choose why this clip is set aside.'] } };
      keep(mediaId, { status: 'discarded', discard: { reason, note: note ?? null } });

      return { ok: true, clip: clips.find((here) => here.mediaId === mediaId)! };
    },
    // The file takes the clip's name again (?preview&tagging=renamed shows the clip whose file was renamed in the folder)
    nameFile: async ({ mediaId }: { mediaId: string }): Promise<NameFileAnswer> => {
      const here = clips.find((clip) => clip.mediaId === mediaId);

      if (!here) return { ok: false, reason: 'unknown', message: 'This clip is not on the list.' };

      const after = { ...here, needsName: false, localPath: here.localPath?.replace(/[^/]+\.mp4$/i, here.displayFilename ?? '') ?? null };

      clips = clips.map((clip) => (clip.mediaId === mediaId ? after : clip));

      return { ok: true, clip: after };
    },
    undiscard: async ({ mediaId }: { mediaId: string }): Promise<UndiscardAnswer> => {
      await pause();
      keep(mediaId, { status: 'undecided', discard: null });

      return { ok: true, clip: clips.find((here) => here.mediaId === mediaId)! };
    },
    openExternal: async () => ({ ok: true as const }),
  };

  const before = window.gate1!;

  window.gate1 = {
    ...before,
    core: { ...before.core, getStatus: async () => ({ ...(await before.core.getStatus()), undecided: clips.filter((here) => here.status === 'undecided').length, undecidedKnownBy: state === 'offline' ? 'this-computer' : 'server', platform: 'darwin' }) },
    tagging,
    // The small form beside the player: in a browser it is its own page (?preview&floating=tagging&clip=MED-2)
    floating: { open: async () => ({ ok: true as const }), done: async () => ({ ok: true as const }), onShow: () => () => undefined },
    ui: { ...before.ui, setWorkspace: async () => ({ ok: true as const }) },
  } as NonNullable<Window['gate1']>;
}
