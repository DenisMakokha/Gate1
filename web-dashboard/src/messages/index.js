import en from './en';

/** A message by its path, with {names} replaced: t('kit.page', { page: 2, pages: 5 }) */
export function t(path, params = {}) {
  const text = path.split('.').reduce((node, part) => (node == null ? node : node[part]), en);

  if (typeof text !== 'string') return path;

  return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}
