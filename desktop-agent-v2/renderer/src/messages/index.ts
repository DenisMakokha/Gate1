import en from './en';

type Tree = string | Tree[] | { [name: string]: Tree };

function at(path: string): Tree | undefined {
  return path.split('.').reduce<Tree | undefined>((node, part) => {
    if (node === undefined || typeof node === 'string' || Array.isArray(node)) return undefined;
    return node[part];
  }, en);
}

/** A message by its path, with {names} replaced: t('onboarding.folder.problems.no-room', { free: 18, gb: 100 }) */
export function t(path: string, params: Record<string, string | number> = {}): string {
  const text = at(path);

  if (typeof text !== 'string') return path;

  return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/** Every message under a path, in the order written: for a list of steps or of lines. */
export function list<T extends string | Record<string, string>>(path: string): T[] {
  const found = at(path);

  return Array.isArray(found) ? (found as T[]) : [];
}
