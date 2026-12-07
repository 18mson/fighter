import { GAME_CONFIG } from '../../core/GameConfig';
import { getProjectionViewport, projectPoint } from '../../engine/Projection';
import { SpriteStackRenderer } from '../../engine/SpriteStack';
import type { IncomingMissileStatus } from '../../entities/MissileSystem';
import { createAircraftSpriteAtlas } from '../../sprites/AircraftSprite';
import { THERMAL_PALETTE } from '../../sprites/SpritePalette';
import type { AircraftState, CameraState, Vector3 } from '../../types';
import { clamp, radToDeg, wrapAngle } from '../../utils/MathUtils';

/**
 * Cockpit view, drawn procedurally in internal-resolution pixels.
 *
 *  STEP 1  static shell (canopy struts, HUD housing, dashboard body, bezels)  -> cached offscreen
 *  STEP 2  radar scope with sweep + fading blips
 *  STEP 3  left panel: EMP/REP toggles, airspeed dial, altitude dial, 4 rotary knobs
 *  STEP 4  centre console: 3x3 status keypad, throttle fader, attitude knobs, warn/caution lamps
 *  STEP 5  right side: status lamps, systems MFD (HP/BST/jet silhouette), GUN/MSL dials, damage panel
 *  STEP 6  HUD combiner: heading, speed/alt, pitch ladder, lock bracket, warnings, glass damage
 */

export interface CockpitRadarBlip {
  dx: number;
  dy: number;
  kind: 'enemy' | 'missile' | 'ally' | 'rival' | 'priority' | 'boss';
}

export interface CockpitData {
  aircraft: AircraftState;
  camera: CameraState;
  timeSec: number;
  maxHealth: number;
  level: number;
  killsInLevel: number;
  killsRequired: number;
  empUnlocked: boolean;
  empCooldown: number;
  repairUnlocked: boolean;
  repairCooldown: number;
  cannonEnergy: number;
  cannonOverheated: boolean;
  /** Seconds until the next missile is ready (0 = ready). */
  missileCooldown: number;
  regenActive?: boolean;
  regenCooldown?: number;
  laserWarning?: boolean;
  lockProgress: number;
  lockTargetPosition: Vector3 | null;
  incoming: IncomingMissileStatus;
  evadeReady: boolean;
  blips: CockpitRadarBlip[];
  thermalTargets?: Array<{
    position: Vector3;
    pitch: number;
    yaw: number;
    roll: number;
    kind: 'enemy' | 'player';
  }>;
}

// ───────────────────────────── layout (design units for a 384 x 216 view) ─────────────────────────────

const DESIGN_W = 384;
const DESIGN_H = 216;
const MARGIN = 10; // extra pixels around the cached layer so G-shake never exposes an edge

const P = {
  left: { x: 28, y: 169, w: 63, h: 40 },
  swEmp: { x: 38, y: 178 },
  swRep: { x: 50, y: 178 },
  dialAlt: { x: 61, y: 180, r: 6 },
  dialSpd: { x: 80, y: 181, r: 10 },
  knobsL: [56, 66, 76, 86].map((x) => ({ x, y: 202, r: 2.5 })),
  lampWarn: { x: 126, y: 164, r: 2 },
  lampCaut: { x: 136, y: 164, r: 2 },
  radar: { x: 116, y: 171, w: 40, h: 41 },
  keypad: { x: 163, y: 160, w: 58, h: 35 },
  fader: { x: 215, y: 163, h: 29 },
  knobsC: [172, 184, 196, 208].map((x) => ({ x, y: 207, r: 2.5 })),
  lamps: [228, 238, 248, 258].map((x) => ({ x, y: 166, r: 2 })),
  mfd: { x: 229, y: 172, w: 39, h: 40 },
  dialGun: { x: 278, y: 181, r: 5 },
  dialMsl: { x: 278, y: 198, r: 5 },
  circuit: { x: 293, y: 169, w: 64, h: 40 },
  tri: { x: 349, y: 187 },
} as const;

const COL = {
  shell: '#0a0d13',
  shell2: '#141a23',
  edge: '#2a3240',
  hi: '#566176',
  panel: '#0e131b',
  bezel: '#1f2733',
  screw: '#7b8698',
  black: '#04060a',
  green: '#4ade80',
  greenDim: '#14532d',
  amber: '#fbbf24',
  amberDim: '#5b4310',
  red: '#ef4444',
  redDim: '#4a1414',
  cyan: '#5eead4',
  cyanDim: '#134e4a',
  hud: '#5dffa8',
} as const;

interface Layout {
  w: number;
  h: number;
  s: number;
  ox: number;
}

const rd = Math.round;
const u = (L: Layout, x: number): number => rd(L.ox + x * L.s);
const v = (L: Layout, y: number): number => rd(y * L.s);
const d = (L: Layout, n: number): number => Math.max(1, rd(n * L.s));

function layoutFor(w: number, h: number): Layout {
  const s = h / DESIGN_H;
  return { w, h, s, ox: (w - DESIGN_W * s) / 2 };
}

// ───────────────────────────── pixel helpers ─────────────────────────────

function rect(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, w: number, h: number, c: string): void {
  ctx.fillStyle = c;
  ctx.fillRect(u(L, x), v(L, y), d(L, w), d(L, h));
}

function frame(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, w: number, h: number, c: string): void {
  ctx.strokeStyle = c;
  ctx.lineWidth = 1;
  ctx.strokeRect(u(L, x) + 0.5, v(L, y) + 0.5, d(L, w) - 1, d(L, h) - 1);
}

/** Integer Bresenham line, crisp 1px. */
function pxLine(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, c: string): void {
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

function poly(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<readonly [number, number]>, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fill();
}

function disc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, c: string): void {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

function font(ctx: CanvasRenderingContext2D, L: Layout, size = 5): void {
  ctx.font = `bold ${Math.max(5, rd(size * L.s))}px monospace`;
}

// dial helpers: value 0..1 -> sweeps from 135deg to 405deg (bottom-left, clockwise, to bottom-right)
const dialAngle = (t: number): number => (0.75 + 1.5 * clamp(t, 0, 1)) * Math.PI;

function needle(ctx: CanvasRenderingContext2D, cx: number, cy: number, len: number, t: number, c: string): void {
  const a = dialAngle(t);
  pxLine(ctx, cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len, c);
}

function dialTicks(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, n: number, c: string): void {
  for (let i = 0; i <= n; i++) {
    const a = dialAngle(i / n);
    pxLine(ctx, cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2), cx + Math.cos(a) * r, cy + Math.sin(a) * r, c);
  }
}

// ───────────────────────────── STEP 1: static shell ─────────────────────────────

function mirror(x: number, side: 'L' | 'R'): number {
  return side === 'L' ? x : DESIGN_W - x;
}

function drawStrut(ctx: CanvasRenderingContext2D, L: Layout, side: 'L' | 'R'): void {
  const X = (x: number): number => u(L, mirror(x, side));
  const Y = (y: number): number => v(L, y);
  // canopy strut
  poly(ctx, [[X(6), Y(178)], [X(62), Y(2)], [X(84), Y(12)], [X(34), Y(178)]], COL.shell);
  poly(ctx, [[X(6), Y(178)], [X(62), Y(2)], [X(67), Y(4)], [X(13), Y(178)]], COL.shell2);
  pxLine(ctx, X(6), Y(178), X(62), Y(2), COL.hi);
  pxLine(ctx, X(34), Y(178), X(84), Y(12), COL.edge);
  // top bow toward the HUD housing
  poly(ctx, [[X(62), Y(2)], [X(132), Y(0)], [X(132), Y(15)], [X(84), Y(12)]], COL.shell);
  pxLine(ctx, X(84), Y(12), X(132), Y(15), COL.edge);
  pxLine(ctx, X(62), Y(2), X(132), Y(0), COL.hi);
  // bolts + hinge clamp
  for (const t of [0.22, 0.5, 0.78]) {
    const bx = X(6 + 56 * t) + d(L, 4) * (side === 'L' ? 1 : -1);
    const by = Y(178 - 176 * t);
    ctx.fillStyle = COL.black;
    ctx.fillRect(bx - 1, by - 1, 4, 4);
    ctx.fillStyle = COL.screw;
    ctx.fillRect(bx, by, 2, 2);
  }
  rect(ctx, L, side === 'L' ? 110 : 256, 5, 22, 11, COL.shell2);
  frame(ctx, L, side === 'L' ? 110 : 256, 5, 22, 11, COL.edge);
  // loose harness on the inner edge
  const wires: Array<[string, number]> = [[COL.redDim, 0], [COL.amberDim, 2]];
  for (const [c, off] of wires) {
    let px = X(40 + off);
    let py = Y(110);
    for (let i = 0; i < 26; i++) {
      const nx = X(40 + off) + rd(Math.sin(i * 0.5) * 2 * L.s) + (side === 'L' ? 1 : -1) * rd(i * 0.12);
      const ny = Y(110) + rd(i * 2.4 * L.s);
      pxLine(ctx, px, py, nx, ny, c);
      px = nx;
      py = ny;
    }
  }
}

function drawPanel(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, w: number, h: number): void {
  rect(ctx, L, x, y, w, h, COL.bezel);
  rect(ctx, L, x + 1, y + 1, w - 2, h - 2, COL.panel);
  frame(ctx, L, x, y, w, h, COL.edge);
  for (const [sx, sy] of [[x + 2, y + 2], [x + w - 3, y + 2], [x + 2, y + h - 3], [x + w - 3, y + h - 3]]) {
    ctx.fillStyle = COL.screw;
    ctx.fillRect(u(L, sx), v(L, sy), 1, 1);
  }
}

function drawStaticShell(ctx: CanvasRenderingContext2D, L: Layout): void {
  const { w, h } = L;

  // glass glare streaks
  poly(ctx, [[u(L, 40), v(L, 8)], [u(L, 62), v(L, 8)], [u(L, 40), v(L, 95)], [u(L, 20), v(L, 95)]], 'rgba(186, 230, 253, 0.07)');
  poly(ctx, [[u(L, 300), v(L, 20)], [u(L, 312), v(L, 20)], [u(L, 296), v(L, 70)], [u(L, 288), v(L, 70)]], 'rgba(186, 230, 253, 0.06)');

  drawStrut(ctx, L, 'L');
  drawStrut(ctx, L, 'R');

  // HUD housing (top centre)
  poly(
    ctx,
    [[u(L, 130), v(L, 0)], [u(L, 254), v(L, 0)], [u(L, 249), v(L, 36)], [u(L, 240), v(L, 42)], [u(L, 144), v(L, 42)], [u(L, 135), v(L, 36)]],
    COL.shell
  );
  pxLine(ctx, u(L, 135), v(L, 36), u(L, 144), v(L, 42), COL.hi);
  pxLine(ctx, u(L, 144), v(L, 42), u(L, 240), v(L, 42), COL.hi);
  pxLine(ctx, u(L, 240), v(L, 42), u(L, 249), v(L, 36), COL.hi);
  rect(ctx, L, 146, 4, 92, 31, COL.black);
  frame(ctx, L, 146, 4, 92, 31, COL.edge);

  // dashboard body
  const xl = -MARGIN;
  const xr = w + MARGIN;
  poly(
    ctx,
    [
      [xl, v(L, 176)], [u(L, 0), v(L, 173)], [u(L, 95), v(L, 168)], [u(L, 112), v(L, 157)],
      [u(L, 272), v(L, 157)], [u(L, 289), v(L, 168)], [u(L, 384), v(L, 173)], [xr, v(L, 176)],
      [xr, h + MARGIN], [xl, h + MARGIN],
    ],
    COL.shell
  );
  const lip: Array<[number, number]> = [
    [xl, v(L, 176)], [u(L, 0), v(L, 173)], [u(L, 95), v(L, 168)], [u(L, 112), v(L, 157)],
    [u(L, 272), v(L, 157)], [u(L, 289), v(L, 168)], [u(L, 384), v(L, 173)], [xr, v(L, 176)],
  ];
  for (let i = 0; i < lip.length - 1; i++) pxLine(ctx, lip[i][0], lip[i][1], lip[i + 1][0], lip[i + 1][1], COL.hi);

  // panels
  drawPanel(ctx, L, P.left.x, P.left.y, P.left.w, P.left.h);
  drawPanel(ctx, L, P.radar.x, P.radar.y, P.radar.w, P.radar.h);
  drawPanel(ctx, L, P.keypad.x, P.keypad.y, P.keypad.w, P.keypad.h);
  drawPanel(ctx, L, 164, 196, 58, 15);
  drawPanel(ctx, L, P.mfd.x, P.mfd.y, P.mfd.w, P.mfd.h);
  drawPanel(ctx, L, P.circuit.x, P.circuit.y, P.circuit.w, P.circuit.h);
  drawPanel(ctx, L, 270, 173, 17, 38);

  // vent grille between left panel and radar
  for (let i = 0; i < 6; i++) rect(ctx, L, 96, 172 + i * 2.5, 15, 1, COL.black);
  frame(ctx, L, 95, 170, 17, 17, COL.edge);

  // left panel: switch wells, dial faces, knob sockets + labels
  font(ctx, L, 4.5);
  ctx.fillStyle = COL.hi;
  ctx.textAlign = 'center';
  for (const sw of [P.swEmp, P.swRep]) {
    rect(ctx, L, sw.x - 4, sw.y - 6, 8, 12, COL.black);
    frame(ctx, L, sw.x - 4, sw.y - 6, 8, 12, COL.edge);
  }
  ctx.fillText('EMP', u(L, P.swEmp.x), v(L, 190));
  ctx.fillText('REP', u(L, P.swRep.x), v(L, 190));
  for (const g of [P.dialAlt, P.dialSpd]) {
    disc(ctx, u(L, g.x), v(L, g.y), d(L, g.r + 1.5), COL.edge);
    disc(ctx, u(L, g.x), v(L, g.y), d(L, g.r), COL.black);
    dialTicks(ctx, u(L, g.x), v(L, g.y), d(L, g.r), g === P.dialSpd ? 9 : 5, COL.hi);
  }
  ctx.fillText('ALT', u(L, P.dialAlt.x), v(L, 190));
  const knobLabelsL = ['T', 'B', 'G', 'H'];
  P.knobsL.forEach((k, i) => {
    disc(ctx, u(L, k.x), v(L, k.y), d(L, k.r + 1.5), COL.edge);
    disc(ctx, u(L, k.x), v(L, k.y), d(L, k.r), COL.shell2);
    dialTicks(ctx, u(L, k.x), v(L, k.y), d(L, k.r + 1.5), 4, COL.hi);
    ctx.fillText(knobLabelsL[i], u(L, k.x), v(L, 208));
  });

  // keypad button wells + fader slot
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      rect(ctx, L, 166 + c * 16, 163 + r * 11, 14, 8, COL.shell2);
      frame(ctx, L, 166 + c * 16, 163 + r * 11, 14, 8, COL.edge);
    }
  }
  rect(ctx, L, P.fader.x, P.fader.y, 3, P.fader.h, COL.black);
  frame(ctx, L, P.fader.x - 1, P.fader.y - 1, 5, P.fader.h + 2, COL.edge);

  // centre knob sockets + labels
  const knobLabelsC = ['PIT', 'ROL', 'HDG', 'ALT'];
  P.knobsC.forEach((k, i) => {
    disc(ctx, u(L, k.x), v(L, k.y), d(L, k.r + 1.5), COL.edge);
    disc(ctx, u(L, k.x), v(L, k.y), d(L, k.r), COL.shell2);
    ctx.fillStyle = COL.hi;
    ctx.fillText(knobLabelsC[i], u(L, k.x), v(L, 201.5));
  });

  // lamps housings
  for (const l of [P.lampWarn, P.lampCaut, ...P.lamps]) {
    disc(ctx, u(L, l.x), v(L, l.y), d(L, l.r + 1), COL.edge);
  }

  // MFD + dials + circuit panel frames
  rect(ctx, L, P.radar.x + 2, P.radar.y + 2, P.radar.w - 4, P.radar.h - 4, '#021008');
  for (const g of [P.dialGun, P.dialMsl]) {
    disc(ctx, u(L, g.x), v(L, g.y), d(L, g.r + 1.5), COL.edge);
    disc(ctx, u(L, g.x), v(L, g.y), d(L, g.r), COL.black);
    dialTicks(ctx, u(L, g.x), v(L, g.y), d(L, g.r), 4, COL.hi);
  }
  ctx.fillStyle = COL.hi;
  ctx.fillText('GUN', u(L, P.dialGun.x), v(L, 189));
  ctx.fillText('MSL', u(L, P.dialMsl.x), v(L, 206));
  rect(ctx, L, P.circuit.x + 3, P.circuit.y + 3, 46, 34, '#050a10');
  frame(ctx, L, P.circuit.x + 3, P.circuit.y + 3, 46, 34, COL.edge);
}

// ───────────────────────────── jet silhouette bitmap (STEP 5) ─────────────────────────────

const JET_BITMAP = [
  '....#....',
  '....#....',
  '...###...',
  '...###...',
  '..#####..',
  '#########',
  '#########',
  '..#####..',
  '...###...',
  '..#.#.#..',
  '.#..#..#.',
];

// circuit-board traces for the damage panel (design units, relative to panel). Lit by hull integrity.
const TRACES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[6, 8], [20, 8], [20, 14], [34, 14]],
  [[6, 16], [14, 16], [14, 26], [30, 26]],
  [[6, 30], [24, 30], [24, 22], [40, 22]],
  [[34, 6], [34, 14], [42, 14], [42, 28]],
  [[16, 6], [16, 12], [26, 12]],
  [[36, 32], [44, 32], [44, 22]],
];

// deterministic glass specks (normalised 0..1) for damage overlay
const SPECKS: ReadonlyArray<readonly [number, number]> = (() => {
  const out: Array<readonly [number, number]> = [];
  let seed = 90210;
  const next = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 80; i++) out.push([next(), next()] as const);
  return out;
})();

// ───────────────────────────── renderer ─────────────────────────────

export class CockpitRenderer {
  private staticCanvas: HTMLCanvasElement | null = null;
  private staticKey = '';
  private thermalSpriteRenderer: SpriteStackRenderer | null = null;

  private getThermalRenderer(): SpriteStackRenderer | null {
    if (this.thermalSpriteRenderer) return this.thermalSpriteRenderer;
    if (typeof document === 'undefined') return null;
    const atlas = createAircraftSpriteAtlas(THERMAL_PALETTE, 'thermal-v1');
    this.thermalSpriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);
    return this.thermalSpriteRenderer;
  }

  private getStatic(L: Layout): HTMLCanvasElement {
    const key = `${L.w}x${L.h}`;
    if (this.staticCanvas && this.staticKey === key) return this.staticCanvas;
    const cv = this.staticCanvas ?? document.createElement('canvas');
    cv.width = L.w + MARGIN * 2;
    cv.height = L.h + MARGIN * 2;
    const c = cv.getContext('2d');
    if (!c) throw new Error('Cockpit: 2D context unavailable.');
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, cv.width, cv.height);
    c.translate(MARGIN, MARGIN);
    drawStaticShell(c, L);
    this.staticCanvas = cv;
    this.staticKey = key;
    return cv;
  }

  render(ctx: CanvasRenderingContext2D, data: CockpitData): void {
    const L = layoutFor(ctx.canvas.width, ctx.canvas.height);
    const a = data.aircraft;
    const t = data.timeSec;
    const hullRatio = clamp(a.health / Math.max(1, data.maxHealth), 0, 1);
    const blink = Math.floor(t * 4) % 2 === 0;
    const fastBlink = Math.floor(t * 8) % 2 === 0;
    const missileAlert = data.incoming.count > 0;

    // frame + dashboard sway a little with G-forces
    const gx = rd(clamp(-a.roll * 6.5, -6, 6));
    const gy = rd(clamp(a.pitch * 7.2, -5, 5));

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(gx, gy);
    ctx.drawImage(this.getStatic(L), -MARGIN, -MARGIN);

    this.drawRadar(ctx, L, data, t);
    this.drawThermalView(ctx, L, data);
    this.drawLeftPanel(ctx, L, data, hullRatio, blink);
    this.drawCenterConsole(ctx, L, data, hullRatio, blink, fastBlink, missileAlert);
    this.drawRightSide(ctx, L, data, hullRatio, blink, fastBlink, missileAlert);
    ctx.restore();

    this.drawGlassDamage(ctx, L, hullRatio);
    this.drawHud(ctx, L, data, blink, fastBlink, missileAlert);
  }

  // ── STEP 2 ──
  private drawRadar(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData, t: number): void {
    const a = data.aircraft;
    const R = d(L, 17);
    const cx = u(L, P.radar.x + P.radar.w / 2);
    const cy = v(L, P.radar.y + P.radar.h / 2 + 1);
    const range = 1200;

    ctx.save();
    ctx.beginPath();
    ctx.rect(u(L, P.radar.x + 2), v(L, P.radar.y + 2), d(L, P.radar.w - 4), d(L, P.radar.h - 4));
    ctx.clip();

    // rings + cross hair
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.32)';
    ctx.lineWidth = 1;
    for (const k of [1, 0.66, 0.33]) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.round(R * k), 0, Math.PI * 2);
      ctx.stroke();
    }
    pxLine(ctx, cx - R, cy, cx + R, cy, 'rgba(74,222,128,0.22)');
    pxLine(ctx, cx, cy - R, cx, cy + R, 'rgba(74,222,128,0.22)');

    // sweep wedge (clockwise from up)
    const sweep = (t * 1.7) % (Math.PI * 2);
    for (let i = 0; i < 14; i++) {
      const ang = sweep - i * 0.045 - Math.PI / 2;
      ctx.strokeStyle = `rgba(74, 222, 128, ${(0.5 - i * 0.035).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
      ctx.stroke();
    }

    // north marker (heading-up scope): north is world +y
    const nAng = Math.atan2(-Math.sin(a.yaw), Math.cos(a.yaw));
    font(ctx, L, 4.5);
    ctx.fillStyle = COL.green;
    ctx.textAlign = 'center';
    ctx.fillText('N', cx + Math.sin(nAng) * (R - 3), cy - Math.cos(nAng) * (R - 3) + 2);

    // blips: bright when the sweep just passed, fading out afterwards
    const cosY = Math.cos(a.yaw);
    const sinY = Math.sin(a.yaw);
    for (const b of data.blips) {
      const rx = b.dx * cosY - b.dy * sinY;
      const ry = b.dx * sinY + b.dy * cosY;
      const dist = Math.hypot(rx, ry);
      const edge = dist > range;
      const k = edge ? 1 : dist / range;
      const px = rd(cx + (rx / Math.max(1, dist)) * R * k);
      const py = rd(cy - (ry / Math.max(1, dist)) * R * k);
      const theta = (Math.atan2(rx, ry) + Math.PI * 2) % (Math.PI * 2);
      const age = (sweep - theta + Math.PI * 2) % (Math.PI * 2);
      const fade = clamp(1 - age / (Math.PI * 2), 0.28, 1);
      if (b.kind === 'missile' && Math.floor(t * 10) % 2 === 0) continue;
      ctx.globalAlpha = edge ? fade * 0.55 : fade;
      if (b.kind === 'boss') {
        ctx.fillStyle = COL.amber;
        ctx.fillRect(px - 2, py - 2, 5, 5);
        ctx.fillStyle = Math.floor(t * 6) % 2 === 0 ? COL.red : '#fef08a';
        ctx.fillRect(px - 1, py - 1, 3, 3);
      } else if (b.kind === 'priority') {
        ctx.fillStyle = COL.amber;
        ctx.fillRect(px - 2, py - 2, 4, 4);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(px - 1, py - 1, 2, 2);
      } else {
        ctx.fillStyle =
          b.kind === 'missile' ? COL.amber : b.kind === 'ally' ? COL.cyan : b.kind === 'rival' ? '#fb923c' : COL.red;
        const sz = b.kind === 'missile' ? 1 : 2;
        ctx.fillRect(px - 1, py - 1, sz + (b.kind === 'enemy' ? 1 : 0), sz + (b.kind === 'enemy' ? 1 : 0));
      }
    }
    ctx.globalAlpha = 1;

    // own ship chevron
    ctx.fillStyle = '#d1fae5';
    ctx.fillRect(cx, cy - 2, 1, 4);
    ctx.fillRect(cx - 1, cy, 3, 1);
    ctx.restore();

    font(ctx, L, 4.5);
    ctx.fillStyle = COL.green;
    ctx.textAlign = 'left';
    ctx.fillText('RADAR', u(L, P.radar.x + 3), v(L, P.radar.y + 8));
    ctx.textAlign = 'right';
    ctx.fillText('1.2K', u(L, P.radar.x + P.radar.w - 3), v(L, P.radar.y + P.radar.h - 3));
  }

  // ── STEP 3 ──
  private drawLeftPanel(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData, hullRatio: number, blink: boolean): void {
    const a = data.aircraft;

    // EMP / REP toggle switches: lever up = ready, middle = cooling, down = not installed
    const toggles: Array<[{ x: number; y: number }, boolean, number]> = [
      [P.swEmp, data.empUnlocked, data.empCooldown],
      [P.swRep, data.repairUnlocked, data.repairCooldown],
    ];
    for (const [sw, unlocked, cd] of toggles) {
      const ready = unlocked && cd <= 0;
      const leverY = !unlocked ? sw.y + 3 : ready ? sw.y - 3 : sw.y;
      rect(ctx, L, sw.x - 1, Math.min(leverY, sw.y), 2, Math.abs(leverY - sw.y) + 2, '#94a3b8');
      rect(ctx, L, sw.x - 2, leverY - 1, 4, 3, !unlocked ? '#475569' : ready ? COL.green : COL.amber);
      const lampC = !unlocked ? COL.shell2 : ready ? COL.green : blink ? COL.amber : COL.amberDim;
      rect(ctx, L, sw.x - 1, sw.y - 9, 2, 2, lampC);
    }

    // altitude dial (needle) + airspeed dial
    const dA = P.dialAlt;
    needle(ctx, u(L, dA.x), v(L, dA.y), d(L, dA.r - 1), a.position.z / GAME_CONFIG.MAX_ALTITUDE, COL.amber);
    const dS = P.dialSpd;
    const spdT = a.speed / (GAME_CONFIG.BASE_MAX_SPEED * 1.6);
    needle(ctx, u(L, dS.x), v(L, dS.y), d(L, dS.r - 2), spdT, a.isBoosting ? COL.amber : '#e2e8f0');
    rect(ctx, L, dS.x - 0.5, dS.y - 0.5, 1, 1, COL.red);

    // rotary knobs: throttle, boost reserve, gun energy, hull
    const vals = [a.throttle, a.boost, data.cannonEnergy, hullRatio];
    const cols = [COL.green, COL.amber, data.cannonEnergy < 0.25 ? COL.red : COL.cyan, hullRatio < 0.3 ? COL.red : COL.green];
    P.knobsL.forEach((k, i) => needle(ctx, u(L, k.x), v(L, k.y), d(L, k.r), vals[i], cols[i]));
  }

  // ── STEP 4 ──
  private drawCenterConsole(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    data: CockpitData,
    hullRatio: number,
    blink: boolean,
    fastBlink: boolean,
    missileAlert: boolean
  ): void {
    const a = data.aircraft;
    const locked = data.lockProgress >= 1;
    const locking = data.lockProgress > 0.05 && !locked;
    const msgReady = data.missileCooldown <= 0;

    // master warn / caution lamps
    const warn = hullRatio < 0.25 || missileAlert;
    const caution = data.cannonOverheated || data.cannonEnergy < 0.25 || locking || !data.evadeReady;
    const lamp = (l: { x: number; y: number; r: number }, on: boolean, c: string, dim: string): void => {
      disc(ctx, u(L, l.x), v(L, l.y), d(L, l.r), on ? c : dim);
    };
    lamp(P.lampWarn, warn && fastBlink, COL.red, COL.redDim);
    lamp(P.lampCaut, caution, COL.amber, COL.amberDim);

    // 3x3 status keypad (each key lights with the system it represents)
    type Key = [string, string];
    const off: Key = [COL.shell, COL.shell];
    const keys: Key[] = [
      data.cannonOverheated ? (fastBlink ? [COL.red, COL.red] : off) : [COL.green, COL.green],
      !msgReady ? [COL.amber, COL.amberDim] : [COL.green, COL.green],
      locked ? (blink ? [COL.red, COL.red] : [COL.amber, COL.amber]) : locking ? [COL.amber, COL.amber] : off,
      data.empUnlocked ? (data.empCooldown <= 0 ? [COL.cyan, COL.cyan] : [COL.amberDim, COL.amberDim]) : off,
      data.repairUnlocked ? (data.repairCooldown <= 0 ? [COL.green, COL.green] : [COL.amberDim, COL.amberDim]) : off,
      data.incoming.inEvadeWindow ? (fastBlink ? [COL.red, COL.red] : off) : data.evadeReady ? [COL.green, COL.green] : [COL.amber, COL.amberDim],
      a.isBoosting ? [COL.amber, COL.amber] : off,
      hullRatio < 0.25 ? (blink ? [COL.red, COL.red] : off) : off,
      missileAlert ? (fastBlink ? [COL.red, COL.red] : off) : off,
    ];
    keys.forEach(([c], i) => {
      const col = i % 3;
      const row = Math.floor(i / 3);
      if (c !== COL.shell) rect(ctx, L, 169 + col * 16, 165 + row * 11, 8, 4, c);
    });

    // throttle fader
    const fy = P.fader.y + (1 - clamp(a.throttle, 0, 1)) * (P.fader.h - 5);
    rect(ctx, L, P.fader.x - 2, fy, 7, 5, '#94a3b8');
    rect(ctx, L, P.fader.x - 2, fy + 2, 7, 1, COL.black);

    // attitude knobs: pitch, roll, heading, altitude
    const hdg = (((a.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
    const vals = [0.5 + a.pitch / (GAME_CONFIG.MAX_PITCH * 2), 0.5 + a.roll / (GAME_CONFIG.MAX_BANK * 2), hdg, a.position.z / GAME_CONFIG.MAX_ALTITUDE];
    P.knobsC.forEach((k, i) => needle(ctx, u(L, k.x), v(L, k.y), d(L, k.r), vals[i], COL.green));
  }

  // ── STEP 5 ──
  private drawRightSide(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    data: CockpitData,
    hullRatio: number,
    blink: boolean,
    fastBlink: boolean,
    missileAlert: boolean
  ): void {
    const a = data.aircraft;

    // status lamps: SYS ok, BOOST, LOW ENERGY, MISSILE
    const lampOn: Array<[boolean, string, string]> = [
      [hullRatio > 0.15 || blink, COL.green, COL.greenDim],
      [a.isBoosting, COL.amber, COL.amberDim],
      [data.cannonOverheated ? fastBlink : data.cannonEnergy < 0.25, COL.amber, COL.amberDim],
      [missileAlert && fastBlink, COL.red, COL.redDim],
    ];
    P.lamps.forEach((l, i) => disc(ctx, u(L, l.x), v(L, l.y), d(L, l.r), lampOn[i][0] ? lampOn[i][1] : lampOn[i][2]));

    // systems MFD
    const mx = P.mfd.x;
    const my = P.mfd.y;
    const lsrRatio = clamp(data.cannonEnergy, 0, 1);
    const lsrCol = data.cannonOverheated ? (fastBlink ? COL.red : COL.redDim) : lsrRatio < 0.25 ? COL.amber : COL.cyan;
    font(ctx, L, 4.5);
    ctx.textAlign = 'left';
    ctx.fillStyle = COL.cyan;
    ctx.fillText(`LVL ${data.level} (${data.killsInLevel}/${data.killsRequired})`, u(L, mx + 3), v(L, my + 6.5));
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`HP ${Math.round(a.health)}`, u(L, mx + 3), v(L, my + 13));
    if (data.regenActive) {
      ctx.fillStyle = COL.cyan;
      ctx.fillText('RGN+', u(L, mx + 17), v(L, my + 13));
    } else if ((data.regenCooldown ?? 0) > 0.05) {
      ctx.fillStyle = '#64748b';
      ctx.fillText(`R${Math.ceil(data.regenCooldown!)}s`, u(L, mx + 18), v(L, my + 13));
    }
    rect(ctx, L, mx + 3, my + 14.5, 20, 2, '#1e293b');
    rect(ctx, L, mx + 3, my + 14.5, 20 * hullRatio, 2, hullRatio <= 0.25 ? COL.red : hullRatio <= 0.5 ? COL.amber : '#22c55e');
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`BST ${Math.round(a.boost * 100)}%`, u(L, mx + 3), v(L, my + 20.5));
    rect(ctx, L, mx + 3, my + 22, 20, 2, '#1e293b');
    rect(ctx, L, mx + 3, my + 22, 20 * clamp(a.boost, 0, 1), 2, COL.amber);
    ctx.fillStyle = data.cannonOverheated ? lsrCol : '#94a3b8';
    ctx.fillText(data.cannonOverheated ? 'LSR OVHT' : `LSR ${Math.round(lsrRatio * 100)}%`, u(L, mx + 3), v(L, my + 28));
    rect(ctx, L, mx + 3, my + 29.5, 20, 2, '#1e293b');
    rect(ctx, L, mx + 3, my + 29.5, 20 * lsrRatio, 2, lsrCol);
    const q = data.empUnlocked ? (data.empCooldown > 0 ? `Q:${Math.ceil(data.empCooldown)}` : 'Q:RDY') : 'Q:--';
    const e = data.repairUnlocked ? (data.repairCooldown > 0 ? `E:${Math.ceil(data.repairCooldown)}` : 'E:RDY') : 'E:--';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${q} ${e}`, u(L, mx + 3), v(L, my + 37));

    // own jet (hull coloured) + target jet (lights up while locking)
    const own = hullRatio <= 0.25 ? (blink ? COL.red : COL.redDim) : hullRatio <= 0.5 ? COL.amber : COL.cyan;
    this.drawJet(ctx, L, mx + 27, my + 5, own);
    const tgt = data.lockProgress >= 1 ? (blink ? COL.red : COL.amber) : data.lockProgress > 0.05 ? COL.amber : '#1e293b';
    this.drawJet(ctx, L, mx + 27, my + 20, tgt);

    // GUN energy + MSL reload dials
    const g = P.dialGun;
    needle(ctx, u(L, g.x), v(L, g.y), d(L, g.r - 1), data.cannonEnergy, data.cannonOverheated ? COL.red : COL.cyan);
    const m = P.dialMsl;
    const mslT = 1 - clamp(data.missileCooldown / 2.8, 0, 1);
    needle(ctx, u(L, m.x), v(L, m.y), d(L, m.r - 1), mslT, mslT >= 1 ? COL.green : COL.amber);

    // damage panel: traces dim and flicker as the hull is lost
    const cx0 = P.circuit.x;
    const cy0 = P.circuit.y;
    TRACES.forEach((tr, i) => {
      const alive = hullRatio > (i / TRACES.length) * 0.9;
      const flicker = !alive && hullRatio < 0.5 && Math.floor(data.timeSec * 6 + i) % 3 === 0;
      const c = alive ? (i % 2 === 0 ? '#38bdf8' : '#f97316') : flicker ? COL.red : '#1b2330';
      for (let k = 0; k < tr.length - 1; k++) {
        pxLine(ctx, u(L, cx0 + 3 + tr[k][0] * 0.95), v(L, cy0 + 3 + tr[k][1]), u(L, cx0 + 3 + tr[k + 1][0] * 0.95), v(L, cy0 + 3 + tr[k + 1][1]), c);
      }
    });

    // warning triangle: amber blink on damage/missile, solid red when critical
    const warnLevel = hullRatio < 0.25 ? 2 : hullRatio < 0.5 || missileAlert ? 1 : 0;
    const tx = u(L, P.tri.x);
    const ty = v(L, P.tri.y);
    const tc = warnLevel === 2 ? COL.red : warnLevel === 1 ? (blink ? COL.amber : COL.amberDim) : '#2a2410';
    poly(ctx, [[tx, ty - d(L, 7)], [tx + d(L, 7), ty + d(L, 5)], [tx - d(L, 7), ty + d(L, 5)]], tc);
    ctx.fillStyle = COL.black;
    ctx.fillRect(tx, ty - d(L, 3), Math.max(1, d(L, 1)), d(L, 5));
    ctx.fillRect(tx, ty + d(L, 3), Math.max(1, d(L, 1)), Math.max(1, d(L, 1)));
    if (data.regenActive && blink) {
      disc(ctx, u(L, P.circuit.x + P.circuit.w - 4), v(L, P.circuit.y + 4), Math.max(1.5, d(L, 1.5)), COL.cyan);
    }
  }

  private drawJet(ctx: CanvasRenderingContext2D, L: Layout, x: number, y: number, c: string): void {
    ctx.fillStyle = c;
    const px = Math.max(1, rd(L.s));
    const x0 = u(L, x);
    const y0 = v(L, y);
    for (let r = 0; r < JET_BITMAP.length; r++) {
      for (let col = 0; col < JET_BITMAP[r].length; col++) {
        if (JET_BITMAP[r][col] === '#') ctx.fillRect(x0 + col * px, y0 + r * px, px, px);
      }
    }
  }

  // ── STEP 6 ──
  private drawGlassDamage(ctx: CanvasRenderingContext2D, L: Layout, hullRatio: number): void {
    if (hullRatio >= 0.7) return;
    const n = Math.min(SPECKS.length, Math.floor(((0.7 - hullRatio) / 0.7) * SPECKS.length));
    ctx.fillStyle = 'rgba(16, 20, 26, 0.75)';
    const top = v(L, 14);
    const bottom = v(L, 150);
    for (let i = 0; i < n; i++) {
      const [sx, sy] = SPECKS[i];
      const px = rd(u(L, 60) + sx * (L.w - u(L, 60) * 2));
      const py = rd(top + sy * (bottom - top));
      ctx.fillRect(px, py, i % 5 === 0 ? 2 : 1, 1);
    }
  }

  private drawHud(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    data: CockpitData,
    blink: boolean,
    fastBlink: boolean,
    missileAlert: boolean
  ): void {
    const a = data.aircraft;
    const cx = rd(L.w / 2);
    const bx = u(L, 139);
    const by = v(L, 54);
    const bw = d(L, 107);
    const bh = d(L, 94);
    const cy = by + rd(bh * 0.52);

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // combiner glass
    ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

    const spd = Math.round(a.speed * 1.4);
    const alt = Math.round(a.position.z * 2.5);
    let hdg = Math.round(radToDeg(a.yaw)) % 360;
    if (hdg < 0) hdg += 360;

    font(ctx, L, 6);
    ctx.fillStyle = COL.hud;
    ctx.textAlign = 'center';
    ctx.fillText(`${String(hdg).padStart(3, '0')}°`, cx, by + v(L, 9));
    // heading tape ticks
    for (let i = -4; i <= 4; i++) {
      const tx = cx + i * d(L, 8) - rd(((hdg % 10) / 10) * d(L, 8));
      ctx.fillStyle = COL.hud;
      ctx.fillRect(tx, by + v(L, 12), 1, i % 2 === 0 ? 3 : 2);
    }

    // status read-outs: throttle / boost left
    font(ctx, L, 5);
    ctx.textAlign = 'left';
    ctx.fillStyle = COL.hud;
    ctx.fillText(`THR ${String(Math.round(a.throttle * 100)).padStart(3, '0')}`, bx + 3, by + v(L, 22));
    ctx.fillStyle = a.isBoosting ? COL.amber : COL.hud;
    ctx.fillText(`BST ${String(Math.round(a.boost * 100)).padStart(3, '0')}`, bx + 3, by + v(L, 29));

    // target lock caption
    const locked = data.lockProgress >= 1;
    if (locked || data.lockProgress > 0.05) {
      ctx.textAlign = 'center';
      ctx.fillStyle = locked ? (blink ? COL.red : COL.hud) : COL.amber;
      const label = locked ? 'TRG LOCK' : `LOCKING ${Math.round(data.lockProgress * 100)}%`;
      const tw = Math.ceil(ctx.measureText(label).width) + 6;
      ctx.strokeStyle = ctx.fillStyle;
      ctx.strokeRect(cx - rd(tw / 2) + 0.5, by + v(L, 33) + 0.5, tw, v(L, 9));
      ctx.fillText(label, cx, by + v(L, 40));
    }

    // speed / altitude boxes
    font(ctx, L, 6);
    ctx.fillStyle = COL.hud;
    ctx.textAlign = 'left';
    ctx.fillText(String(spd), bx + 3, cy + 2);
    ctx.textAlign = 'right';
    ctx.fillText(String(alt), bx + bw - 3, cy + 2);

    // pitch ladder (clipped to the glass, stays horizontal/static)
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx + 2, by + v(L, 44), bw - 4, bh - v(L, 46));
    ctx.clip();
    ctx.translate(cx, cy);
    const pitchPx = a.pitch * 56 * L.s;
    const step = d(L, 14);
    const hHalf = d(L, 28);
    const gHalf = d(L, 8);
    const pHalf = d(L, 16);
    ctx.strokeStyle = COL.hud;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-hHalf, pitchPx); ctx.lineTo(-gHalf, pitchPx);
    ctx.moveTo(gHalf, pitchPx); ctx.lineTo(hHalf, pitchPx);
    for (const k of [-2, -1, 1, 2]) {
      const y = pitchPx + k * step;
      ctx.moveTo(-pHalf, y); ctx.lineTo(-6, y);
      ctx.moveTo(6, y); ctx.lineTo(pHalf, y);
    }
    ctx.stroke();
    font(ctx, L, 4);
    ctx.fillStyle = COL.hud;
    for (const k of [-2, -1, 1, 2]) {
      ctx.textAlign = 'right';
      ctx.fillText(String(-k * 15), -pHalf - 2, pitchPx + k * step + 2);
    }
    // boresight (static, stays horizontal regardless of world roll)
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = COL.hud;
    ctx.lineWidth = Math.max(1, Math.round(L.s * 0.6));
    const armOut = d(L, 5);
    const armIn = d(L, 2);
    const upOut = d(L, 3);
    ctx.beginPath();
    ctx.moveTo(cx - armOut, cy); ctx.lineTo(cx - armIn, cy);
    ctx.moveTo(cx + armIn, cy); ctx.lineTo(cx + armOut, cy);
    ctx.moveTo(cx, cy - upOut); ctx.lineTo(cx, cy - 1);
    ctx.stroke();
    ctx.restore();

    // lock bracket on the target (shrinks as lock builds)
    if (data.lockTargetPosition && data.lockProgress > 0.05) {
      const vp = getProjectionViewport();
      const pr = projectPoint(data.lockTargetPosition, data.camera);
      if (pr.visible) {
        const p = clamp(data.lockProgress, 0, 1);
        const half = rd((5 + (1 - p) * 14) * L.s);
        const c = locked ? (blink ? COL.red : COL.amber) : COL.hud;
        const x = rd(pr.screenX * (L.w / Math.max(1, vp.width)));
        const y = rd(pr.screenY * (L.h / Math.max(1, vp.height)));
        const arm = Math.max(2, rd(half * 0.45));
        ctx.fillStyle = c;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          ctx.fillRect(x + sx * half - (sx > 0 ? arm - 1 : 0), y + sy * half, arm, 1);
          ctx.fillRect(x + sx * half, y + sy * half - (sy > 0 ? arm - 1 : 0), 1, arm);
        }
      }
    }

    // incoming missile / laser warnings
    if (data.laserWarning && fastBlink) {
      font(ctx, L, 6);
      ctx.textAlign = 'center';
      ctx.fillStyle = COL.red;
      ctx.fillText('LASER', cx, by + bh - v(L, 10));
    }
    if (missileAlert) {
      font(ctx, L, 6);
      ctx.textAlign = 'center';
      if (data.incoming.inEvadeWindow) {
        ctx.fillStyle = fastBlink ? COL.red : '#fef08a';
        ctx.fillText(data.evadeReady ? 'EVADE [X]' : 'ROLL RECHARGING', cx, by + bh - v(L, 3));
      } else if (blink) {
        ctx.fillStyle = COL.red;
        ctx.fillText('MISSILE', cx, by + bh - v(L, 3));
      }
    }
    ctx.restore();
  }

  private drawThermalView(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData): void {
    const vx = u(L, 147);
    const vy = v(L, 5);
    const vw = d(L, 90);
    const vh = d(L, 29);

    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, vy, vw, vh);
    ctx.clip();

    // Pure black thermal base
    ctx.fillStyle = '#030305';
    ctx.fillRect(vx, vy, vw, vh);

    // Subtle FLIR label
    font(ctx, L, 4);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
    ctx.textAlign = 'left';
    ctx.fillText('FLIR', vx + d(L, 2), vy + d(L, 6));

    // Render aircraft targets as 3D thermal-red sprites (no terrain/clouds/objects)
    const targets = data.thermalTargets;
    const spriteRenderer = this.getThermalRenderer();
    if (targets && targets.length > 0 && spriteRenderer) {
      const vp = getProjectionViewport();
      const vpW = Math.max(1, vp.width);
      const vpH = Math.max(1, vp.height);

      const projected: Array<{
        depth: number;
        tx: number;
        ty: number;
        scale: number;
        target: NonNullable<CockpitData['thermalTargets']>[number];
      }> = [];

      for (const target of targets) {
        const pr = projectPoint(target.position, data.camera);
        if (!pr.visible) continue;
        const nx = pr.screenX / vpW;
        const ny = pr.screenY / vpH;
        if (nx < -0.15 || nx > 1.15 || ny < -0.15 || ny > 1.15) continue;

        projected.push({
          depth: pr.depth,
          tx: vx + nx * vw,
          ty: vy + ny * vh,
          scale: clamp(pr.scale * (vw / vpW) * 1.8, 0.35, 3.2),
          target,
        });
      }

      projected.sort((a, b) => b.depth - a.depth);

      for (const item of projected) {
        const { target } = item;
        spriteRenderer.render(ctx, {
          screenX: item.tx,
          screenY: item.ty,
          scale: item.scale,
          relativeYaw: wrapAngle(target.yaw - data.camera.yaw),
          cameraPitch: data.camera.pitch,
          aircraftPitch: target.pitch,
          aircraftRoll: target.roll,
          cameraRoll: data.camera.roll,
          flameLevel: 1,
          flameTime: data.timeSec,
        });
      }
    }

    ctx.restore();
  }
}
