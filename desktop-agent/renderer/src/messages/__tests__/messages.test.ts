import { describe, expect, it } from 'vitest';
import en from '../en';
import { list, t } from '../index';
import { FOLDER_PROBLEMS, FOLDER_WARNINGS, SERVER_PROBLEMS } from '../../onboarding/types';

const all = (node: unknown, at = ''): string[] => (typeof node === 'string' ? [at] : Object.entries(node as Record<string, unknown>).flatMap(([name, value]) => all(value, at ? `${at}.${name}` : name)));

describe('the agent\'s words', () => {
  it('are found by their path, with names filled in', () => {
    expect(t('onboarding.stepOf', { n: 2, total: 5 })).toBe('Step 2 of 5');
    expect(t('onboarding.folder.problems.no-room', { free: 18, gb: 100 })).toBe('Only 18 GB free. Choose a disk with at least 100 GB free.');
    expect(t('brand.name')).toBe('Gate 1');
  });

  it('leave a name as it was written rather than saying "undefined", and give back the path of words that are not there', () => {
    expect(t('onboarding.stepOf', { n: 2 })).toBe('Step 2 of {total}');
    expect(t('onboarding.no.such.words')).toBe('onboarding.no.such.words');
    expect(list('onboarding.no.such.words')).toEqual([]);
  });

  it('count in English: one clip, two clips, with the number in place of #', () => {
    expect(t('today.card.plan', { clips: 1, size: '4.0 GB' })).toBe('1 clip · 4.0 GB');
    expect(t('today.card.plan', { clips: 12, size: '58.3 GB' })).toBe('12 clips · 58.3 GB');
    expect(t('today.card.doneSomeText', { failed: 1 })).toBe('1 clip was not copied. Look at Issues, and do not clear the card.');
    expect(t('today.card.doneSomeText', { failed: 3 })).toBe('3 clips were not copied. Look at Issues, and do not clear the card.');
    // A number nothing was given for is the plural, and a name inside the chosen form is filled
    expect(t('today.card.clearedText', { n: 0 })).toBe('0 clips cleared from the card. It can go back to the camera.');
    expect(t('today.card.cleared', { label: 'SD-014' })).toBe('You can now take SD-014 out.');
    // A number can have words of its own
    expect(t('tagging.left', { n: 0 })).toBe('none left');
    expect(t('tagging.left', { n: 1 })).toBe('1 left');
    expect(t('tagging.left', { n: 8 })).toBe('8 left');
  });

  it('list what was written as a list, in that order', () => {
    expect(list('onboarding.steps')).toEqual(['Welcome', 'Server', 'Sign in', 'Folder', 'This computer']);
    expect(list<{ title: string }>('onboarding.welcome.lines').map((line) => line.title)).toEqual(['Cards in.', 'Cards back.', 'Clips named.']);
  });

  it('are had for every reason the main process can answer with', () => {
    const said = all(en);

    for (const problem of SERVER_PROBLEMS) expect(said).toContain(`onboarding.server.errors.${problem}`);
    for (const problem of FOLDER_PROBLEMS) expect(said).toContain(`onboarding.folder.problems.${problem}`);
    for (const warning of FOLDER_WARNINGS) expect(said).toContain(`onboarding.folder.warnings.${warning}`);
    // A waiting account is told in the server's own words; signIn.server is said if it said nothing
    for (const reason of ['credentials', 'unreachable', 'identity', 'server']) expect(said).toContain(`onboarding.signIn.${reason}`);
    for (const reason of ['not-signed-in', 'unreachable', 'identity', 'server']) expect(said).toContain(`onboarding.computer.refused.${reason}`);
    for (const state of ['revoked', 'owned-by-another']) expect(said).toContain(`onboarding.computer.${state}`);
    // What the tagging screen is answered with (core/tagging)
    for (const reason of ['not-copied', 'not-yours', 'unreachable', 'unknown']) expect(said).toContain(`tagging.refused.${reason}`);
    for (const reason of ['video', 'audio', 'container', 'unreadable']) expect(said).toContain(`tagging.player.why.${reason}`);
  });

  it('are tidy: no stray space at either end, none doubled, and an apostrophe inside a word is the typographic one', () => {
    for (const path of all(en)) {
      expect(t(path), path).toBe(t(path).trim());
      expect(t(path), path).not.toMatch(/  /);
      expect(t(path), path).not.toMatch(/\w'\w/);
    }
  });
});
