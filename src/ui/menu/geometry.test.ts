import { describe, expect, it } from 'vitest';
import { DESK_TOP, ENTER, KEYPAD, PED_LID, PED_PLATE, desk, subQuad } from './geometry';
import { applyMat3, rectToQuad } from './homography';

const slope = (a: { x: number; y: number }, b: { x: number; y: number }): number => (b.y - a.y) / (b.x - a.x);
const inside = (q: typeof DESK_TOP, p: { x: number; y: number }): boolean => {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
};

describe('scene geometry', () => {
  it('full sub-quad reproduces the quad', () => {
    const s = subQuad(DESK_TOP, 0, 0, 1, 1);
    s.forEach((p, i) => { expect(p.x).toBeCloseTo(DESK_TOP[i]!.x, 6); expect(p.y).toBeCloseTo(DESK_TOP[i]!.y, 6); });
  });
  it('keypad and enter button lie inside the desk surface', () => {
    for (const p of [...KEYPAD, ...ENTER]) expect(inside(DESK_TOP, p)).toBe(true);
  });
  it('desk-mounted edges converge exactly like the desk edges (same vanishing point)', () => {
    // Keypad bottom edge and desk front edge are both v-constant lines of one plane: they must meet where the desk's own back edge meets its front edge.
    const line = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ m: slope(a, b), c: a.y - slope(a, b) * a.x });
    const meet = (l1: { m: number; c: number }, l2: { m: number; c: number }) => { const x = (l2.c - l1.c) / (l1.m - l2.m); return { x, y: l1.m * x + l1.c }; };
    const front = line(DESK_TOP[3]!, DESK_TOP[2]!), back = line(DESK_TOP[0]!, DESK_TOP[1]!);
    const keyBottom = line(KEYPAD[3]!, KEYPAD[2]!);
    const vp1 = meet(front, back), vp2 = meet(keyBottom, back);
    expect(vp2.x / vp1.x).toBeCloseTo(1, 4);
  });
  it('desk(u,v) hits the corners', () => {
    expect(desk(1, 1).x).toBeCloseTo(DESK_TOP[2].x, 6);
    expect(desk(0, 1).y).toBeCloseTo(DESK_TOP[3].y, 6);
  });
  it('offline plate sits inside the pedestal lid and maps native rect onto it', () => {
    for (const p of PED_PLATE) expect(inside(PED_LID, p)).toBe(true);
    const m = rectToQuad(196, 90, PED_PLATE);
    const c = applyMat3(m, 196, 90);
    expect(c.x).toBeCloseTo(PED_PLATE[2].x, 4);
    expect(c.y).toBeCloseTo(PED_PLATE[2].y, 4);
  });
});
