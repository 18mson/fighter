// Shared pixel helpers for the cockpit overlays (jet and mech).
// Design units are authored for a 384 x 216 view, then scaled to the
// display canvas with integer-snapped 1px lines so the frame stays
// crisp at every internal quality.

export const DESIGN_W = 384;
export const DESIGN_H = 216;
export const MARGIN = 10; // extra pixels around the cached layer so G-shake never exposes an edge

export interface Layout {
  w: number;
  h: number;
  s: number;
  ox: number;
}

export const rd = Math.round;
export const u = (L: Layout, x: number): number => rd(L.ox + x * L.s);
export const v = (L: Layout, y: number): number => rd(y * L.s);
export const d = (L: Layout, n: number): number => Math.max(1, rd(n * L.s));

export function layoutFor(w: number, h: number): Layout {
  const s = h / DESIGN_H;
  return { w, h, s, ox: (w - DESIGN_W * s) / 2 };
}

export function rect(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, w: number, h: number, c: string): void {
  ctx.fillStyle = c;
  ctx.fillRect(u(L, x), v(L, y), d(L, w), d(L, h));
}

export function frame(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, w: number, h: number, c: string): void {
  ctx.strokeStyle = c;
  ctx.lineWidth = 1;
  ctx.strokeRect(u(L, x) + 0.5, v(L, y) + 0.5, d(L, w) - 1, d(L, h) - 1);
}

/** Integer Bresenham line, crisp 1px. */
export function pxLine(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, c: string): void {
  ctx.fillStyle = c;
  let ax = rd(x0);
  let ay = rd(y0);
  const bx = rd(x1);
  const by = rd(y1);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (let i = 0; i < 400; i++) {
    ctx.fillRect(ax, ay, 1, 1);
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; ax += sx; }
    if (e2 <= dx) { err += dx; ay += sy; }
  }
}

export function poly(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<readonly [number, number]>, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

export function disc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, c: string): void {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

export function font(ctx: CanvasRenderingContext2D, L: Layout, size = 5): void {
  ctx.font = `600 ${Math.max(6, rd(size * L.s))}px system-ui, -apple-system, sans-serif`;
}
