import en from './en';

/** A message by its path, with {names} replaced: t('kit.page', { page: 2, pages: 5 }) */
export function t(path, params = {}) {
  const text = path.split('.').reduce((node, part) => (node == null ? node : node[part]), en);

  if (typeof text !== 'string') return path;

  return text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/** "group leaders and team leads": the roles named in words, as a sentence lists them */
export function rolesInWords(roleNames) {
  const words = roleNames.map((role) => t(`rolesPlural.${role}`)).filter((word) => !word.includes('.'));

  if (words.length <= 1) return words[0] || '';

  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The roles a person has, as they would say them: "Team lead · QA lead" */
export function rolesNamed(roleNames) {
  return roleNames.map((role) => t(`role.${role}`)).filter((word) => !word.includes('.')).join(' · ');
}
