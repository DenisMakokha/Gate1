import approvals from '../../messages/approvals';
import { words } from '../../messages';
import { fieldError, refusalOf, statusOf } from '../refusal';
export { refusalOf, fieldError };

const say = words(approvals);

/** What a page catches is the server's answer itself, its status riding along out of sight */

/** Why a decision was refused, in words: the person is gone from the list (404), or the server's own sentence (a leader's reach) */
export const decisionRefusal = (error, fallback) => (statusOf(error) === 404 ? say('gone') : refusalOf(error, fallback));

/** The name a group goes by in a list: its code and name, and its meeting when it is not the one in progress */
export const groupName = (group, activeEventId) => `${group.group_code ? `${group.group_code} · ` : ''}${group.name}${group.event_id != null && String(group.event_id) !== String(activeEventId) && group.event?.name ? ` · ${group.event.name}` : ''}`;

export { say };
