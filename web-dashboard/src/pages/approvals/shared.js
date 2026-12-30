import approvals from '../../messages/approvals';
import { words } from '../../messages';

const say = words(approvals);

/** What a page catches is the server's answer itself, its status riding along out of sight */
const statusOf = (error) => error?.status;
export const refusalOf = (error, fallback) => (statusOf(error) != null ? error.message || error.error || fallback : fallback);
export const fieldError = (error, field) => (statusOf(error) === 422 ? error.errors?.[field]?.[0] ?? null : null);

/** Why a decision was refused, in words: the person is gone from the list (404), or the server's own sentence (a leader's reach) */
export const decisionRefusal = (error, fallback) => (statusOf(error) === 404 ? say('gone') : refusalOf(error, fallback));

/** The name a group goes by in a list: its code and name, and its meeting when it is not the one in progress */
export const groupName = (group, activeEventId) => `${group.group_code ? `${group.group_code} · ` : ''}${group.name}${group.event_id != null && String(group.event_id) !== String(activeEventId) && group.event?.name ? ` · ${group.event.name}` : ''}`;

export { say };
