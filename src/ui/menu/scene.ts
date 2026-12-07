import { CRT_FRONT, CRT_GLASS, CRT_OPENING, DESK_THICKNESS, DESK_TOP, DISPLAY_BEZEL, DISPLAY_FACE, DISPLAY_SCREEN, ENTER_SEAT, GLOBE_BASE, KEYPAD_WELL, PED_FRONT, PED_LID, PED_RIM, VP, desk, globeOctagon, planeMap, quad, recede, subQuad } from './geometry';
import type { Pt, Quad } from './homography';
import { STAGE_W } from './layout';

/**
 * Procedural pixel-art carrier deck. Everything is drawn in 1372×784 stage units onto a low-res canvas
 * (1 canvas px = 2 stage units) and upscaled with nearest-neighbour, so edges read as pixel art.
 * Layers are cached so each frame only blits caches + a few animated strips.
 */
type Ctx = CanvasRenderingContext2D;
type P = [number, number];

const EXT = 3000; // backgrounds extend past the stage so letterboxed viewports never show bars

function poly(c: Ctx, pts: P[], fill: string, stroke?: string): void {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = 2; c.stroke(); }
}

function line(c: Ctx, a: P, b: P, color: string, width: number): void {
  c.strokeStyle = color; c.lineWidth = width;
  c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
}

/** Seeded hash noise so static textures are identical on every load. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Speckle a polygon-bounded region with pixel noise (clipped), for weathered metal and asphalt. */
function speckle(c: Ctx, pts: P[], colors: string[], count: number, seed: number, size = 3): void {
  c.save();
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath(); c.clip();
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  for (let i = 0; i < count; i++) {
    c.fillStyle = colors[Math.floor(hash(seed + i * 3.1) * colors.length)]!;
    c.fillRect(Math.round((x0 + hash(seed + i * 1.7) * w) / size) * size, Math.round((y0 + hash(seed + i * 2.3) * h) / size) * size, size, size);
  }
  c.restore();
}

/** Lit box: top, front and right faces with a bevel highlight. */
function box(c: Ctx, top: P[], front: P[], side: P[] | null, cols: { top: string; front: string; side: string; edge: string }): void {
  poly(c, front, cols.front);
  if (side) poly(c, side, cols.side);
  poly(c, top, cols.top);
  c.strokeStyle = cols.edge; c.lineWidth = 2;
  c.beginPath(); c.moveTo(top[0]![0], top[0]![1]);
  for (let i = 1; i < top.length; i++) c.lineTo(top[i]![0], top[i]![1]);
  c.stroke();
}

// ---------------------------------------------------------------- sky + sea (static base)

const HORIZON = 132;

export function drawSky(c: Ctx): void {
  const sky = c.createLinearGradient(0, -400, 0, HORIZON);
  sky.addColorStop(0, '#b94a3a'); sky.addColorStop(0.5, '#d9644a'); sky.addColorStop(1, '#ee9468');
  c.fillStyle = sky; c.fillRect(-EXT, -EXT, EXT * 2 + STAGE_W, EXT + HORIZON);
  // Sun haze sitting on the horizon behind the title.
  const glow = c.createRadialGradient(392, HORIZON, 4, 392, HORIZON, 260);
  glow.addColorStop(0, 'rgba(255,226,170,.75)'); glow.addColorStop(0.35, 'rgba(255,190,130,.28)'); glow.addColorStop(1, 'rgba(255,160,110,0)');
  c.fillStyle = glow; c.fillRect(100, -140, 600, 300);
  // Blocky pixel clouds near the top edge and corners.
  const cloud = (x: number, y: number, w: number, tint: string): void => {
    c.fillStyle = tint;
    for (let i = 0; i < 6; i++) c.fillRect(x + hash(x + i) * 14, y - i * 6, w * (1 - i * 0.13), 8);
    c.fillRect(x - 10, y + 6, w + 24, 8);
  };
  const cloudSets: Array<[number, number, number]> = [[-30, 40, 160], [60, 16, 90], [980, 22, 120], [1240, 36, 150], [1320, 10, 90], [660, 8, 80], [1130, 58, 60], [330, 6, 70]];
  cloudSets.forEach(([x, y, w], i) => cloud(x, y, w, i % 2 ? 'rgba(160,62,52,.55)' : 'rgba(255,170,120,.35)'));
}

export function drawSea(c: Ctx): void {
  const sea = c.createLinearGradient(0, HORIZON, 0, 300);
  sea.addColorStop(0, '#bd5645'); sea.addColorStop(0.45, '#9a4540'); sea.addColorStop(1, '#5d3436');
  c.fillStyle = sea; c.fillRect(-EXT, HORIZON, EXT * 2 + STAGE_W, 220);
  // Sun column.
  const col = c.createLinearGradient(0, HORIZON, 0, 220);
  col.addColorStop(0, 'rgba(255,214,160,.7)'); col.addColorStop(1, 'rgba(255,160,110,0)');
  c.fillStyle = col; c.fillRect(366, HORIZON, 56, 90);
  for (let i = 0; i < 90; i++) {
    const y = HORIZON + 2 + i * 1.9;
    const w = 20 + hash(i) * 120 * (0.4 + (y - HORIZON) / 140);
    c.fillStyle = i % 3 ? 'rgba(236,130,98,.30)' : 'rgba(110,50,52,.30)';
    c.fillRect(hash(i * 9.3) * 1600 - 120, y, w, 2);
  }
}

/** Animated glints, drawn over the static sea but under the deck. */
export function drawSeaGlints(c: Ctx, t: number): void {
  for (let i = 0; i < 46; i++) {
    const y = HORIZON + 6 + hash(i * 5.1) * 96;
    const x = ((hash(i * 7.7) * 1700 + t * (6 + (i % 5) * 2.5)) % 1760) - 180;
    const a = 0.18 + 0.2 * Math.sin(t * 1.6 + i);
    c.fillStyle = `rgba(255,208,160,${Math.max(0, a)})`;
    c.fillRect(Math.round(x / 2) * 2, Math.round(y / 2) * 2, 10 + (i % 4) * 8, 2);
  }
  // Shimmering sun column.
  for (let i = 0; i < 12; i++) {
    const y = HORIZON + 4 + i * 7;
    const wob = Math.sin(t * 2 + i * 1.3) * 10;
    c.fillStyle = `rgba(255,228,184,${0.4 - i * 0.025})`;
    c.fillRect(384 + wob - (24 - i), y, 44 - i * 2, 2);
  }
}

// ---------------------------------------------------------------- deck + jets + crew (static cache B)

function drawJet(c: Ctx, x: number, y: number, s: number, dir: 1 | -1, body: string, accent: string, dark: string): void {
  c.save();
  c.translate(x, y); c.scale(s * dir, s);
  const mid = shade(body, 0.82), hi = shade(body, 1.18);
  poly(c, [[-150, 24], [-40, 28], [120, 22], [150, 14], [60, 40], [-90, 44]], 'rgba(20,12,14,.42)'); // ground shadow
  // far-side tail fin + far wing for depth
  poly(c, [[-120, -8], [-128, -62], [-96, -66], [-78, -14]], dark);
  poly(c, [[-4, 2], [-92, -14], [-70, -10], [10, 6]], dark);
  // fuselage
  poly(c, [[-150, -2], [-120, -22], [-40, -22], [40, -16], [150, 8], [70, 18], [-60, 18], [-140, 14]], body);
  poly(c, [[-150, -2], [-120, -22], [-40, -22], [40, -16], [150, 8], [60, -4], [-60, -6], [-140, 2]], hi); // lit upper plane
  poly(c, [[-140, 14], [-60, 18], [70, 18], [150, 8], [60, 8], [-60, 10]], mid);
  // twin tails
  poly(c, [[-112, -18], [-122, -78], [-90, -82], [-66, -20]], body);
  poly(c, [[-112, -18], [-122, -78], [-110, -78], [-100, -20]], hi);
  poly(c, [[-100, -50], [-92, -62], [-96, -44]], accent);
  // wing (near side, swept)
  poly(c, [[-6, 4], [-110, 40], [-84, 44], [26, 14]], mid);
  poly(c, [[-6, 4], [-110, 40], [-100, 38], [-2, 8]], hi);
  // cockpit + intake
  poly(c, [[24, -17], [58, -32], [92, -12], [60, -8]], '#2d4a58');
  poly(c, [[34, -19], [58, -29], [70, -18]], 'rgba(170,215,230,.55)');
  poly(c, [[-4, 6], [30, 2], [34, 16], [-4, 18]], dark);
  // nozzles + afterburner glow
  poly(c, [[-152, -2], [-166, -4], [-166, 8], [-150, 10]], dark);
  c.fillStyle = 'rgba(255,120,60,.55)'; c.fillRect(-170, 0, 5, 6);
  // roundel / stripe
  c.fillStyle = accent; c.fillRect(-30, -8, 22, 4);
  c.restore();
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

export function drawDeckAndJets(c: Ctx): void {
  const W = EXT * 2 + STAGE_W;
  // Flight deck plane.
  const deck = c.createLinearGradient(0, 236, 0, 520);
  deck.addColorStop(0, '#3a3535'); deck.addColorStop(0.4, '#312e2f'); deck.addColorStop(1, '#262626');
  poly(c, [[-EXT, 244], [0, 244], [STAGE_W, 236], [STAGE_W + EXT, 236], [STAGE_W + EXT, 800], [-EXT, 800]], '#2f2c2d');
  c.fillStyle = deck; c.fillRect(-EXT, 240, W, 560);
  speckle(c, [[0, 246], [STAGE_W, 238], [STAGE_W, 520], [0, 560]], ['#3f3a3a', '#252324', '#46403d', '#2b2829'], 900, 5);
  // Deck markings: yellow edge line left, red taxi line right, white lead-in lines to the cat.
  line(c, [-20, 392], [160, 376], '#d8a63a', 6);
  line(c, [-20, 520], [300, 500], '#c9452f', 5);
  line(c, [560, 404], [1372, 326], '#cf3b2c', 7);
  line(c, [600, 330], [1372, 292], 'rgba(235,190,150,.55)', 4);
  line(c, [1010, 296], [1372, 284], 'rgba(235,225,200,.7)', 3);
  line(c, [0, 330], [440, 300], 'rgba(235,225,200,.25)', 3);
  for (let i = 0; i < 9; i++) line(c, [0, 300 + i * 34], [STAGE_W, 280 + i * 34 * 0.9], 'rgba(150,140,125,.1)', 1);
  // Far deck-edge catwalk rail along the horizon side.
  c.fillStyle = '#4a3f3c'; c.fillRect(-EXT, 238, W, 6);

  // Jets (back row). Left two face right, right two face left, matching the artwork.
  drawJet(c, 175, 222, 1.0, 1, '#8c9a96', '#d8a23a', '#566360');
  drawJet(c, 470, 214, 0.86, 1, '#9aa39e', '#d2a63a', '#5b6663');
  drawJet(c, 730, 206, 0.74, 1, '#7c8c9a', '#cfd5da', '#4a5662');
  drawJet(c, 1235, 218, 0.98, -1, '#8497ab', '#d9dde0', '#4b5968');

  // Starboard island superstructure, stepped blocks on the right.
  const blk = (x: number, y: number, w: number, h: number, depth: number, col: string): void =>
    box(c, [[x, y], [x + w, y - depth], [x + w + depth, y - depth * 1.4], [x + depth, y - depth * 0.4]],
      [[x, y], [x + w, y - depth], [x + w, y - depth + h], [x, y + h]], [[x + w, y - depth], [x + w + depth, y - depth * 1.4], [x + w + depth, y - depth * 1.4 + h], [x + w, y - depth + h]],
      { top: shade(col, 1.25), front: col, side: shade(col, 0.65), edge: shade(col, 1.5) });
  blk(1050, 438, 120, 60, 18, '#4a4a43');
  blk(1180, 400, 90, 80, 18, '#52524a');
  blk(1290, 372, 80, 96, 16, '#46463f');
  speckle(c, [[1050, 400], [1372, 340], [1372, 520], [1050, 520]], ['#5d5d52', '#3b3b35'], 200, 41, 4);
}

export interface CrewSpot { x: number; y: number; s: number; suit: string }
export const CREW: CrewSpot[] = [
  { x: 106, y: 328, s: 1.0, suit: '#d8d8d0' }, { x: 404, y: 262, s: 0.7, suit: '#54845e' }, { x: 776, y: 268, s: 0.75, suit: '#54845e' },
  { x: 1070, y: 244, s: 0.7, suit: '#d8d8d0' }, { x: 1108, y: 318, s: 0.95, suit: '#c84a3a' }, { x: 1101, y: 376, s: 1.1, suit: '#4d8a66' },
  { x: 1166, y: 386, s: 1.1, suit: '#4d8a66' }, { x: 1268, y: 334, s: 0.95, suit: '#4d8a66' }, { x: 1326, y: 290, s: 0.9, suit: '#d8a23a' },
  { x: 1337, y: 290, s: 0.9, suit: '#4d8a66' }, { x: 1168, y: 424, s: 1.0, suit: '#4d8a66' }, { x: 840, y: 296, s: 0.6, suit: '#c84a3a' },
];

export function drawCrew(c: Ctx, t: number): void {
  CREW.forEach((m, i) => {
    const bob = Math.round(Math.sin(t * 2.2 + i * 1.9) * 1.2);
    const sway = Math.sin(t * 1.1 + i) * 2 * m.s;
    const x = m.x + sway, y = m.y + bob, s = m.s;
    c.fillStyle = 'rgba(10,8,10,.35)'; c.fillRect(x - 8 * s, y + 20 * s, 18 * s, 4 * s);
    c.fillStyle = '#2c2a32'; c.fillRect(x - 4 * s, y + 8 * s, 4 * s, 13 * s); c.fillRect(x + 1 * s, y + 8 * s, 4 * s, 13 * s);
    c.fillStyle = m.suit; c.fillRect(x - 5 * s, y - 6 * s, 11 * s, 15 * s);
    c.fillStyle = shade(m.suit, 0.7); c.fillRect(x + 3 * s, y - 6 * s, 3 * s, 15 * s);
    c.fillStyle = '#d9a37a'; c.fillRect(x - 3 * s, y - 14 * s, 8 * s, 8 * s);
    c.fillStyle = m.suit; c.fillRect(x - 4 * s, y - 16 * s, 10 * s, 4 * s);
    const arm = Math.sin(t * 3 + i * 2.2) > 0.6 ? -10 : 2; // occasional waving arm
    c.fillStyle = m.suit; c.fillRect(x + 6 * s, y - 4 * s + arm * s * 0.4, 3 * s, 9 * s);
  });
}

// ---------------------------------------------------------------- furniture (static cache C)

const P = (p: Pt): P => [p.x, p.y];
const Q = (q: Quad): P[] => q.map(P);
const up = (p: Pt, dy: number): Pt => ({ x: p.x, y: p.y - dy });

/** Box standing on a front face: top face + (if the viewer can see it) the side facing the centre of the room. */
function frontBox(c: Ctx, F: Quad, t: number, cols: { top: string; front: string; side: string; edge: string }, sideBottom = true): void {
  const [tl, tr, br, bl] = F;
  const btl = recede(tl, t), btr = recede(tr, t), bbr = recede(br, t), bbl = recede(bl, t);
  poly(c, Q(F), cols.front);
  if (tr.x < VP.x) poly(c, [P(tr), P(btr), P(sideBottom ? bbr : up(bbr, 0)), P(br)], cols.side); // viewer is to the right: right face shows
  else if (tl.x > VP.x) poly(c, [P(tl), P(btl), P(bbl), P(bl)], cols.side); // viewer is to the left: left face shows
  poly(c, [P(tl), P(tr), P(btr), P(btl)], cols.top);
  c.strokeStyle = cols.edge; c.lineWidth = 2;
  c.beginPath(); c.moveTo(tl.x, tl.y); c.lineTo(tr.x, tr.y); c.stroke();
}

export function drawFurniture(c: Ctx): void {
  const metal = { top: '#8a8a78', front: '#5d5f55', side: '#3d403a', edge: '#b3b19a' };
  const dark = { top: '#6e6e60', front: '#44463f', side: '#2c2e2a', edge: '#8d8b78' };

  // Foreground deck wall along the bottom (the lip the console sits on).
  poly(c, [[-EXT, 520], [440, 470], [1372 + EXT, 430], [1372 + EXT, 800], [-EXT, 800]], '#3a332f');
  poly(c, [[-EXT, 520], [440, 470], [1372 + EXT, 430], [1372 + EXT, 446], [440, 488], [-EXT, 538]], '#7a5f50');
  speckle(c, [[0, 530], [1372, 440], [1372, 784], [0, 784]], ['#4a403b', '#2e2826', '#5d4a40', '#352e2b'], 700, 77, 4);
  line(c, [-EXT, 522], [440, 472], 'rgba(255,170,130,.35)', 3);
  line(c, [0, 600], [140, 592], '#b94a35', 4);

  // ---- Left cabinet (its lid is what the monitor stands on).
  const cab: Quad = quad([140, 512], [372, 504], [380, 790], [146, 790]);
  frontBox(c, cab, 0.04, metal);
  speckle(c, Q(cab), ['#6e7064', '#45473f', '#7b7d6d'], 260, 12, 4);
  poly(c, [[178, 574], [352, 568], [352, 584], [178, 590]], '#2a2c28');
  poly(c, [[178, 618], [352, 612], [352, 626], [178, 632]], '#2a2c28');
  box(c, [[212, 690], [348, 684], [352, 696], [214, 702]], [[212, 690], [348, 684], [350, 742], [214, 748]], null, dark);
  poly(c, [[258, 664], [336, 660], [338, 700], [260, 704]], '#2c2f2a', '#8d8b78');

  // ---- CRT monitor: one front plane; bezel opening, recess walls and glass all derive from it.
  frontBox(c, CRT_FRONT, 0.08, metal);
  speckle(c, Q(CRT_FRONT), ['#6e7064', '#45473f', '#7b7d6d'], 120, 3, 4);
  const [o0, o1, o2, o3] = CRT_OPENING, [g0, g1, g2, g3] = CRT_GLASS;
  poly(c, Q(CRT_OPENING), '#0d1514'); // deep recess
  poly(c, [P(o0), P(g0), P(g3), P(o3)], '#16201f'); // left inner wall
  poly(c, [P(o3), P(g3), P(g2), P(o2)], '#2c3a37'); // lit floor of the recess
  poly(c, [P(o0), P(o1), P(g1), P(g0)], '#070c0c'); // shadowed top wall
  poly(c, [P(o1), P(g1), P(g2), P(o2)], '#0a1110'); // right wall
  c.strokeStyle = '#9a9c88'; c.lineWidth = 2; c.beginPath(); Q(CRT_OPENING).forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.stroke();
  const crt = planeMap(CRT_FRONT);
  c.fillStyle = '#9ca08a'; [0.14, 0.22, 0.3].forEach((u) => { const p = crt(u, 0.9); c.fillRect(p.x, p.y, 10, 8); });

  // ---- Centre desk: slanted work surface and its front face.
  const [dtl, dtr, dbr, dbl] = DESK_TOP;
  poly(c, [P(dbl), P(dbr), P(up(dbr, -DESK_THICKNESS)), P(up(dbl, -DESK_THICKNESS))], '#3d4642');
  poly(c, [P(dbl), P(dbr), P(up(dbr, -6)), P(up(dbl, -6))], '#7d8c82'); // lit front edge
  poly(c, Q(DESK_TOP), '#5f6a62');
  speckle(c, Q(DESK_TOP), ['#6c7a73', '#4d5852', '#78908a', '#566660'], 700, 31, 4);
  line(c, P(dtl), P(dtr), '#8d9a8e', 4);

  // Readout housing standing on the plane at the back.
  frontBox(c, DISPLAY_FACE, 0.035, dark);
  poly(c, Q(DISPLAY_BEZEL), '#1d2523', '#8a9a8e');
  poly(c, Q(DISPLAY_SCREEN), '#0a1112');
  // Keypad well and enter seat sunk into the desk plane.
  poly(c, Q(KEYPAD_WELL), '#2c3532', '#8a9a8e');
  poly(c, Q(subQuad(DESK_TOP, 0.058, 0.41, 0.372, 0.952)), '#222a28');
  poly(c, Q(ENTER_SEAT), '#2c3532', '#8a9a8e');
  poly(c, Q(subQuad(DESK_TOP, 0.445, 0.412, 0.785, 0.742)), '#222a28');
  // Hologram bleed on the desk.
  poly(c, Q(subQuad(DESK_TOP, 0.0, 0.2, 0.2, 0.8)), 'rgba(100,255,230,.06)');
  poly(c, Q(subQuad(DESK_TOP, 0.55, 0.15, 1.0, 0.5)), 'rgba(100,255,230,.06)');
  // Hologram stand feet under the host panel.
  box(c, [[440, 470], [476, 468], [480, 480], [444, 482]], [[440, 470], [476, 468], [478, 490], [442, 492]], null, dark);
  box(c, [[680, 436], [716, 434], [720, 446], [684, 448]], [[680, 436], [716, 434], [718, 458], [682, 460]], null, dark);

  // ---- Globe pedestal: an octagon standing on the desk plane (shadow, wall facets, lid, glowing ring).
  const base = globeOctagon(1.12, 0), top = globeOctagon(1, GLOBE_BASE.lift);
  poly(c, base.map(P), 'rgba(15,20,18,.5)');
  for (let i = 0; i < 8; i++) {
    const a = top[i]!, b = top[(i + 1) % 8]!, a0 = base[i]!, b0 = base[(i + 1) % 8]!;
    const facing = (b.x - a.x) * (b0.y - a.y) - (b.y - a.y) * (b0.x - a.x); // winding test: draw only camera-facing facets
    if (facing > 0) poly(c, [P(a), P(b), P(up(b0, GLOBE_BASE.lift * 0.0)), P(a0)], shade('#59635d', 0.7 + 0.35 * Math.cos(i * 0.8)));
  }
  poly(c, top.map(P), '#7a867d');
  poly(c, globeOctagon(0.78, GLOBE_BASE.lift).map(P), '#46524c');
  poly(c, globeOctagon(0.66, GLOBE_BASE.lift).map(P), '#1c2a2a');
  c.strokeStyle = '#8fffef'; c.lineWidth = 4; c.beginPath();
  globeOctagon(0.6, GLOBE_BASE.lift).forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); c.stroke();

  // ---- Right "Play Offline" pedestal: lid and front face share their front edge; the plate lies IN the lid plane.
  poly(c, Q(PED_FRONT), metal.front);
  speckle(c, Q(PED_FRONT), ['#6e7064', '#45473f', '#7b7d6d'], 300, 9, 4);
  poly(c, Q(PED_LID), '#8a8a78');
  poly(c, [P(PED_LID[3]), P(PED_LID[2]), P(up(PED_LID[2], -5)), P(up(PED_LID[3], -5))], '#c0bea6'); // lit front lip
  poly(c, Q(PED_RIM), '#6a6d5f', '#a9a892');
  poly(c, Q(subQuad(PED_LID, 0.085, 0.11, 0.915, 0.87)), '#2b302b');
  const pf = planeMap(PED_FRONT);
  poly(c, Q(subQuad(PED_FRONT, 0.06, 0.52, 0.94, 0.92)), '#2a2d29', '#6e7064');
  poly(c, Q(subQuad(PED_FRONT, 0.14, 0.62, 0.62, 0.84)), '#1d201d');
  line(c, P(pf(0, 0.38)), P(pf(1, 0.38)), '#2a2d29', 3);
}

// ---------------------------------------------------------------- compositor

export interface SceneLayers {
  A: HTMLCanvasElement; // sky + sea
  B: HTMLCanvasElement; // deck + jets (transparent elsewhere)
  C: HTMLCanvasElement; // furniture
  width: number;
  height: number;
}

/** Canvas px → stage units transform: stage point (x,y) lands on canvas px (ox + x/2, oy + y/2). */
export function stageTransform(c: Ctx, ox: number, oy: number): void {
  c.setTransform(0.5, 0, 0, 0.5, ox, oy);
}

export function buildLayers(width: number, height: number, ox: number, oy: number): SceneLayers {
  const mk = (draw: (c: Ctx) => void): HTMLCanvasElement => {
    const cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    stageTransform(c, ox, oy);
    draw(c);
    return cv;
  };
  return {
    A: mk((c) => { drawSky(c); drawSea(c); }),
    B: mk((c) => drawDeckAndJets(c)),
    C: mk((c) => drawFurniture(c)),
    width, height,
  };
}

export function renderScene(ctx: Ctx, L: SceneLayers, ox: number, oy: number, t: number, px: number, py: number): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, L.width, L.height);
  // Parallax in canvas px: far layer moves least. Panels and furniture stay registered to each other.
  ctx.drawImage(L.A, Math.round(px * -1), Math.round(py * -0.5));
  stageTransform(ctx, ox + px * -1, oy + py * -0.5);
  drawSeaGlints(ctx, t);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(L.B, Math.round(px * -0.4), 0);
  stageTransform(ctx, ox + px * -0.4, oy);
  drawCrew(ctx, t);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(L.C, 0, 0);
  // Ambient console lights on the CRT's lower strip.
  const blink = Math.sin(t * 2.4) > 0 ? 0.9 : 0.35;
  const lp = planeMap(CRT_FRONT);
  const l1 = lp(0.84, 0.9), l2 = lp(0.9, 0.9);
  ctx.fillStyle = `rgba(110,255,226,${0.5 * blink})`; ctx.fillRect(l2.x, l2.y, 8, 6);
  ctx.fillStyle = `rgba(255,216,106,${blink})`; ctx.fillRect(l1.x, l1.y, 8, 6);
  // Pedestal ring pulse and hologram bloom, both anchored to the pedestal on the desk plane.
  const ring = globeOctagon(0.6, GLOBE_BASE.lift);
  ctx.strokeStyle = `rgba(160,255,240,${0.55 + 0.35 * Math.sin(t * 3)})`; ctx.lineWidth = 3;
  ctx.beginPath(); ring.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
  const gc = desk(GLOBE_BASE.u, GLOBE_BASE.v);
  const g = ctx.createRadialGradient(gc.x, gc.y - GLOBE_BASE.lift, 4, gc.x, gc.y - GLOBE_BASE.lift, 120);
  g.addColorStop(0, `rgba(110,255,230,${0.22 + 0.06 * Math.sin(t * 3)})`); g.addColorStop(1, 'rgba(110,255,230,0)');
  ctx.fillStyle = g; ctx.fillRect(gc.x - 140, gc.y - 140, 280, 220);
}
