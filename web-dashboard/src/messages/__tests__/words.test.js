import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every word a page asks its dictionary for is a word. A page's `say(path)` hands back the path
 * itself when the dictionary has no string there, and a path made of one word reads as an odd
 * word rather than as a mistake: on 30 December 2026 the Cameras page said "remove" on a button
 * because `remove` named a group of words, and nothing saw it but a picture.
 */

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../..');
// The dictionaries beside this test's folder
const dictionaries = import.meta.glob('../*.js', { eager: true });
const dictionaryNamed = (name) => dictionaries[`../${name}.js`]?.default ?? null;

const filesUnder = (folder) => {
  const found = [];

  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (['__tests__', 'messages', 'test', 'node_modules'].includes(entry.name)) continue;

    if (entry.isDirectory()) found.push(...filesUnder(join(folder, entry.name)));
    else if (/\.(jsx|js)$/.test(entry.name)) found.push(join(folder, entry.name));
  }

  return found;
};

/**
 * The arguments of the call that starts at `from`, in two forms: `words`, with what stands inside
 * the {…} of a template blanked (a comparison or a choice made there is not a word asked for), and
 * `shape`, with every string and template blanked, which leaves the brackets and commas that
 * separate the arguments.
 */
const argumentsOf = (source, from) => {
  let depth = 1;
  let quote = null;
  // What is being read, outermost first: the text of a template, the {…} inside one, a brace
  const stack = [];
  let words = '';
  let shape = '';
  // A character of a string or of a template's text: kept in the words unless it stands inside a {…}; never part of the shape
  const read = (c) => {
    words += stack.includes('expr') ? ' ' : c;
    shape += ' ';
  };
  const mark = (c) => {
    words += stack.includes('expr') ? ' ' : c;
    shape += stack.includes('expr') ? ' ' : c;
  };

  for (let i = from + 4; i < source.length && depth > 0; i += 1) {
    const c = source[i];

    if (quote) {
      read(c);

      if (c === '\\') read(source[++i]);
      else if (c === quote) quote = null;

      continue;
    }

    // The text of a template: no quotes in it, only its end and its {…}
    if (stack.at(-1) === 'template') {
      read(c);

      if (c === '\\') read(source[++i]);
      else if (c === '`') stack.pop();
      else if (c === '$' && source[i + 1] === '{') {
        stack.push('expr');
        shape += '{';
        i += 1;
      }

      continue;
    }

    if (c === '\'' || c === '"') {
      quote = c;
      read(c);
    } else if (c === '`') {
      stack.push('template');
      read(c);
    } else if (c === '(') {
      depth += 1;
      mark('(');
    } else if (c === ')') {
      depth -= 1;

      if (depth > 0) mark(')');
    } else if (c === '{') {
      stack.push('brace');
      words += ' ';
      shape += '{';
    } else if (c === '}') {
      stack.pop();
      words += ' ';
      shape += '}';
    } else {
      mark(c);
    }
  }

  return { words, shape };
};

const foundAt = (dictionary, path) => path.split('.').reduce((node, part) => (node == null ? undefined : node[part]), dictionary);

/** The dictionary a file speaks: its own (`words(name)` of one it imports), else that of the shared file it takes `say` from */
const dictionaryOf = (source, file) => {
  for (const [, name, dictionary] of source.matchAll(/import (\w+) from '[./]*messages\/(\w+)'/g)) {
    if (source.includes(`words(${name})`)) return dictionaryNamed(dictionary);
  }

  for (const [, spec] of source.matchAll(/import \{[^}]*\bsay\b[^}]*\} from '([^']+)'/g)) {
    if (spec.startsWith('.')) return dictionaryOf(readFileSync(resolve(dirname(file), `${spec}.js`), 'utf8'), resolve(dirname(file), `${spec}.js`));
  }

  return null;
};

/**
 * What a file asks for: every word named outright as the path (the first argument: after `say(`,
 * a choice or a comma), and every group of words a template that begins with one names
 * (`standing.${one}` asks for the group `standing`). A template that begins with an expression
 * (`${field}.title`) names nothing a reading can know, and is not asked about.
 */
const wordsAsked = (source) => {
  const asked = [];

  for (const call of source.matchAll(/\bsay\(/g)) {
    const { words, shape } = argumentsOf(source, call.index);
    // The first comma outside every bracket ends the path; what follows is the names it is filled with
    let depthOf = 0;
    let comma = -1;

    for (let at = 0; at < shape.length && comma === -1; at += 1) {
      if ('([{'.includes(shape[at])) depthOf += 1;
      else if (')]}'.includes(shape[at])) depthOf -= 1;
      else if (shape[at] === ',' && depthOf === 0) comma = at;
    }

    const path = comma === -1 ? words : words.slice(0, comma);

    for (const found of path.matchAll(/'([^']+)'/g)) {
      const last = path.slice(0, found.index).trimEnd().slice(-1);

      if (last === '' || '(?:,'.includes(last)) asked.push({ word: found[1], whole: true });
    }

    for (const [, head] of words.matchAll(/`([^`$]*)\$\{/g)) {
      if (head.endsWith('.')) asked.push({ word: head.slice(0, -1), whole: false });
    }
  }

  return asked;
};

const files = filesUnder(src);

describe('the words of every page', () => {
  it('the files that speak were found', () => {
    expect(files.map((one) => relative(src, one))).toEqual(expect.arrayContaining(['pages/Cameras.jsx', 'pages/groups/shared.js', 'pages/Groups.jsx']));
  });

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const asked = wordsAsked(source);

    if (asked.length === 0) continue;

    it(`${relative(src, file)} asks for words its dictionary has`, () => {
      const dictionary = dictionaryOf(source, file);

      expect(dictionary, `${relative(src, file)} speaks no dictionary`).not.toBeNull();

      for (const { word, whole } of asked) {
        const found = foundAt(dictionary, word);

        if (whole) expect(found, `${relative(src, file)} says "${word}", which its dictionary does not keep as a word`).toBeTypeOf('string');
        else expect(found, `${relative(src, file)} says "${word}…", which its dictionary does not keep as a group of words`).toBeTypeOf('object');
      }
    });
  }
});
