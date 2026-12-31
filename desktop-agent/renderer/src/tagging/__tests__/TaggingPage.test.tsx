// @vitest-environment jsdom
import React from 'react';
import { DEFAULT_FIELDS } from '../../../../src/core/tagging/template';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FloatingTagWindow } from '../FloatingTagWindow';
import { formatNamed, reasonLabel, TaggingPage, whyElsewhere } from '../TaggingPage';
import type { useTagging } from '../useTagging';
import type { ClipView, FieldErrors, Playback, TagForm, TagValues } from '../types';

afterEach(cleanup);

type Tagging = ReturnType<typeof useTagging>;

const form: TagForm = {
  required: { full_name: true, age: false, condition: true, region: true, consent: true },
  fields: { ...DEFAULT_FIELDS },
  conditions: [{ value: 'stable', label: 'Stable' }, { value: 'critical', label: 'Critical' }],
  regions: [{ value: 'kisumu', label: 'Kisumu' }],
  discard_reasons: [{ value: 'duplicate', label: 'Same take as another clip' }, { value: 'unusable', label: 'Unusable' }],
  filename_template: '{FULLNAME}_{AGE}_{CONDITION}_{REGION}__{CLIPTAG}',
};
const plays: Playback = { how: 'window', container: 'mp4', video: 'avc1', audio: 'mp4a' };
const hevc: Playback = { how: 'system', container: 'mp4', video: 'hvc1', audio: 'mp4a', reason: 'video' };

function clip(at: number, over: Partial<ClipView> = {}): ClipView {
  return {
    mediaId: `MED-${at}`, clipTag: `C000${at}`, eventName: 'Nairobi 2027', cardLabel: 'SD-014', status: 'undecided', revision: 1, values: null, proposed: null, displayFilename: null, discard: null,
    storageState: 'not_queued', localPath: `/copies/C000${at}.MP4`, sizeBytes: 10, originalFilename: `C000${at}.MP4`, hasDraft: false, needsName: false, ...over,
  };
}

/** The screen's state as the hook would hold it, with the person's words as spies */
function tagging(over: Partial<Tagging> = {}): Tagging {
  return {
    phase: 'ready', from: 'server', order: ['MED-1', 'MED-2'], clips: { 'MED-1': clip(1), 'MED-2': clip(2) }, at: 0, form, values: {}, dirty: false, fromName: false, errors: null, playback: plays, src: 'gate1-clip://clip/MED-1',
    busy: null, notice: null, dialog: null, dialogError: null, conflict: null, closed: null, openedExternal: false, named: 0, floating: false,
    current: clip(1), left: 2, open: vi.fn(async () => undefined), openAt: vi.fn(async () => undefined), refresh: vi.fn(async () => null), resume: vi.fn(async () => undefined), nameFile: vi.fn(async () => undefined), goTo: vi.fn(async () => undefined), goToFirstWaiting: vi.fn(),
    next: vi.fn(async () => undefined), previous: vi.fn(async () => undefined), keep: vi.fn(), save: vi.fn(async () => undefined), discard: vi.fn(async () => undefined), takeBack: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => undefined), reload: vi.fn(async () => undefined), dropTyping: vi.fn(async () => undefined), retry: vi.fn(), flush: vi.fn(async () => undefined),
    askDiscard: vi.fn(), askLeave: vi.fn(), closeDialog: vi.fn(), dismissNotice: vi.fn(), ...over,
  };
}

const show = (state: Tagging, platform = 'darwin') => {
  const onLeave = vi.fn();

  render(<TaggingPage tagging={state} platform={platform} onLeave={onLeave} />);

  return onLeave;
};
const all = (state: ClipView[]) => Object.fromEntries(state.map((here) => [here.mediaId, here]));

describe('the naming words', () => {
  it('say a format as a person does, or as its code when the words do not know it, and why it plays elsewhere', () => {
    expect(formatNamed(hevc)).toBe('HEVC');
    expect(formatNamed({ how: 'system', container: 'mp4', video: 'apch', audio: null, reason: 'video' })).toBe('ProRes');
    expect(formatNamed({ how: 'system', container: 'mp4', video: null, audio: 'sowt', reason: 'audio' })).toBe('PCM sound');
    expect(formatNamed({ how: 'system', container: 'mxf', video: null, audio: null, reason: 'container' })).toBe('MXF');
    expect(formatNamed({ how: 'system', container: 'mp4', video: 'zzzz', audio: null, reason: 'video' })).toBe('a format');
    expect(whyElsewhere(hevc)).toBe('It is filmed in HEVC, which this window cannot play.');
    expect(whyElsewhere({ how: 'system', container: 'mp4', video: null, audio: 'sowt', reason: 'audio' })).toBe('Its sound is PCM sound, which this window cannot play.');
    expect(whyElsewhere({ how: 'system', container: 'avi', video: null, audio: null, reason: 'container' })).toBe('The file is AVI, which this window cannot play.');
    expect(whyElsewhere({ how: 'system', container: null, video: null, audio: null, reason: 'unreadable' })).toBe('This window could not read the file.');
  });

  it('say a reason for setting a clip aside as its list names it', () => {
    expect(reasonLabel(form, 'duplicate')).toBe('Same take as another clip');
    expect(reasonLabel(form, 'something-else')).toBe('something-else');
    expect(reasonLabel(null, 'unusable')).toBe('unusable');
    expect(reasonLabel(form, null)).toBe('');
  });
});

describe('the tagging screen', () => {
  it('while the clips are read: the shapes of what comes, and the way back', () => {
    show(tagging({ phase: 'listing', current: null }));

    expect(screen.getByRole('button', { name: '← Back to Today' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('button', { name: /Save and next/ })).not.toBeInTheDocument();
  });

  it('a list that cannot be read: said, and a way to try again', () => {
    const state = tagging({ phase: 'failed', from: null, current: null, order: [], clips: {}, left: 0 });

    show(state);
    expect(screen.getByRole('alert')).toHaveTextContent('The clips on this computer could not be read. Try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.open).toHaveBeenCalledTimes(1);
  });

  it('nothing to name: says so, and the way back is the one thing to do', () => {
    const onLeave = show(tagging({ order: [], clips: {}, current: null, left: 0, playback: null, src: null }));

    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Nothing to name.');
    expect(screen.getByText('Every clip on this computer already has a name. Copy a card, and its clips wait here for you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Today' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('every clip named: the ending counts what the person named, and the way back goes to the last clip', () => {
    const state = tagging({ current: null, at: -1, left: 0, named: 3, playback: null, src: null });

    show(state);
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('All caught up.');
    expect(screen.getByText('You named 3 clips. Every clip is named.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to them' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(state.goTo).toHaveBeenCalledWith(1);
  });

  it('clips left undecided: said how many, and the way to them', () => {
    const state = tagging({ current: null, at: -1, left: 1, named: 1, playback: null, src: null });

    show(state);
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('1 clip was left undecided.');
    expect(screen.getByText('They are on your group leader’s list until they are named.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to them' }));
    expect(state.goToFirstWaiting).toHaveBeenCalledTimes(1);
  });

  it('a clip: where it is, how many wait, its form, and the name it will be given', () => {
    const state = tagging({ values: { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu' } });

    show(state);
    expect(screen.getByText('SD-014 · Clip 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('2 left')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Name this clip');
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Amina Otieno');
    expect(screen.getByLabelText('Age')).toHaveValue('34');
    expect(screen.getByRole('combobox', { name: 'Condition' })).toHaveValue('stable');
    expect(screen.getByRole('combobox', { name: 'Region' })).toHaveValue('kisumu');
    expect(screen.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'No' })).not.toBeChecked();
    expect(screen.getByText('Will be saved as')).toBeInTheDocument();
    expect(screen.getByText('AMINA_OTIENO_34_STABLE_KISUMU__C0001.mp4')).toBeInTheDocument();
    expect(document.querySelector('video')).toHaveAttribute('src', 'gate1-clip://clip/MED-1');
    expect(screen.getByText(/Enter in a field or ⌘ \+ Enter saves/)).toBeInTheDocument();
  });

  it('a clip an administrator kept without a name: said so, with nothing to fill in and no Save; Set aside is still offered', () => {
    const kept = clip(1, { status: 'untagged', storageState: 'queued', originalFilename: 'FILE0001.MP4', localPath: '/copies/FILE0001.MP4' });
    const state = tagging({ clips: { 'MED-1': kept, 'MED-2': clip(2) }, current: kept, values: {}, left: 1 });

    show(state);
    expect(screen.getByText('SD-014 · Clip 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('1 left · Kept without a name')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Kept without a name');
    expect(screen.getByRole('status')).toHaveTextContent('An administrator decided that this clip goes to the server as it is. It cannot be named here. You can still set it aside.');
    expect(screen.queryByRole('textbox', { name: 'Full name' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save and next/ })).not.toBeInTheDocument();
    expect(screen.getByText('Goes up as FILE0001.MP4')).toBeInTheDocument();
    expect(screen.queryByText('C0001.mp4')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set aside' })).toBeEnabled();
    expect(document.querySelector('video')).toHaveAttribute('src', 'gate1-clip://clip/MED-1');

    // Enter saves nothing; ⌘ D still asks to set it aside
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    expect(state.save).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'd', metaKey: true });
    expect(state.askDiscard).toHaveBeenCalledTimes(1);
  });

  it('says when the form was opened with the details read from the file’s name, until something is typed', () => {
    const read = { full_name: 'Mary Wanjiku', age: '34', condition: 'asthma', region: 'nairobi' };
    const words = 'This file was already named. Its details were read from the name: check them, then save.';
    const { rerender } = render(<TaggingPage tagging={tagging({ values: read, fromName: true })} platform="darwin" onLeave={() => undefined} />);

    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Mary Wanjiku');
    expect(screen.queryByRole('button', { name: 'Clear what I typed' })).not.toBeInTheDocument();

    // Once something is typed the values are the person's own, and the words go
    rerender(<TaggingPage tagging={tagging({ values: { ...read, full_name: 'Amina' }, fromName: true, dirty: true })} platform="darwin" onLeave={() => undefined} />);
    expect(screen.queryByText(words)).not.toBeInTheDocument();

    // And a file with a camera's name says nothing of the kind
    rerender(<TaggingPage tagging={tagging()} platform="darwin" onLeave={() => undefined} />);
    expect(screen.queryByText(words)).not.toBeInTheDocument();
  });

  it('has the cursor waiting in the first field of each clip that comes on screen', () => {
    const { rerender } = render(<TaggingPage tagging={tagging()} platform="darwin" onLeave={() => undefined} />);

    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus();

    // A field somewhere else on the screen has the focus, and the next clip comes on
    (screen.getByRole('button', { name: 'Previous' }) as HTMLElement).focus();
    rerender(<TaggingPage tagging={tagging({ at: 1, current: clip(2), clips: all([clip(1), clip(2)]) })} platform="darwin" onLeave={() => undefined} />);
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus();
  });

  it('what is typed goes to the form as it is typed', () => {
    const state = tagging();

    show(state);
    fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Amina' } });
    expect(state.keep).toHaveBeenCalledWith({ full_name: 'Amina' });
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    expect(state.keep).toHaveBeenCalledWith({ consent_status: 'yes' });
  });

  it('Save and next: the button, Enter in a field, and ⌘ Enter from anywhere', () => {
    const state = tagging();

    show(state);
    fireEvent.click(screen.getByRole('button', { name: /Save and next/ }));
    expect(state.save).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'Enter' });
    expect(state.save).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'Enter', metaKey: true });
    expect(state.save).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Full name' }), { key: 'Enter' });
    expect(state.save).toHaveBeenCalledTimes(3);

    // On Windows the word is Ctrl
    cleanup();
    show(tagging(), 'win32');
    expect(screen.getByRole('button', { name: /Save and next/ })).toHaveTextContent('Ctrl');
    expect(screen.getByText(/Ctrl \+ Enter saves/)).toBeInTheDocument();
  });

  it('a save is not sent while another is under way, nor when the meeting is closed', () => {
    show(tagging({ busy: 'saving' }));
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    cleanup();
    const closed = tagging({ closed: 'This meeting is closed.' });

    show(closed);
    expect(screen.getByRole('alert')).toHaveTextContent('This meeting is closed.');
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: /Save and next/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Set aside' })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    expect(closed.save).not.toHaveBeenCalled();
  });

  it('the server away: said above the clip, and nothing is sent until it is back', () => {
    const state = tagging({ from: 'this-computer' });

    show(state);
    expect(screen.getByText('The server is away. What you type is kept on this computer, and Save works when the server is back.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save and next/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Set aside' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Amina' } });
    expect(state.keep).toHaveBeenCalledWith({ full_name: 'Amina' });
  });

  it('what is wrong with a save is marked under each field once it was tried', () => {
    const errors: FieldErrors = { full_name: ['Enter the full name.'], consent_status: ['Say whether the person agreed to be filmed.'] };

    show(tagging({ errors }));

    expect(screen.getByText('Enter the full name.')).toHaveRole('alert');
    expect(screen.getByText('Say whether the person agreed to be filmed.')).toHaveRole('alert');
    expect(screen.getByLabelText('Age')).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('combobox', { name: 'Region' })).not.toHaveAttribute('aria-invalid');
  });

  it('what was said of a save stays above the next clip until it is dismissed', () => {
    const state = tagging({ notice: { key: 1, tone: 'success', text: 'Saved as AMINA_OTIENO_STABLE_KISUMU__C0001.mp4.' } });

    show(state);
    expect(screen.getByRole('status')).toHaveTextContent('Saved as AMINA_OTIENO_STABLE_KISUMU__C0001.mp4.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(state.dismissNotice).toHaveBeenCalledTimes(1);
  });

  it('a save the server did not take: said, with the way to try it again', () => {
    const state = tagging({ notice: { key: 1, tone: 'warning', text: 'The server cannot be reached.', retry: 'save' } });

    show(state);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.retry).toHaveBeenCalledTimes(1);
  });

  it('Previous and Next clip go to the clips around; on the first there is no Previous, on the last no Next', () => {
    const first = tagging();
    const middle = tagging({ order: ['MED-1', 'MED-2', 'MED-3'], clips: all([clip(1), clip(2), clip(3)]), at: 1, current: clip(2), left: 3 });

    show(first);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next clip' }));
    expect(first.next).toHaveBeenCalledTimes(1);

    cleanup();
    show(middle);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(middle.previous).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next clip' }));
    expect(middle.next).toHaveBeenCalledTimes(1);

    cleanup();
    show(tagging({ at: 1, current: clip(2), left: 1 }));
    expect(screen.getByRole('button', { name: 'Next clip' })).toBeDisabled();
  });

  it('Shift with the arrows goes to the clips around, but never while a field is being typed in', () => {
    const state = tagging();

    show(state);
    fireEvent.keyDown(document.body, { key: 'ArrowRight', shiftKey: true });
    expect(state.next).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
    expect(state.previous).toHaveBeenCalledTimes(1);

    // Selecting text with Shift and an arrow is left alone
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Full name' }), { key: 'ArrowRight', shiftKey: true });
    expect(state.next).toHaveBeenCalledTimes(1);
  });

  it('Space plays and pauses the clip, and the arrows seek it, when nothing else has the focus', () => {
    const state = tagging();

    show(state);
    const video = document.querySelector('video') as HTMLVideoElement;
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => undefined);

    Object.defineProperty(video, 'paused', { configurable: true, get: () => true });
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(play).toHaveBeenCalledTimes(1);

    Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
    fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(pause).toHaveBeenCalledTimes(1);

    Object.defineProperty(video, 'duration', { configurable: true, get: () => 60 });
    video.currentTime = 10;
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(video.currentTime).toBe(15);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(video.currentTime).toBe(10);

    // The player's own controls keep the keys when they have the focus
    fireEvent.keyDown(video, { code: 'Space', key: ' ' });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('a clip named before: says so, and shows the name a new save would give', () => {
    const saved: TagValues = { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu', consent_status: 'yes' };
    const named = clip(1, { status: 'tagged', revision: 2, values: saved, displayFilename: 'AMINA_OTIENO_STABLE_KISUMU__C0001.mp4' });

    show(tagging({ clips: { 'MED-1': named, 'MED-2': clip(2) }, current: named, values: saved, left: 1 }));
    expect(screen.getByText('Saved before as AMINA_OTIENO_STABLE_KISUMU__C0001.mp4. Saving again makes a new version.')).toBeInTheDocument();
    expect(screen.getByText('AMINA_OTIENO_34_STABLE_KISUMU__C0001.mp4')).toBeInTheDocument();
  });

  it('what was typed can be cleared; with nothing typed there is nothing to clear', () => {
    const state = tagging({ dirty: true, values: { full_name: 'Amina' } });

    show(state);
    fireEvent.click(screen.getByRole('button', { name: 'Clear what I typed' }));
    expect(state.dropTyping).toHaveBeenCalledTimes(1);

    cleanup();
    show(tagging());
    expect(screen.queryByRole('button', { name: 'Clear what I typed' })).not.toBeInTheDocument();
  });

  it('Back to Today leaves the screen', () => {
    const onLeave = show(tagging());

    fireEvent.click(screen.getByRole('button', { name: '← Back to Today' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
  it('a clip whose file the person renamed in the folder says so, with the name it should have, and gives it its name', async () => {
    const renamed = clip(1, { status: 'tagged', revision: 2, displayFilename: 'MARY_34__C0001.mp4', localPath: '/copies/interview-take-2.mp4', needsName: true });
    const queue = tagging({ clips: { 'MED-1': renamed, 'MED-2': clip(2) }, current: renamed });

    render(<TaggingPage tagging={queue} platform="darwin" onLeave={() => undefined} />);

    const said = screen.getByRole('status');

    expect(said).toHaveTextContent('The file was renamed in the folder to interview-take-2.mp4. Its name should be MARY_34__C0001.mp4.');
    expect(screen.queryByText(/Saved before as/)).not.toBeInTheDocument();

    fireEvent.click(within(said).getByRole('button', { name: 'Give it its name' }));
    await Promise.resolve();

    expect(queue.nameFile).toHaveBeenCalledWith('MED-1');
  });

  it('a clip whose file carries its name says nothing of a rename', () => {
    const named = clip(1, { status: 'tagged', revision: 2, displayFilename: 'MARY_34__C0001.mp4', localPath: '/copies/MARY_34__C0001.mp4' });

    render(<TaggingPage tagging={tagging({ clips: { 'MED-1': named, 'MED-2': clip(2) }, current: named })} platform="darwin" onLeave={() => undefined} />);

    expect(screen.queryByRole('button', { name: 'Give it its name' })).not.toBeInTheDocument();
  });
});

describe('a clip that plays in the system’s player', () => {
  it('says why, in the format’s own name, and opens it there; then says it is open, and can open it again', async () => {
    const state = tagging({ playback: hevc, src: '' });

    show(state);
    expect(document.querySelector('video')).toBeNull();
    expect(screen.getByText('It is filmed in HEVC, which this window cannot play.')).toBeInTheDocument();
    expect(screen.getByText('This clip plays in your video player, not in this window.')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open in my video player' })); });
    expect(state.openExternal).toHaveBeenCalledTimes(1);

    cleanup();
    show(tagging({ playback: hevc, src: '', openedExternal: true }));
    expect(screen.getByText('Playing in your video player. The form is here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open it again' })).toBeInTheDocument();
  });

  it('a file the window’s player refuses is opened in the system’s player instead; a file gone from this computer is said', () => {
    show(tagging());
    fireEvent.error(document.querySelector('video') as HTMLVideoElement);
    expect(screen.getByText('This clip did not play here. Open it in your video player.')).toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();

    // The next clip is tried in the window's player again
    expect(screen.getByRole('button', { name: 'Next clip' })).toBeInTheDocument();

    cleanup();
    show(tagging({ playback: { how: 'system', container: null, video: null, audio: null, reason: 'unreadable' }, src: '', clips: { 'MED-1': clip(1, { localPath: null }), 'MED-2': clip(2) }, current: clip(1, { localPath: null }) }));
    expect(screen.getByText('The file is not on this computer any more. It can still be named.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open in my video player' })).not.toBeInTheDocument();
  });
});

describe('setting a clip aside', () => {
  it('asks why first, then sends the reason and the note, and moves on', async () => {
    const state = tagging();

    show(state);
    fireEvent.click(screen.getByRole('button', { name: 'Set aside' }));
    expect(state.askDiscard).toHaveBeenCalledTimes(1);

    cleanup();
    const asking = tagging({ dialog: 'discard' });

    show(asking);
    const dialog = screen.getByRole('dialog');

    expect(dialog).toHaveAccessibleName('Set this clip aside?');
    expect(dialog).toHaveTextContent('The file stays on this computer and is never uploaded.');
    expect(within(dialog).getByRole('button', { name: 'Set aside' })).toBeDisabled();

    fireEvent.change(within(dialog).getByRole('combobox', { name: /^Why/ }), { target: { value: 'duplicate' } });
    fireEvent.change(within(dialog).getByLabelText('A note, if you like'), { target: { value: 'Same take as C0002' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Set aside' })); });
    expect(asking.discard).toHaveBeenCalledWith('duplicate', 'Same take as C0002');

    // Keep working closes the question and sends nothing
    cleanup();
    const kept = tagging({ dialog: 'discard' });

    show(kept);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep working' }));
    expect(kept.closeDialog).toHaveBeenCalledTimes(1);
    expect(kept.discard).not.toHaveBeenCalled();
  });

  it('what was wrong with a setting aside is said in the question, which stays open', () => {
    show(tagging({ dialog: 'discard', dialogError: 'This clip is on the server already, so it cannot be set aside from here.' }));

    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByRole('alert')).toHaveTextContent('This clip is on the server already, so it cannot be set aside from here.');
    expect(within(dialog).getByRole('button', { name: 'Keep working' })).toBeEnabled();
  });

  it('a clip set aside: says why, as its list names it, and offers to take it back', () => {
    const aside = clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } });
    const state = tagging({ clips: { 'MED-1': aside, 'MED-2': clip(2) }, current: aside, left: 1 });

    show(state);
    expect(screen.getByText('1 left · Set aside: Same take as another clip.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set aside' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take back' }));
    expect(state.takeBack).toHaveBeenCalledTimes(1);
  });

  it('⌘ D asks to set the clip aside; not for one already set aside', () => {
    const state = tagging();

    show(state);
    fireEvent.keyDown(window, { key: 'd', metaKey: true });
    expect(state.askDiscard).toHaveBeenCalledTimes(1);

    cleanup();
    const aside = tagging({ clips: { 'MED-1': clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } }), 'MED-2': clip(2) }, current: clip(1, { status: 'discarded', discard: { reason: 'duplicate', note: null } }) });

    show(aside);
    fireEvent.keyDown(window, { key: 'd', metaKey: true });
    expect(aside.askDiscard).not.toHaveBeenCalled();
  });
});

describe('leaving a clip undecided', () => {
  it('says what stays, and keeps working or goes on to the next clip', () => {
    const state = tagging({ dialog: 'leave', dirty: true });

    show(state);
    const dialog = screen.getByRole('dialog');

    expect(dialog).toHaveAccessibleName('Leave this clip undecided?');
    expect(dialog).toHaveTextContent('What you typed stays as a draft on this computer for this clip.');
    // While a question is open, the shortcuts keep quiet
    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    expect(state.save).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next clip' }));
    expect(state.closeDialog).toHaveBeenCalledTimes(1);
    expect(state.next).toHaveBeenCalledWith(true);

    cleanup();
    const staying = tagging({ dialog: 'leave' });

    show(staying);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep working' }));
    expect(staying.next).not.toHaveBeenCalled();
  });
});

describe('a clip saved from another computer meanwhile', () => {
  const saved: TagValues = { full_name: 'Amina Otieno', age: '34', condition: 'stable', region: 'kisumu', consent_status: 'yes', notes: 'Second interview' };

  it('shows their values, and asks for the why before saving over them', async () => {
    const state = tagging({ dialog: 'conflict', conflict: { currentRevision: 4, currentValues: saved } });

    show(state);
    const dialog = screen.getByRole('dialog');

    expect(dialog).toHaveAccessibleName('This clip was updated by someone else.');
    expect(within(dialog).getByText('Amina Otieno')).toBeInTheDocument();
    expect(within(dialog).getByText('Stable')).toBeInTheDocument();
    expect(within(dialog).queryByText('stable')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Yes')).toBeInTheDocument();
    expect(within(dialog).getByText('Second interview')).toBeInTheDocument();
    expect(within(dialog).queryByText('Consent note')).not.toBeInTheDocument();

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save mine anyway' })); });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Say why your values should stand, in a few words.');
    expect(state.save).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText('Why your values should stand (kept with the clip)'), { target: { value: 'The name was misspelt' } });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save mine anyway' })); });
    expect(state.save).toHaveBeenCalledWith({ revision: 4, reason: 'The name was misspelt' });
  });

  it('their values, chosen: the clip is read again', () => {
    const state = tagging({ dialog: 'conflict', conflict: { currentRevision: 4, currentValues: null } });

    show(state);
    expect(screen.queryByText('Amina Otieno')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Use their values' }));
    expect(state.reload).toHaveBeenCalledTimes(1);
  });
});

describe('while the small form is beside the player', () => {
  it('the window says where the clip is being named, and offers to show the form', () => {
    const state = tagging({ playback: hevc, src: '', floating: true, openedExternal: true });

    show(state);
    expect(screen.getByText('The small form is beside your video player, naming this clip. Finish it there.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show the form' }));
    expect(state.openExternal).toHaveBeenCalledTimes(1);
  });
});

describe('the small form itself', () => {
  const open = (state: Tagging) => {
    const onLeave = vi.fn();

    render(<TaggingPage tagging={state} platform="darwin" onLeave={onLeave} floating />);

    return onLeave;
  };

  it('is the form alone: no player, Close for Back, the clips around it in the header, and the decision in a bar of its own', () => {
    const state = tagging({ order: ['MED-1', 'MED-2', 'MED-3'], clips: all([clip(1), clip(2), clip(3)]), at: 1, current: clip(2), left: 3, playback: hevc, src: '' });

    open(state);
    expect(document.querySelector('video')).toBeNull();
    expect(screen.queryByText('It is filmed in HEVC, which this window cannot play.')).not.toBeInTheDocument();
    expect(screen.getByText('SD-014 · Clip 2 of 3')).toBeInTheDocument();
    expect(screen.getByText('3 left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back to Today/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(state.previous).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Next clip' }));
    expect(state.next).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Save and next/ }));
    expect(state.save).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Enter saves · Shift + ← → other clips · ⌘ + D sets aside')).toBeInTheDocument();
  });

  it('Enter in a field saves there as it does in the window', () => {
    const state = tagging({ playback: hevc, src: '' });

    open(state);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Full name' }), { key: 'Enter' });
    expect(state.save).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'd', metaKey: true });
    expect(state.askDiscard).toHaveBeenCalledTimes(1);
  });
});

describe('the small form’s window', () => {
  const form = {
    required: { full_name: true, age: false, condition: true, region: true, consent: true }, conditions: [], regions: [], discard_reasons: [], filename_template: '{FULLNAME}__{CLIPTAG}',
  };
  const hevc = { how: 'system' as const, container: 'mp4' as const, video: 'hvc1', audio: 'mp4a', reason: 'video' as const };
  const plays = { how: 'window' as const, container: 'mp4' as const, video: 'avc1', audio: 'mp4a' };
  const clip = (at: number, over: Partial<ClipView> = {}): ClipView => ({ mediaId: `MED-${at}`, clipTag: `C000${at}`, eventName: null, cardLabel: 'SD-014', status: 'undecided', revision: 1, values: null, proposed: null, displayFilename: null, discard: null, storageState: 'not_queued', localPath: `/c/${at}.MP4`, sizeBytes: 1, originalFilename: '', hasDraft: false, needsName: false, ...over });

  /** The main process as the small form talks to it */
  function bridge() {
    const api = {
      core: { getStatus: async () => ({ platform: 'win32' }) },
      tagging: {
        list: vi.fn(async () => ({ ok: true as const, clips: [clip(1), clip(2), clip(3)], from: 'server' as const, atIso: '' })),
        get: vi.fn(async ({ mediaId }: { mediaId: string }) => ({ ok: true as const, clip: clip(Number(mediaId.slice(4))), form, draft: null, playback: mediaId === 'MED-2' ? plays : hevc, src: mediaId === 'MED-2' ? 'gate1-clip://clip/MED-2' : '' })),
        draft: vi.fn(async () => ({ ok: true as const })), dropDraft: vi.fn(async () => ({ ok: true as const })),
        save: vi.fn(async () => ({ ok: true as const, clip: clip(1, { status: 'tagged', revision: 2 }), renamed: 'yes' as const })),
        discard: vi.fn(async () => ({ ok: true as const, clip: clip(1) })), undiscard: vi.fn(async () => ({ ok: true as const, clip: clip(1) })),
        openExternal: vi.fn(async () => ({ ok: true as const })),
      },
      floating: { open: vi.fn(async () => ({ ok: true as const })), done: vi.fn(async () => ({ ok: true as const })), onShow: vi.fn((_handler: unknown) => () => undefined) },
    };

    window.gate1 = api as any;

    return api;
  }

  it('opens on the clip it was asked for, in the player, with this computer’s key on the shortcuts', async () => {
    const api = bridge();

    render(<FloatingTagWindow clipId="MED-3" />);
    expect(await screen.findByText('SD-014 · Clip 3 of 3')).toBeInTheDocument();
    expect(api.tagging.openExternal).toHaveBeenCalledWith({ mediaId: 'MED-3' });
    expect(screen.getByText('Enter saves · Shift + ← → other clips · Ctrl + D sets aside')).toBeInTheDocument();
  });

  it('closed by the person: what was typed is written as the draft first, then the main process is told the clip it was on', async () => {
    const api = bridge();

    render(<FloatingTagWindow clipId="MED-1" />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Full name' }), { target: { value: 'Amina' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(api.floating.done).toHaveBeenCalledWith({ mediaId: 'MED-1' }));
    expect(api.tagging.draft).toHaveBeenCalledWith({ mediaId: 'MED-1', values: { full_name: 'Amina' } });
    expect(api.tagging.draft.mock.invocationCallOrder[0]).toBeLessThan(api.floating.done.mock.invocationCallOrder[0]);
  });

  it('a save whose next clip the window can play hands the clip back; the last clip saved is the end of the form', async () => {
    const api = bridge();

    render(<FloatingTagWindow clipId="MED-1" />);
    await screen.findByText('SD-014 · Clip 1 of 3');
    fireEvent.click(screen.getByRole('button', { name: /Save and next/ }));
    await waitFor(() => expect(api.floating.done).toHaveBeenCalledWith({ mediaId: 'MED-2' }));
    expect(screen.queryByText('SD-014 · Clip 2 of 3')).not.toBeInTheDocument();

    cleanup();
    api.tagging.list = vi.fn(async () => ({ ok: true as const, clips: [clip(3)], from: 'server' as const, atIso: '' }));
    render(<FloatingTagWindow clipId="MED-3" />);
    await screen.findByText('SD-014 · Clip 1 of 1');
    fireEvent.click(screen.getByRole('button', { name: /Save and next/ }));
    await waitFor(() => expect(api.floating.done).toHaveBeenCalledWith({ mediaId: null }));
  });

  it('asked for again by the window while open: the form goes to that clip', async () => {
    const api = bridge();
    let shown: ((payload: { mediaId: string }) => void) | null = null;

    api.floating.onShow = vi.fn((handler: (payload: { mediaId: string }) => void) => { shown = handler; return () => undefined; });
    render(<FloatingTagWindow clipId="MED-1" />);
    await screen.findByText('SD-014 · Clip 1 of 3');

    await act(async () => { shown!({ mediaId: 'MED-3' }); });
    expect(await screen.findByText('SD-014 · Clip 3 of 3')).toBeInTheDocument();
  });

});
