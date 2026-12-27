import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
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
