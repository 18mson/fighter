import { describe, expect, it } from 'vitest';
import { applyMat3, rectToQuad, toMatrix3d, type Quad } from './homography';

const quad: Quad = [{ x: 366, y: 277 }, { x: 745, y: 257 }, { x: 757, y: 418 }, { x: 385, y: 468 }];

describe('homography', () => {
  it('maps rectangle corners exactly onto the quad corners', () => {
    const m = rectToQuad(390, 200, quad);
    const corners = [[0, 0], [390, 0], [390, 200], [0, 200]] as const;
    corners.forEach(([x, y], i) => {
      const p = applyMat3(m, x, y);
      expect(p.x).toBeCloseTo(quad[i]!.x, 4);
      expect(p.y).toBeCloseTo(quad[i]!.y, 4);
    });
  });
  it('handles affine (parallelogram) quads', () => {
    const q: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 12, y: 5 }, { x: 2, y: 5 }];
    const p = applyMat3(rectToQuad(10, 5, q), 5, 2.5);
    expect(p.x).toBeCloseTo(6, 6);
    expect(p.y).toBeCloseTo(2.5, 6);
  });
  it('rejects degenerate quads', () => {
    const q: Quad = [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }, { x: 3, y: 3 }];
    expect(() => rectToQuad(10, 10, q)).toThrow();
  });
  it('emits a 16-value matrix3d', () => {
    const s = toMatrix3d(rectToQuad(100, 50, quad));
    expect(s.startsWith('matrix3d(')).toBe(true);
    expect(s.split(',').length).toBe(16);
  });
});
