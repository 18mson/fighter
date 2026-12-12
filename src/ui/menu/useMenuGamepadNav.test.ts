import { describe, expect, it } from 'vitest';
import { pickNextNavIndex, type NavRect } from './useMenuGamepadNav';

const rect = (left: number, top: number, width = 100, height = 30): NavRect => ({
  left,
  top,
  width,
  height,
});

// Layout like the menu's main button column with a side button:
//   0: top-left   1: mid-left   2: bottom-left
//   3: top-right (aligned with 0)
const layout: NavRect[] = [rect(0, 0), rect(0, 50), rect(0, 100), rect(200, 0)];

describe('pickNextNavIndex (menu gamepad navigation)', () => {
  it('moves down/up through a column', () => {
    expect(pickNextNavIndex(0, layout, 'down')).toBe(1);
    expect(pickNextNavIndex(1, layout, 'down')).toBe(2);
    expect(pickNextNavIndex(2, layout, 'up')).toBe(1);
    expect(pickNextNavIndex(1, layout, 'up')).toBe(0);
  });

  it('moves right/left to the aligned side element', () => {
    expect(pickNextNavIndex(0, layout, 'right')).toBe(3);
    expect(pickNextNavIndex(3, layout, 'left')).toBe(0);
  });

  it('does not wrap at edges', () => {
    expect(pickNextNavIndex(0, layout, 'up')).toBeNull();
    expect(pickNextNavIndex(0, layout, 'left')).toBeNull();
    expect(pickNextNavIndex(2, layout, 'down')).toBeNull();
    expect(pickNextNavIndex(3, layout, 'right')).toBeNull();
  });

  it('prefers the aligned candidate over a nearer but offset one', () => {
    const rects: NavRect[] = [
      rect(0, 0),
      rect(120, 40), // closer diagonally
      rect(180, 0), // aligned row, slightly farther but on-axis
    ];
    expect(pickNextNavIndex(0, rects, 'right')).toBe(2);
  });
});
