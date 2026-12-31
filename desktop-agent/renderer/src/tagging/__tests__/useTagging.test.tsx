// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { DEFAULT_FIELDS } from '../../../../src/core/tagging/template';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTagging } from '../useTagging';
import type { ClipView, Playback, TagForm, TagValues } from '../types';
import type { Floating } from '../useTagging';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const form: TagForm = {
  required: { full_name: true, age: false, condition: true, region: true, consent: true },
  fields: { ...DEFAULT_FIELDS },
  conditions: [{ value: 'stable', label: 'Stable' }],
  regions: [{ value: 'kisumu', label: 'Kisumu' }],
  discard_reasons: [{ value: 'duplicate', label: 'Same take as another clip' }],
  filename_template: '{FULLNAME}_{CONDITION}_{REGION}__{CLIPTAG}',
};
const plays: Playback = { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' };
const saved: TagValues = { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu', consent_status: 'yes' };

function clip(at: number, over: Partial<ClipView> = {}): ClipView {
  return {
    mediaId: `MED-${at}`, clipTag: `C000${at}`, eventName: 'Nairobi 2027', cardLabel: 'SD-014', status: 'undecided', revision: 1, values: null, proposed: null, displayFilename: null, discard: null,
    storageState: 'not_queued', localPath: `/copies/C000${at}.MP4`, sizeBytes: 10, originalFilename: `C000${at}.MP4`, hasDraft: false, needsName: false, ...over,
  };
}

/** The main process's tagging work, as the window talks to it: what it was asked, and what it can be made to say */
function bridge(clips: ClipView[] = [clip(1), clip(2), clip(3)]) {
  const tagging = {
    list: vi.fn(async () => ({ ok: true as const, clips, from: 'server' as const, atIso: '2026-12-28T10:00:00.000Z' })),
    get: vi.fn(async ({ mediaId }: { mediaId: string }) => {
      const found = clips.find((here) => here.mediaId === mediaId) ?? null;

      return found
        ? { ok: true as const, clip: found, form, draft: null, playback: plays, src: `gate1-clip://clip/${mediaId}` }
        : { ok: false as const, reason: 'unknown' as const, message: 'This clip is not on this computer.' };
    }),
    draft: vi.fn(async () => ({ ok: true as const })),
    dropDraft: vi.fn(async () => ({ ok: true as const })),
    save: vi.fn(async () => ({ ok: true as const, clip: clip(1, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' }), renamed: 'yes' as const })),
    discard: vi.fn(async () => ({ ok: true as const, clip: clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } }) })),
    undiscard: vi.fn(async () => ({ ok: true as const, clip: clip(1) })),
    openExternal: vi.fn(async () => ({ ok: true as const })),
  };

  return { tagging } as any;
}

const settled = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };

/** Opens the screen on the first clip waiting for a name */
async function opened(bridgeApi = bridge()) {
  const hook = renderHook(() => useTagging(bridgeApi));

  await act(async () => { await hook.result.current.open(); });

  return { hook, tagging: (bridgeApi as any).tagging };
}

describe('the tagging screen', () => {
  it('lists the clips and opens the first one waiting for a name; a list with nothing waiting shows nothing', async () => {
    const { hook, tagging } = await opened();

    expect(tagging.list).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toBe('ready');
    expect(hook.result.current.current?.mediaId).toBe('MED-1');
    expect(hook.result.current).toMatchObject({ order: ['MED-1', 'MED-2', 'MED-3'], at: 0, left: 3, from: 'server', form, playback: plays, src: 'gate1-clip://clip/MED-1' });
    expect(hook.result.current.values).toEqual({});

    cleanup();
    const named = bridge([clip(1, { status: 'tagged' })]);
    const again = renderHook(() => useTagging(named));

    await act(async () => { await again.result.current.open(); });
    expect(again.result.current.current).toBeNull();
    expect(again.result.current.at).toBe(-1);
  });

  it('shows what was typed for a clip before, as its draft, and calls it dirty', async () => {
    const api = bridge();

    api.tagging.get = vi.fn(async () => ({ ok: true, clip: clip(1), form, draft: { full_name: 'Amina' }, playback: plays, src: 'gate1-clip://clip/MED-1' }));
    const { hook } = await opened(api);

    expect(hook.result.current.values).toEqual({ full_name: 'Amina' });
    expect(hook.result.current.dirty).toBe(true);
  });

  it('opens the form with the values read from a file already named as the form names a clip, and says so; a draft or a save comes first', async () => {
    const read = { full_name: 'Mary Wanjiku', age: '34', condition: 'asthma', region: 'nairobi' };
    const named = bridge([clip(1, { proposed: read }), clip(2)]);
    const { hook } = await opened(named);

    expect(hook.result.current.values).toEqual(read);
    expect(hook.result.current.fromName).toBe(true);
    expect(hook.result.current.dirty).toBe(false);

    // A draft typed before comes first, and a save too
    const drafted = bridge([clip(1, { proposed: read })]);

    drafted.tagging.get = vi.fn(async () => ({ ok: true, clip: clip(1, { proposed: read }), form, draft: { full_name: 'Amina' }, playback: plays, src: 'gate1-clip://clip/MED-1' }));
    const typed = await opened(drafted);

    expect(typed.hook.result.current.values).toEqual({ full_name: 'Amina' });
    expect(typed.hook.result.current.fromName).toBe(false);

    cleanup();
    const savedClip = clip(1, { status: 'undecided', values: saved, proposed: read });
    const savedApi = bridge([savedClip]);
    const savedHook = renderHook(() => useTagging(savedApi));

    await act(async () => { await savedHook.result.current.open(); });
    expect(savedHook.result.current.values).toEqual(saved);
    expect(savedHook.result.current.fromName).toBe(false);

    // A file with a camera's name: nothing to propose, nothing said
    cleanup();
    const plain = await opened(bridge([clip(1), clip(2)]));

    expect(plain.hook.result.current.values).toEqual({});
    expect(plain.hook.result.current.fromName).toBe(false);
  });

  it('keeps what is typed at once, and writes it as the clip’s draft a moment after the typing stops', async () => {
    vi.useFakeTimers();
    const { hook, tagging } = await opened();

    act(() => { hook.result.current.keep({ full_name: 'Ami' }); });
    act(() => { hook.result.current.keep({ full_name: 'Amina' }); });
    expect(hook.result.current.values).toEqual({ full_name: 'Amina' });
    expect(tagging.draft).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(450); });
    expect(tagging.draft).toHaveBeenCalledTimes(1);
    expect(tagging.draft).toHaveBeenCalledWith({ mediaId: 'MED-1', values: { full_name: 'Amina' } });
  });

  it('writes the draft of the clip left when the screen goes', async () => {
    const { hook, tagging } = await opened();

    act(() => { hook.result.current.keep({ full_name: 'Amina' }); });
    hook.unmount();

    await settled();
    expect(tagging.draft).toHaveBeenCalledWith({ mediaId: 'MED-1', values: { full_name: 'Amina' } });
  });

  it('a save that is taken: the next clip waiting opens, and what was said of the name stays on screen', async () => {
    const api = bridge([clip(1), clip(2, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), clip(3)]);
    const { hook, tagging } = await opened(api);

    act(() => { hook.result.current.keep({ full_name: 'Amina Otieno', condition: 'stable', region: 'kisumu', consent_status: 'yes' }); });
    await act(async () => { await hook.result.current.save(); });

    expect(tagging.save).toHaveBeenCalledWith({ mediaId: 'MED-1', revision: 1, values: { full_name: 'Amina Otieno', condition: 'stable', region: 'kisumu', consent_status: 'yes' } });
    expect(tagging.dropDraft).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(hook.result.current.current?.mediaId).toBe('MED-3');
    expect(hook.result.current).toMatchObject({ at: 2, left: 1, named: 1, busy: null, errors: null, dirty: false });
    expect(hook.result.current.notice).toMatchObject({ tone: 'success', text: 'Saved as AMINA_OTIENO_STABLE_KISUMU__C0001.mp4.' });
    expect(hook.result.current.clips['MED-1'].status).toBe('tagged');
  });

  it('the last clip saved: the sitting is over, and the count of what was named is kept', async () => {
    const { hook } = await opened(bridge([clip(1), clip(2, { status: 'tagged' })]));

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.current).toBeNull();
    expect(hook.result.current).toMatchObject({ phase: 'ready', left: 0, named: 1 });
  });

  it('a save with something wrong: the fields are marked, nothing moves, and what was typed stays', async () => {
    const api = bridge();
    const errors = { full_name: ['Enter the full name.'], consent_status: ['Say whether the person agreed to be filmed.'] };

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'invalid', errors }));
    const { hook } = await opened(api);

    act(() => { hook.result.current.keep({ condition: 'stable' }); });
    await act(async () => { await hook.result.current.save(); });

    expect(hook.result.current.errors).toEqual(errors);
    expect(hook.result.current.current?.mediaId).toBe('MED-1');
    expect(hook.result.current.values).toEqual({ condition: 'stable' });
    expect(hook.result.current.notice).toMatchObject({ tone: 'danger', text: 'Check the fields marked in red.' });
    expect(hook.result.current.busy).toBeNull();
  });

  it('a clip saved from another computer meanwhile: the person chooses between their values and their own', async () => {
    const api = bridge();

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'conflict', message: 'Saved elsewhere.', currentRevision: 4, currentValues: saved }));
    const { hook } = await opened(api);

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.dialog).toBe('conflict');
    expect(hook.result.current.conflict).toEqual({ currentRevision: 4, currentValues: saved });

    api.tagging.save = vi.fn(async (_payload: unknown) => ({ ok: true, clip: clip(1, { status: 'tagged', revision: 5 }), renamed: 'already' }));
    await act(async () => { await hook.result.current.save({ revision: 4, reason: 'The name was misspelt' }); });
    expect(api.tagging.save).toHaveBeenCalledWith({ mediaId: 'MED-1', revision: 4, values: {}, reason: 'The name was misspelt' });
    expect(hook.result.current.dialog).toBeNull();
    expect(hook.result.current.current?.mediaId).toBe('MED-2');
  });

  it('their values, chosen: the clip is read again and the typing is dropped', async () => {
    const api = bridge();
    const withTheirs = clip(1, { status: 'tagged', revision: 4, values: saved, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' });

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'conflict', message: 'Saved elsewhere.', currentRevision: 4, currentValues: saved }));
    const { hook, tagging } = await opened(api);

    act(() => { hook.result.current.keep({ full_name: 'Amina' }); });
    await act(async () => { await hook.result.current.save(); });
    api.tagging.get = vi.fn(async () => ({ ok: true, clip: withTheirs, form, draft: null, playback: plays, src: 'gate1-clip://clip/MED-1' }));

    await act(async () => { await hook.result.current.reload(); });
    expect(tagging.dropDraft).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(hook.result.current.dialog).toBeNull();
    expect(hook.result.current).toMatchObject({ values: saved, dirty: false, errors: null });
    expect(hook.result.current.current?.status).toBe('tagged');
  });

  it('a meeting closed while saving: the server’s words are shown, and a save is not tried again', async () => {
    const api = bridge();

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'closed', message: 'This meeting is closed.' }));
    const { hook, tagging } = await opened(api);

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.closed).toBe('This meeting is closed.');
    expect(hook.result.current.busy).toBeNull();

    api.tagging.save = vi.fn(async () => ({ ok: true, clip: clip(1), renamed: 'yes' }));
    await act(async () => { await hook.result.current.save(); });
    expect(tagging.save).toHaveBeenCalledTimes(1);
  });

  it('the server away for a save: nothing moves, and the notice offers to try again', async () => {
    const api = bridge();

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'unreachable', message: 'ECONNREFUSED' }));
    const { hook } = await opened(api);

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.notice).toMatchObject({ tone: 'warning', retry: 'save' });
    expect(hook.result.current.notice?.text).toBe('The server cannot be reached. Nothing was changed, and what you typed is kept on this computer.');
    expect(hook.result.current.current?.mediaId).toBe('MED-1');

    api.tagging.save = vi.fn(async () => ({ ok: false, reason: 'not-yours', message: 'Only the editor who copied this clip names it.' }));
    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.notice?.text).toBe('Only the editor who copied this clip names it.');
  });

  it('a clip kept without a name since the list was read: said without a way to try again, the list is read again, and the clip on screen says so', async () => {
    const api = bridge();
    const kept = clip(1, { status: 'untagged', storageState: 'queued' });
    let clips: ClipView[] = [clip(1), clip(2), clip(3)];

    api.tagging.list = vi.fn(async () => ({ ok: true as const, clips, from: 'server' as const, atIso: '2026-12-28T10:00:00.000Z' }));
    api.tagging.save = vi.fn(async () => { clips = [kept, clip(2), clip(3)]; return { ok: false, reason: 'untagged', message: 'kept' }; });
    const { hook } = await opened(api);

    expect(hook.result.current.left).toBe(3);

    await act(async () => { await hook.result.current.save(); });
    expect(api.tagging.list).toHaveBeenCalledTimes(2);
    expect(hook.result.current).toMatchObject({ busy: null, notice: { tone: 'warning', retry: undefined } });
    expect(hook.result.current.notice?.text).toBe('This clip is kept without a name by an administrator’s decision, so it cannot be named here.');
    expect(hook.result.current.current).toMatchObject({ mediaId: 'MED-1', status: 'untagged' });
    expect(hook.result.current.left).toBe(2);
  });

  it('a save the bridge loses: said as the server being away, and the screen is not left busy', async () => {
    const api = bridge();

    api.tagging.save = vi.fn(async () => { throw new Error('gone'); });
    const { hook } = await opened(api);

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current).toMatchObject({ busy: null, notice: { tone: 'warning', retry: 'save' } });
  });

  it('the next clip with typing not saved: asked first; said yes, the clip goes on and the typing is its draft', async () => {
    const { hook, tagging } = await opened();

    act(() => { hook.result.current.keep({ full_name: 'Amina' }); });
    await act(async () => { await hook.result.current.next(); });
    expect(hook.result.current.dialog).toBe('leave');
    expect(hook.result.current.current?.mediaId).toBe('MED-1');

    await act(async () => { await hook.result.current.next(true); });
    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    expect(tagging.draft).toHaveBeenCalledWith({ mediaId: 'MED-1', values: { full_name: 'Amina' } });
  });

  it('the next clip with nothing typed goes on without asking; past the last one, the sitting is over', async () => {
    const api = bridge([clip(1), clip(2)]);
    const { hook } = await opened(api);

    await act(async () => { await hook.result.current.next(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-2');

    await act(async () => { await hook.result.current.next(); });
    expect(hook.result.current.current).toBeNull();
  });

  it('back: the clip before, saved or not, with its latest values; from the ending, the last clip', async () => {
    const tagged = clip(1, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' });
    const { hook } = await opened(bridge([tagged, clip(2)]));

    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    await act(async () => { await hook.result.current.previous(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-1');
    expect(hook.result.current.values).toEqual(saved);

    // On: past the named clip to the one waiting, and past it to the ending
    await act(async () => { await hook.result.current.next(true); });
    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    await act(async () => { await hook.result.current.next(true); });
    expect(hook.result.current.current).toBeNull();

    await act(async () => { await hook.result.current.previous(); });
    expect(hook.result.current).toMatchObject({ at: 1, current: { mediaId: 'MED-2' } });
  });

  it('set aside: the reason and the note are sent, the next clip opens, and the reason is said as its list names it', async () => {
    const { hook, tagging } = await opened();

    await act(async () => { await hook.result.current.discard('duplicate', 'Same take as C0002'); });
    expect(tagging.discard).toHaveBeenCalledWith({ mediaId: 'MED-1', reason: 'duplicate', note: 'Same take as C0002' });
    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    expect(hook.result.current.left).toBe(2);
    expect(hook.result.current.notice?.text).toBe('Set aside: Same take as another clip.');
  });

  it('set aside, refused because the clip is on the server already: the question stays, with the reason', async () => {
    const api = bridge();

    api.tagging.discard = vi.fn(async () => ({ ok: false, reason: 'stored', message: 'stored' }));
    const { hook } = await opened(api);

    act(() => hook.result.current.askDiscard());
    await act(async () => { await hook.result.current.discard('duplicate', ''); });
    expect(hook.result.current).toMatchObject({ dialog: 'discard', busy: null, dialogError: 'This clip is on the server already, so it cannot be set aside from here. Correct its name if that is what is wrong, and tell your group leader.' });

    api.tagging.discard = vi.fn(async () => ({ ok: false, reason: 'invalid', errors: { reason: ['Choose why this clip is set aside.'] } }));
    await act(async () => { await hook.result.current.discard('', ''); });
    expect(hook.result.current.dialogError).toBe('Choose why this clip is set aside.');
  });

  it('taken back: the clip waits for a name again', async () => {
    const { hook } = await opened(bridge([clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), clip(2)]));

    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    await act(async () => { await hook.result.current.previous(); });
    await act(async () => { await hook.result.current.takeBack(); });
    expect(hook.result.current.current?.status).toBe('undecided');
    expect(hook.result.current.left).toBe(2);
    expect(hook.result.current.notice?.text).toBe('Taken back. The clip waits for a name again.');
  });

  it('clearing what was typed reads the clip again without its draft', async () => {
    const { hook, tagging } = await opened();

    act(() => { hook.result.current.keep({ full_name: 'Amina' }); });
    await act(async () => { await hook.result.current.dropTyping(); });
    expect(tagging.dropDraft).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(hook.result.current).toMatchObject({ values: {}, dirty: false });
  });

  it('the list that cannot be read is a screen of its own; the clip that cannot be opened is said above the list', async () => {
    const away = bridge();

    away.tagging.list = vi.fn(async () => ({ ok: false, reason: 'unreachable', message: 'ECONNREFUSED' }));
    const failed = renderHook(() => useTagging(away));

    await act(async () => { await failed.result.current.open(); });
    expect(failed.result.current.phase).toBe('failed');

    cleanup();
    const api = bridge();
    const unknown = bridge();

    unknown.tagging.get = vi.fn(async () => ({ ok: false, reason: 'unknown', message: '' }));
    api.tagging.get = unknown.tagging.get;
    const { hook } = await opened(api);

    expect(hook.result.current.phase).toBe('ready');
    expect(hook.result.current.notice?.text).toBe('This clip could not be opened.');
  });

  it('reads the list again when the window is shown, and knows when the server is back', async () => {
    const { hook, tagging } = await opened();

    expect(tagging.list).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(tagging.list).toHaveBeenCalledTimes(2);

    // The server went away between two looks
    let from: 'server' | 'this-computer' = 'this-computer';

    tagging.list = vi.fn(async () => ({ ok: true, clips: [clip(1), clip(2)], from, atIso: '' }));
    await act(async () => { await hook.result.current.refresh(); });
    expect(hook.result.current.from).toBe('this-computer');

    from = 'server';
    await act(async () => { await hook.result.current.refresh(); });
    expect(hook.result.current.from).toBe('server');
  });

  it('while the screen is not shown, the list is not read again', async () => {
    const api = bridge();
    const hook = renderHook(() => useTagging(api, false));

    await act(async () => { await hook.result.current.open(); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(api.tagging.list).toHaveBeenCalledTimes(1);
  });
});

describe('the small form beside the system’s player', () => {
  const hevc: Playback = { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' };

  /** A stand-in whose player choice follows the clip: MED-2 plays in the window's own player, the rest elsewhere */
  function beside(onDone: Floating['onDone'], clips: ClipView[] = [clip(1), clip(2), clip(3)]) {
    const api = bridge(clips);

    api.tagging.get = vi.fn(async ({ mediaId }: { mediaId: string }) => {
      const found = clips.find((here) => here.mediaId === mediaId) ?? null;

      return found
        ? { ok: true, clip: found, form, draft: null, playback: mediaId === 'MED-2' ? plays : hevc, src: mediaId === 'MED-2' ? 'gate1-clip://clip/MED-2' : '' }
        : { ok: false, reason: 'unknown', message: '' };
    });

    const hook = renderHook(() => useTagging(api, true, { onDone }));

    return { hook, tagging: api.tagging };
  }

  it('opens on the clip it was asked for, and opens it in the system’s player', async () => {
    const onDone = vi.fn();
    const { hook, tagging } = beside(onDone, [clip(1, { status: 'tagged' }), clip(2), clip(3)]);

    await act(async () => { await hook.result.current.openAt('MED-3'); });

    expect(hook.result.current.current?.mediaId).toBe('MED-3');
    expect(tagging.openExternal).toHaveBeenCalledWith({ mediaId: 'MED-3' });
    expect(hook.result.current.openedExternal).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a save opens the next clip in the player by itself', async () => {
    const onDone = vi.fn();
    const { hook, tagging } = beside(onDone, [clip(1), clip(2, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), clip(3)]);

    await act(async () => { await hook.result.current.openAt('MED-1'); });
    expect(tagging.openExternal).toHaveBeenCalledTimes(1);

    await act(async () => { await hook.result.current.save(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-3');
    expect(tagging.openExternal).toHaveBeenLastCalledWith({ mediaId: 'MED-3' });
    expect(tagging.openExternal).toHaveBeenCalledTimes(2);
  });

  it('a clip the window’s own player can play is handed back to the window, not shown', async () => {
    const onDone = vi.fn();
    const { hook, tagging } = beside(onDone);

    await act(async () => { await hook.result.current.openAt('MED-1'); });
    await act(async () => { await hook.result.current.next(true); });

    expect(onDone).toHaveBeenCalledWith('MED-2');
    expect(hook.result.current.current?.mediaId).toBe('MED-1');
    expect(tagging.get).toHaveBeenCalledWith({ mediaId: 'MED-2' });
  });

  it('past the last clip: done, with nothing named; asked for a clip that is not there, the first waiting one opens', async () => {
    const onDone = vi.fn();
    const { hook } = beside(onDone, [clip(1)]);

    await act(async () => { await hook.result.current.openAt('MED-1'); });
    await act(async () => { await hook.result.current.save(); });
    expect(onDone).toHaveBeenLastCalledWith(null);

    cleanup();
    const other = beside(onDone);
    await act(async () => { await other.hook.result.current.openAt('MED-404'); });
    expect(other.hook.result.current.current?.mediaId).toBe('MED-1');
  });

  it('nothing waiting at all: done at once', async () => {
    const onDone = vi.fn();
    const { hook } = beside(onDone, [clip(1, { status: 'tagged' })]);

    await act(async () => { await hook.result.current.openAt('MED-404'); });
    expect(onDone).toHaveBeenCalledWith(null);
    expect(hook.result.current.current).toBeNull();
  });
});

describe('the window while the small form is away beside the player', () => {
  const hevc: Playback = { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' };

  /** The bridge with the main process's say-so, so that the window can be told things */
  function told() {
    const api = bridge([clip(1), clip(2), clip(3)]);
    const heard: Record<string, Array<(payload: unknown) => void>> = {};
    const on = (channel: string) => (handler: (payload: unknown) => void) => { heard[channel] = [...(heard[channel] ?? []), handler]; return () => undefined; };

    (api as any).events = { on: (channel: string, handler: (payload: unknown) => void) => on(channel)(handler) };

    return { api, say: (channel: string, payload: unknown) => { for (const handler of heard[channel] ?? []) handler(payload); } };
  }

  it('is told the form is open, and opens the clip in the player with it', async () => {
    const { api, say } = told();
    const open = vi.fn(async () => ({ ok: true as const }));

    (api as any).floating = { open };
    const hook = renderHook(() => useTagging(api));

    await act(async () => { await hook.result.current.open(); });
    await act(async () => { say('tagging:floating', { open: true, mediaId: 'MED-1' }); });
    await act(async () => { await hook.result.current.openExternal(); });

    expect(open).toHaveBeenCalledWith({ mediaId: 'MED-1' });
    expect(api.tagging.openExternal).not.toHaveBeenCalled();
    expect(hook.result.current.floating).toBe(true);
  });

  it('when the form goes, the list is read again and the clip it was on opens here with what was saved there', async () => {
    const { api, say } = told();
    const saved = clip(1, { status: 'tagged', revision: 2, values: savedValues, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' });
    let clips = [clip(1), clip(2), clip(3)];
    const hook = renderHook(() => useTagging(api));

    api.tagging.list = vi.fn(async () => ({ ok: true, clips, from: 'server' as const, atIso: '' }));
    await act(async () => { await hook.result.current.open(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-1');

    // The form saved the clip and was closed on it
    clips = [saved, clip(2), clip(3)];
    api.tagging.get = vi.fn(async ({ mediaId }: { mediaId: string }) => ({ ok: true, clip: clips.find((here) => here.mediaId === mediaId), form, draft: null, playback: hevc, src: '' }));
    await act(async () => { say('tagging:floating', { open: false, mediaId: 'MED-1' }); await settled(); });

    expect(hook.result.current.floating).toBe(false);
    expect(hook.result.current.current?.status).toBe('tagged');
    expect(hook.result.current.values).toEqual(savedValues);
    expect(hook.result.current.left).toBe(2);
  });

  it('told nothing of the clip it was on, the next one waiting opens; a clip the window can play, handed back, opens in its player', async () => {
    const { api, say } = told();
    const saved = clip(1, { status: 'tagged', revision: 2, values: savedValues, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' });
    let clips = [clip(1), clip(2, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), clip(3)];
    const hook = renderHook(() => useTagging(api));

    api.tagging.list = vi.fn(async () => ({ ok: true, clips, from: 'server' as const, atIso: '' }));
    await act(async () => { await hook.result.current.open(); });

    clips = [saved, clips[1], clip(3)];
    api.tagging.get = vi.fn(async ({ mediaId }: { mediaId: string }) => ({ ok: true, clip: clips.find((here) => here.mediaId === mediaId), form, draft: null, playback: plays, src: `gate1-clip://clip/${mediaId}` }));
    await act(async () => { say('tagging:floating', { open: false, mediaId: null }); await settled(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-3');

    await act(async () => { say('tagging:floating', { open: false, mediaId: 'MED-2' }); await settled(); });
    expect(hook.result.current.current?.mediaId).toBe('MED-2');
    expect(hook.result.current.src).toBe('gate1-clip://clip/MED-2');
  });
});

const savedValues: TagValues = { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu', consent_status: 'yes' };

