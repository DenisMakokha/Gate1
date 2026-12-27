import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import tailwindColors from 'tailwindcss/colors.js';
import { cssVariables, current, targets, tokens } from '../../../../design/build.mjs';
import theme from '../../../tailwind.config.js';

const dashboard = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** WCAG 2.1 relative luminance and contrast ratio */
function luminance(hex) {
  const [r, g, b] = hex.replace('#', '').match(/.{2}/g).map((part) => parseInt(part, 16) / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);

  return (high + 0.05) / (low + 0.05);
}

const color = tokens.color;

describe('the tokens', () => {
  it('are one source: the CSS variables of both surfaces are what they say', () => {
    for (const target of targets) {
      expect({ file: target.file, current: current(target.file, target.surface) })
        .toEqual({ file: target.file, current: true });
    }
  });

  it('give the dashboard and the agent the same colours and different measures', () => {
    const dashboard = cssVariables(tokens, 'dashboard');
    const agent = cssVariables(tokens, 'agent');

    expect(dashboard).toContain(`--color-primary: ${color.primary};`);
    expect(dashboard).toContain('--control-height: 36px;');
    expect(agent).toContain('--control-height: 40px;');
    expect(agent).toContain('--page-margin: 16px;');
  });

  it('reach the controls: a button or field of the kit is as tall as its surface says', () => {
    for (const file of ['Button.jsx', 'Field.jsx', 'Skeleton.jsx']) {
      const source = readFileSync(join(dashboard, 'src', 'ui', file), 'utf8');

      expect(source, file).toContain('h-[var(--control-height)]');
      expect(source, file).not.toMatch(/[' ]h-9[ ']/);
    }
  });

  it('are stepped on by the kit: nothing in it names a step of the scale that is not there', () => {
    // A step that does not exist makes no rule at all, and nothing says so: -ml-6.5 once put a
    // checkbox's tick beside its box instead of in it
    const measures = '-?(?:-?[mp][xytblr]?|gap(?:-[xy])?|space-[xy]|w|h|basis|indent|top|left|right|bottom|inset(?:-[a-z]+)?|leading|tracking|duration|delay|rounded(?:-[a-z]+)?|border-[trblxy]|scroll-[mpt][xy]?)';
    const measure = new RegExp(`(?<![\\w-])(?:${measures}-)(-?[0-9]+(?:\\.[0-9]+)?|px)(?![\\w-])`, 'g');
    // Tailwind's own spacing steps (the defaults the theme extends), in their bare form
    const bare = (step) => step.replace(/^-/, '');
    const tailwindSteps = new Set(['0', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '5', '6', '7', '8', '9', '10', '11', '12', '14', '16', '20', '24', '28', '32', '36', '40', '44', '48', '52', '56', '60', '64', '72', '80', '96']);
    const here = join(dashboard, 'src', 'ui');
    const off = [];

    for (const file of readdirSync(here).filter((name) => name.endsWith('.jsx'))) {
      for (const [used, step] of readFileSync(join(here, file), 'utf8').matchAll(measure)) {
        if (step !== 'px' && !tailwindSteps.has(bare(step))) off.push(`${file}: ${used}`);
      }
    }

    expect(off).toEqual([]);
  });

  it('reach the agent\'s window as well: both surfaces import the utilities the kit uses', () => {
    const utilities = join(dashboard, 'src', 'ui', 'utilities.css');

    expect(readFileSync(utilities, 'utf8')).toContain('.visually-hidden');
    expect(readFileSync(join(dashboard, 'src', 'index.css'), 'utf8')).toContain("@import './ui/utilities.css';");

    const agentKit = readFileSync(join(dashboard, '..', 'desktop-agent-v2', 'renderer', 'src', 'kit.css'), 'utf8');

    expect(agentKit).toContain("utilities.css");
  });

  it('are what the dashboard\'s Tailwind theme is made of', () => {
    expect(theme.theme.extend.colors.primary.DEFAULT).toBe(color.primary);
    expect(theme.theme.extend.colors.ink.secondary).toBe(color.inkSecondary);
    expect(theme.theme.extend.colors.line.strong).toBe(color.borderStrong);
    expect(theme.theme.extend.fontSize.display[0]).toBe(`${tokens.font.styles.display.size}px`);
    expect(theme.theme.extend.boxShadow.dialog).toBe(tokens.shadow);
  });

  it('are found where the server\'s image keeps them, with nothing one level above the dashboard', () => {
    // What backend/Dockerfile gives the build: the dashboard on its own, with the design folder inside it
    const stage = mkdtempSync(join(tmpdir(), 'gate1-dashboard-'));

    try {
      for (const file of ['tailwind.config.js', 'package.json']) {
        copyFileSync(join(dashboard, file), join(stage, file));
      }
      mkdirSync(join(stage, 'design'));
      copyFileSync(join(dashboard, '..', 'design', 'tokens.json'), join(stage, 'design', 'tokens.json'));

      const out = execFileSync(process.execPath, [
        '--input-type=module',
        '-e',
        "const { default: config } = await import('./tailwind.config.js'); process.stdout.write(JSON.stringify(config.theme.extend.colors.ink))",
      ], { cwd: stage, encoding: 'utf8' });

      expect(JSON.parse(out)).toEqual({ DEFAULT: color.ink, secondary: color.inkSecondary, muted: color.inkMuted });
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  });
});

describe('contrast (WCAG 2.1 AA, as 08 section 4.1 promises)', () => {
  const text = [
    ['ink', 'canvas'], ['ink', 'surface'], ['ink', 'primarySoft'],
    ['inkSecondary', 'canvas'], ['inkSecondary', 'surface'], ['inkSecondary', 'primarySoft'],
    ['inkSecondary', 'successSoft'], ['inkSecondary', 'warningSoft'], ['inkSecondary', 'dangerSoft'],
    ['success', 'successSoft'], ['warning', 'warningSoft'], ['danger', 'dangerSoft'],
    ['primary', 'surface'], ['primary', 'primarySoft'],
    // words on a filled button
    ['surface', 'primary'], ['surface', 'primaryHover'], ['surface', 'success'], ['surface', 'danger'],
    // a milestone line
    ['ink', 'highlight'],
  ];

  it.each(text)('%s on %s reaches 4.5 : 1', (foreground, background) => {
    expect(contrast(color[foreground], color[background])).toBeGreaterThanOrEqual(4.5);
  });

  it('lets ink.muted reach 3 : 1 only: it is for text nobody needs in order to act', () => {
    for (const background of ['canvas', 'surface']) {
      expect(contrast(color.inkMuted, color[background])).toBeGreaterThanOrEqual(3);
      expect(contrast(color.inkMuted, color[background])).toBeLessThan(4.5);
    }
  });

  it.each(['canvas', 'surface'])('gives a field an outline that meets 3 : 1 on %s (WCAG 1.4.11)', (background) => {
    expect(contrast(color.borderStrong, color[background])).toBeGreaterThanOrEqual(3);
  });
});

describe('the colour names the pages built before the kit still use', () => {
  const steps = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900'];
  const chromatic = ['blue', 'indigo', 'green', 'emerald', 'red', 'rose', 'amber', 'orange', 'yellow'];
  const ours = theme.theme.extend.colors;

  it.each([...chromatic, 'gray', 'slate'])('%s is ten steps made from the tokens, none missing', (hue) => {
    expect(Object.keys(ours[hue])).toEqual(steps);

    for (const step of steps) expect(ours[hue][step], `${hue}-${step}`).toMatch(/^#[0-9A-F]{6}$/);
  });

  // The steps that are a token (the 600 of a colour, the neutrals from 600 up) are held to the
  // design's own floor in the next test; every other step must be at least as readable as Tailwind's.
  it.each(chromatic)('%s gives every mixed step at least the contrast Tailwind had', (hue) => {
    for (const step of ['400', '500', '700', '800', '900']) {
      expect(contrast(ours[hue][step], '#FFFFFF'), `${hue}-${step}`).toBeGreaterThanOrEqual(contrast(tailwindColors[hue][step], '#FFFFFF'));
    }
  });

  it.each(['gray', 'slate'])('%s gives its mixed steps at least the contrast Tailwind had', (hue) => {
    for (const step of ['400', '500']) {
      expect(contrast(ours[hue][step], '#FFFFFF'), `${hue}-${step}`).toBeGreaterThanOrEqual(contrast(tailwindColors[hue][step], '#FFFFFF'));
    }
  });

  it('gives every step from 600 up 4.5 : 1 on white, and the neutrals 7 : 1', () => {
    for (const hue of [...chromatic, 'gray', 'slate']) {
      for (const step of ['600', '700', '800', '900']) {
        expect(contrast(ours[hue][step], '#FFFFFF'), `${hue}-${step}`).toBeGreaterThanOrEqual(hue === 'gray' || hue === 'slate' ? 7 : 4.5);
      }
    }
  });

  it('keeps the light steps light enough to read the usual pairing on: 600 and 700 on 100 reach 4.5 : 1', () => {
    for (const hue of chromatic) {
      expect(contrast(ours[hue]['600'], ours[hue]['100']), `${hue}-600 on ${hue}-100`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ours[hue]['700'], ours[hue]['100']), `${hue}-700 on ${hue}-100`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('means by them what the design means: blue is primary, green success, red danger, amber warning, gray the ink', () => {
    expect(ours.blue['600']).toBe(color.primary);
    expect(ours.blue['50']).toBe(color.primarySoft);
    expect(ours.green['600']).toBe(color.success);
    expect(ours.red['600']).toBe(color.danger);
    expect(ours.amber['600']).toBe(color.warning);
    expect(ours.gray['900']).toBe(color.ink);
    expect(ours.gray['50']).toBe(color.canvas);
    expect(ours.slate['900']).toBe(color.ink);
  });

  it('are not used by the kit itself: a component names the token, never the old name', () => {
    const old = /\b(?:[a-z-]+:)*(?:bg|text|border|ring|from|to|via|divide|placeholder)-(?:gray|slate|zinc|neutral|stone|blue|indigo|purple|violet|green|emerald|teal|red|rose|orange|amber|yellow|lime|cyan|sky|pink|fuchsia)-\d{2,3}\b/;
    const here = join(dashboard, 'src', 'ui');
    const files = readdirSync(here).filter((file) => file.endsWith('.jsx'));

    expect(files.length).toBeGreaterThan(10);

    for (const file of files) {
      expect(old.test(readFileSync(join(here, file), 'utf8')), file).toBe(false);
    }
  });
});
