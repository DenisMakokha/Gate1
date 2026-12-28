import { api } from './api';

// Watching a clip (docs/upgrade/03-api.md, section 7). The server says where a clip may be watched
// from, whether it may at all, and why not when it may not; a player only asks, and plays what it is given.

/** What a state of a clip means to the person waiting, in a sentence under the server's own words. */
const NOTES = {
  offline: 'It has not reached the server yet; it is still on the editor’s computer.',
  failed: 'The footage itself is safe on the server. Tell an administrator.',
  preparing: 'Come back in a few minutes.',
};

/**
 * What the server said about a clip, as one shape: `{ available, type, label, url, note }`.
 * `type` is `server_proxy` when it may be watched, else the server's reason (`offline`, `failed`,
 * `preparing`) as it named it.
 */
export function sourceOf(answer) {
  const source = answer?.source;

  if (source?.available && source.url) {
    return { available: true, type: 'server_proxy', label: source.label, url: source.url, note: null };
  }

  const type = source?.type ?? 'offline';

  return { available: false, type, label: source?.label ?? 'This clip cannot be watched.', url: null, note: NOTES[type] ?? null };
}

/** The server refused to say (the person may not watch this clip, or the clip is not known): its own sentence is shown. */
export function sourceRefused(refusal) {
  return { available: false, type: 'refused', label: refusal?.message || 'You cannot watch this clip.', url: null, note: null };
}

export const playbackService = {
  /** Asks the server about a clip; never refuses, since every answer has words to show. */
  source: (mediaId) => api.get(`/media/${encodeURIComponent(mediaId)}/playback-source`).then(sourceOf, sourceRefused),
};
