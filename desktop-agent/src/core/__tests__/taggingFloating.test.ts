import { describe, expect, it } from 'vitest';
import { FLOATING_FORM, floatingBounds } from '../tagging/floating';

describe('the small form beside the system\'s player', () => {
  it('is a narrow window that stays above the player, and can be made no smaller than its form', () => {
    expect(FLOATING_FORM).toMatchObject({ width: 420, height: 680, minWidth: 360, minHeight: 480 });
  });

  it('sits against the right edge of the working area, centred top to bottom', () => {
    const wide = { x: 0, y: 25, width: 1440, height: 875 };

    expect(floatingBounds(wide)).toEqual({ x: 1440 - 420 - 16, y: 25 + 98, width: 420, height: 680 });
  });

  it('stays on a screen that is placed elsewhere, and on one smaller than the form', () => {
    const leftOf = { x: -1920, y: 0, width: 1920, height: 1080 };

    expect(floatingBounds(leftOf)).toEqual({ x: -1920 + 1920 - 420 - 16, y: 200, width: 420, height: 680 });

    const small = { x: 0, y: 0, width: 400, height: 500 };

    expect(floatingBounds(small)).toEqual({ x: 0, y: 0, width: 400, height: 500 });
  });
});
