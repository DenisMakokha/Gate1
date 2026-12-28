import { api } from './api';

// The Broadcast library (docs/upgrade/03-api.md, section 7): named clips on the server, as the
// meeting's people agreed to. The server decides what may be seen; the page only asks and shows.

export const broadcastService = {
  search: (params) => api.get('/broadcast/search', { params }),
  flagged: (eventId) => api.get('/broadcast/flagged', { params: eventId != null ? { event_id: eventId } : {} }),
  flag: (mediaId) => api.post(`/clips/${encodeURIComponent(mediaId)}/flag`),
  unflag: (mediaId) => api.delete(`/clips/${encodeURIComponent(mediaId)}/flag`),
  downloads: (mediaIds) => api.post('/broadcast/downloads', { media_ids: mediaIds }),
};

/** The form of what is asked, without what was left empty; `flagged` stays when it is false. */
export function queryOf(form) {
  const out = {};

  for (const [key, value] of Object.entries(form || {})) {
    if (value === '' || value == null) continue;
    out[key] = value;
  }

  return out;
}

/** The manifest as a file for the desk: what was taken, with what to check it against. */
export function manifestText(answer) {
  const lines = (answer?.manifest || []).map((one) => [one.media_id, one.sha256, one.size_bytes, one.filename].join('  '));

  return ['# media_id  sha256  size_bytes  filename', ...lines].join('\n') + '\n';
}

/** What a clip shows for a field, in words: the meeting by its name, the age in years, nothing as a dash. */
export function fieldText(field, clip, words = {}) {
  const value = clip?.[field];

  if (value == null || value === '') return '—';
  if (field === 'event') return value.name ?? value.code ?? '—';
  if (field === 'age') return `${value} ${words.years ?? ''}`.trim();

  return String(value);
}

/** The fields in the order the server says, the code first and the date last, as a card reads well. */
export function cardOrder(fields) {
  const rest = (fields || []).filter((field) => field !== 'clip_tag' && field !== 'date');

  return ['clip_tag', ...rest, 'date'].filter((field) => (fields || []).includes(field));
}

/**
 * How a card reads in three lines, over the visible fields only: who (the name, or the code when
 * the name is not theirs to see), the code with what else may be known of the person, and when.
 * Each line keeps the server's order, as the preview does. `textOf` says a field as the page shows it.
 */
export function cardParts(fields, clip, textOf, sizeText) {
  const shown = fields || [];
  const has = (field) => shown.includes(field) && clip?.[field] != null && clip[field] !== '';
  const of = (list) => list.filter(has).map(textOf);
  const title = has('full_name') ? textOf('full_name') : has('clip_tag') ? textOf('clip_tag') : clip?.media_id ?? '—';
  const person = ['age', 'condition', 'region'];
  const who = of(['clip_tag', ...shown.filter((field) => person.includes(field))]).filter((one) => one !== title);
  const when = [...of(shown.filter((field) => field === 'event' || field === 'date')), sizeText].filter(Boolean);

  return { title, who: who.join(' · '), when: when.join(' · ') };
}

/** "1:35" from seconds */
export function duration(seconds) {
  if (seconds == null) return null;
  const total = Math.round(Number(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;

  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
