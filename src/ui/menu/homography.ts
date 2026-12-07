/** Planar homography helpers: warp a flat DOM rectangle onto an arbitrary screen quad via CSS matrix3d. */
export interface Pt { x: number; y: number }
/** Corner order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];
/** Row-major 3x3 projective matrix [a,b,c, d,e,f, g,h,1]. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Maps the unit square (0,0)-(1,1) onto `q` (Heckbert's closed form). */
export function unitSquareToQuad(q: Quad): Mat3 {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return [p1.x - p0.x, p3.x - p0.x, p0.x, p1.y - p0.y, p3.y - p0.y, p0.y, 0, 0, 1];
  }
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-12) throw new Error('Degenerate quad');
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [
    p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
    p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
    g, h, 1,
  ];
}

/** Maps a w×h rectangle (origin top-left) onto `q`. */
export function rectToQuad(w: number, h: number, q: Quad): Mat3 {
  const m = unitSquareToQuad(q);
  return [m[0] / w, m[1] / h, m[2], m[3] / w, m[4] / h, m[5], m[6] / w, m[7] / h, 1];
}

export function applyMat3(m: Mat3, x: number, y: number): Pt {
  const d = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / d, y: (m[3] * x + m[4] * y + m[5]) / d };
}

/** CSS `matrix3d(...)` string; pair with `transform-origin: 0 0`. */
export function toMatrix3d(m: Mat3): string {
  const v = [m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, 1];
  return `matrix3d(${v.map((n) => +n.toFixed(8)).join(',')})`;
}

export function quadBounds(q: Quad): { x: number; y: number; w: number; h: number } {
  const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
