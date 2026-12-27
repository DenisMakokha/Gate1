// The small form beside the system's player (04, section 7.3): always on top, at the right edge of
// the screen the window is on, so that it sits beside the player without covering the clip.
import type { Rect } from './window';

export const FLOATING_FORM = { width: 420, height: 680, minWidth: 360, minHeight: 480 };

/** The form's distance from the edge of the screen */
const GAP = 16;

/**
 * The small form's place: against the right edge of the working area, centred top to bottom, and
 * never larger than the screen or running off it.
 */
export function floatingBounds(workArea: Rect): Rect {
  const width = Math.min(FLOATING_FORM.width, workArea.width);
  const height = Math.min(FLOATING_FORM.height, workArea.height);
  const x = workArea.x + Math.max(0, workArea.width - width - GAP);
  const y = workArea.y + Math.max(0, Math.min(Math.round((workArea.height - height) / 2), workArea.height - height));

  return { x, y, width, height };
}
