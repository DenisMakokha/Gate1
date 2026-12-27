// The window's two sizes (04, section 10; 08, section 8.2). Today and the rest fit a small window
// that sits beside the work; tagging needs room for a player and a form, so the window grows for
// it and takes its small size back afterwards. Whatever the person made it, it is brought inside
// the screen's working area.

export type Workspace = 'today' | 'tagging';

export type Rect = { x: number; y: number; width: number; height: number };

export const WORKSPACES: Record<Workspace, { width: number; height: number; minWidth: number; minHeight: number; resizable: boolean }> = {
  today: { width: 460, height: 680, minWidth: 460, minHeight: 680, resizable: false },
  tagging: { width: 980, height: 660, minWidth: 800, minHeight: 560, resizable: true },
};

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/**
 * The window's place for a workspace: the size that workspace is made for (never larger than the
 * screen), kept where the window was, and brought inside the working area where that would run
 * off it.
 */
export function workspaceBounds(workspace: Workspace, current: Rect, workArea: Rect): Rect {
  const size = WORKSPACES[workspace];
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);

  return {
    x: clamp(current.x, workArea.x, workArea.x + workArea.width - width),
    y: clamp(current.y, workArea.y, workArea.y + workArea.height - height),
    width,
    height,
  };
}
