import en from './en';

type Tree = string | Tree[] | { [name: string]: Tree };

function at(path: string): Tree | undefined {
  return path.split('.').reduce<Tree | undefined>((node, part) => {
    if (node === undefined || typeof node === 'string' || Array.isArray(node)) return undefined;
    return node[part];
  }, en);
}

/** The index of the brace that closes the one at `open` */
function closing(text: string, open: number): number {
  let depth = 0;

  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && (depth -= 1) === 0) return i;
  }

  return -1;
}

/** `one {…} other {…}`, and `=0 {…}` for one number said its own way: the forms of an English plural, by name */
function forms(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  const pattern = /\s*(\w+|=\d+)\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const open = match.index + match[0].length - 1;
    const close = closing(text, open);

    if (close < 0) break;
    found[match[1]] = text.slice(open + 1, close);
    pattern.lastIndex = close + 1;
  }

  return found;
}

/** A message with its names filled in; `{name, plural, one {…} other {…}}` chooses by the number (English has two forms) */
function fill(text: string, params: Record<string, string | number>): string {
  let out = '';
  let from = 0;

  for (let open = text.indexOf('{', from); open >= 0; open = text.indexOf('{', from)) {
    const close = closing(text, open);

    if (close < 0) break;

    out += text.slice(from, open);
    const inner = text.slice(open + 1, close);
    const pluralAt = inner.indexOf(', plural,');

    if (pluralAt > 0) {
      const name = inner.slice(0, pluralAt).trim();
      const number = Number(params[name]);
      const found = forms(inner.slice(pluralAt + 9));
      // A number with its own words (`=0 {none}`) comes first, then the one English has for one
      const chosen = found[`=${number}`] ?? (number === 1 ? found.one : found.other) ?? '';

      out += fill(chosen.replace(/#/g, String(params[name] ?? '#')), params);
    } else {
      const name = inner.trim();

      out += name in params ? String(params[name]) : text.slice(open, close + 1);
    }

    from = close + 1;
  }

  return out + text.slice(from);
}

/** A message by its path, with {names} replaced: t('onboarding.folder.problems.no-room', { free: 18, gb: 100 }) */
export function t(path: string, params: Record<string, string | number> = {}): string {
  const text = at(path);

  if (typeof text !== 'string') return path;

  return fill(text, params);
}

/** Every message under a path, in the order written: for a list of steps or of lines. */
export function list<T extends string | Record<string, string>>(path: string): T[] {
  const found = at(path);

  return Array.isArray(found) ? (found as T[]) : [];
}
