import { applyMat3, unitSquareToQuad, type Pt, type Quad } from './homography';

/**
 * Shared scene geometry. The scene and the interactive panels are both derived from the SAME planes here,
 * so a button can never float off the surface it sits on. Coordinates are 1372×784 stage units.
 */

/** Vanishing point for lines receding from the viewer (horizon of the sea). */
export const VP: Pt = { x: 686, y: 132 };

const pt = (x: number, y: number): Pt => ({ x, y });
export const quad = (a: [number, number], b: [number, number], c: [number, number], d: [number, number]): Quad => [pt(...a), pt(...b), pt(...c), pt(...d)];

/** Moves `p` a fraction `t` of the way toward the vanishing point: how a depth step looks on screen. */
export const recede = (p: Pt, t: number): Pt => pt(p.x + (VP.x - p.x) * t, p.y + (VP.y - p.y) * t);

/** (u,v) in a quad's own plane → stage point. u runs TL→TR, v runs TL→BL; values outside 0..1 extrapolate correctly. */
export function planeMap(q: Quad): (u: number, v: number) => Pt {
  const m = unitSquareToQuad(q);
  return (u, v) => applyMat3(m, u, v);
}

/** Sub-rectangle of a quad's plane, returned in TL, TR, BR, BL order. */
export function subQuad(q: Quad, u0: number, v0: number, u1: number, v1: number): Quad {
  const f = planeMap(q);
  return [f(u0, v0), f(u1, v0), f(u1, v1), f(u0, v1)];
}

export const shift = (q: Quad, dx: number, dy: number): Quad => q.map((p) => pt(p.x + dx, p.y + dy)) as Quad;

// ---------------------------------------------------------------- left CRT monitor on the cabinet
/** Front face of the CRT housing. Everything on the screen side derives from this plane. */
export const CRT_FRONT: Quad = quad([128, 310], [350, 302], [356, 508], [130, 506]);
/** Bezel opening in the front face. */
export const CRT_OPENING: Quad = subQuad(CRT_FRONT, 0.12, 0.075, 0.88, 0.76);
/** Glass plane sits recessed behind the opening: shrunk, and shifted so the inner walls show. */
export const CRT_GLASS: Quad = shift(subQuad(CRT_OPENING, 0.035, 0.05, 0.965, 0.95), 4, -5);

// ---------------------------------------------------------------- centre desk
/** Desk work surface (TL back-left, TR back-right, BR front-right, BL front-left). */
export const DESK_TOP: Quad = quad([404, 574], [772, 508], [1070, 632], [458, 770]);
export const desk = planeMap(DESK_TOP);
export const DESK_THICKNESS = 30;

/** Raised readout housing along the back edge: a vertical face standing on the desk plane at v = 0.2. */
const DISPLAY_H = 64;
export const DISPLAY_FACE: Quad = (() => {
  const a = desk(0.05, 0.2), b = desk(0.72, 0.2);
  return quad([a.x, a.y - DISPLAY_H], [b.x, b.y - DISPLAY_H], [b.x, b.y], [a.x, a.y]);
})();
export const DISPLAY_BEZEL: Quad = subQuad(DISPLAY_FACE, 0.03, 0.1, 0.97, 0.9);
export const DISPLAY_SCREEN: Quad = subQuad(DISPLAY_FACE, 0.045, 0.17, 0.955, 0.83);
export const JOIN_LABEL: Quad = subQuad(DISPLAY_FACE, 0.0, -0.9, 0.46, -0.36);

/** Keypad, enter button and status strip, all expressed in desk-plane coordinates so edges follow the desk lines. */
export const KEYPAD: Quad = subQuad(DESK_TOP, 0.07, 0.42, 0.36, 0.94);
export const KEYPAD_WELL: Quad = subQuad(DESK_TOP, 0.05, 0.395, 0.385, 0.965);
export const ENTER: Quad = subQuad(DESK_TOP, 0.46, 0.43, 0.77, 0.72);
export const ENTER_SEAT: Quad = subQuad(DESK_TOP, 0.435, 0.40, 0.795, 0.755);
export const STATUS: Quad = subQuad(DESK_TOP, 0.44, 0.885, 0.97, 0.985);

/** Globe pedestal: an octagon standing on the desk plane. */
export const GLOBE_BASE = { u: 0.85, v: 0.70, r: 0.15, lift: 34 } as const;
export function globeOctagon(scale: number, lift: number): Pt[] {
  return Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const p = desk(GLOBE_BASE.u + Math.cos(a) * GLOBE_BASE.r * scale, GLOBE_BASE.v + Math.sin(a) * GLOBE_BASE.r * scale);
    return pt(p.x, p.y - lift);
  });
}

/** The hologram sphere hovers just above the centre of the pedestal lid (a sphere needs no perspective warp). */
export const GLOBE_QUAD: Quad = (() => {
  const c = desk(GLOBE_BASE.u, GLOBE_BASE.v), half = 68, cy = c.y - GLOBE_BASE.lift - half + 6;
  return quad([c.x - half, cy - half], [c.x + half, cy - half], [c.x + half, cy + half], [c.x - half, cy + half]);
})();

// ---------------------------------------------------------------- right "Play Offline" pedestal
/** Lid (top face) of the pedestal: the button plate lies in this plane. */
export const PED_LID: Quad = quad([1100, 512], [1342, 528], [1366, 618], [1086, 602]);
/** Front face shares the lid's front edge exactly. */
export const PED_FRONT: Quad = quad([1086, 602], [1366, 618], [1376, 790], [1096, 790]);
export const PED_RIM: Quad = subQuad(PED_LID, 0.04, 0.06, 0.96, 0.94);
export const PED_PLATE: Quad = subQuad(PED_LID, 0.1, 0.13, 0.9, 0.84);
