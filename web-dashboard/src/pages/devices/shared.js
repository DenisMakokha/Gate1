import devices from '../../messages/devices';
import { words } from '../../messages';
import { absoluteTime } from '../../ui';
import { fieldError, refusalOf, statusOf } from '../refusal';
export { refusalOf, fieldError, statusOf };

const say = words(devices);

/** The setting that decides whether a computer waits when it asks to join (03, section 2) */
export const AUTO_APPROVE = 'devices.auto_approve';

/**
 * The switch as the server keeps it, read as the server reads it: "1", "true", "on" and "yes" are on
 * and anything else off (FILTER_VALIDATE_BOOLEAN); the installer writes "true" and a save writes "1"
 * or "0". A row that is not there is on, its default in the code (DeviceService).
 */
export function autoApproveFrom(rows) {
  const row = (Array.isArray(rows) ? rows : []).find((one) => one?.key === AUTO_APPROVE);

  return row == null || /^(1|true|on|yes)$/i.test(String(row.value));
}

/** A computer's standing, in the page's words: Waiting, Let in or Withdrawn */
export const standingOf = (device) => say(`standing.${device.enrollment_state}`);

/** The system a computer said of itself: "Windows 11 Pro 23H2"; empty when it said nothing */
export const systemOf = (device) => [device.os, device.os_version].filter(Boolean).join(' ');

/** The moment that brought a computer to its standing, and the words for it; null when the server has none */
export function momentOf(device) {
  if (device.enrollment_state === 'revoked') return device.revoked_at ? say('withdrawn', { when: absoluteTime(device.revoked_at) }) : null;
  if (device.enrollment_state === 'approved') return device.approved_at ? say('letIn', { when: absoluteTime(device.approved_at) }) : null;

  return device.enrolled_at ? say('asked', { when: absoluteTime(device.enrolled_at) }) : null;
}

/** Why a decision was refused, in words: the computer is gone from the list (404), or the server's own sentence */
export const decisionRefusal = (error, fallback) => (statusOf(error) === 404 ? say('gone') : refusalOf(error, fallback));

export { say };
