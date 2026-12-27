#!/usr/bin/env node
// Writes the CSS variables of both surfaces from design/tokens.json.
//
//   node design/build.mjs            writes the files
//   node design/build.mjs --check    fails when a file is not what the tokens say
//
// The dashboard's Tailwind theme reads the tokens as well (web-dashboard/tailwind.config.js).
// web-dashboard/src/ui/__tests__/tokens.test.js keeps all of this true.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

export const tokens = JSON.parse(readFileSync(join(here, 'tokens.json'), 'utf8'));

const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The variables of one surface ("dashboard" or "agent") as CSS text. */
export function cssVariables(source, surface) {
  const lines = [];

  for (const [name, value] of Object.entries(source.color)) {
    lines.push(`  --color-${kebab(name)}: ${value};`);
  }

  lines.push(`  --font-family: ${source.font.family.map((name) => (name.includes(' ') ? `"${name}"` : name)).join(', ')};`);
  for (const [name, style] of Object.entries(source.font.styles)) {
    lines.push(`  --text-${name}-size: ${style.size}px;`, `  --text-${name}-line: ${style.line}px;`, `  --text-${name}-weight: ${style.weight};`);
  }

  source.space.forEach((px, index) => lines.push(`  --space-${index + 1}: ${px}px;`));

  lines.push(`  --page-margin: ${source.pageMargin[surface]}px;`, `  --control-height: ${source.controlHeight[surface]}px;`);
  for (const [name, px] of Object.entries(source.radius)) {
    lines.push(`  --radius-${name}: ${px}px;`);
  }

  lines.push(
    `  --border-width: ${source.borderWidth}px;`,
    `  --shadow-dialog: ${source.shadow};`,
    `  --duration-press: ${source.motion.press};`,
    `  --duration-panel: ${source.motion.panel};`,
    `  --icon-in-text: ${source.icon.inText}px;`,
    `  --icon-in-navigation: ${source.icon.inNavigation}px;`,
  );

  return `/* Written by design/build.mjs from design/tokens.json. Do not edit: change the tokens. */\n:root {\n${lines.join('\n')}\n}\n`;
}

/** Where the variables of each surface live, from the repository root. */
export const targets = [
  { file: 'web-dashboard/src/ui/tokens.css', surface: 'dashboard' },
  { file: 'desktop-agent-v2/renderer/src/ui/tokens.css', surface: 'agent' },
];

export function current(file, surface) {
  return existsSync(join(root, file)) && readFileSync(join(root, file), 'utf8') === cssVariables(tokens, surface);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const stale = targets.filter((target) => !current(target.file, target.surface));

  if (check) {
    if (stale.length > 0) {
      console.error(`Not what the tokens say (run: node design/build.mjs): ${stale.map((target) => target.file).join(', ')}`);
      process.exit(1);
    }
    console.log('The CSS variables of both surfaces are what the tokens say.');
  } else {
    for (const target of stale) {
      const path = join(root, target.file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, cssVariables(tokens, target.surface));
      console.log(`Wrote ${relative(process.cwd(), path)}`);
    }
    if (stale.length === 0) console.log('Nothing to do: both files are what the tokens say.');
  }
}
