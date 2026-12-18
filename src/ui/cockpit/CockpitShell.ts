import type { IncomingMissileStatus } from '../../entities/MissileSystem';
import type { CharacterId } from '../../sim/PlayerSim';
import type { AircraftState, CameraState, Vector3 } from '../../types';
import { clamp } from '../../utils/MathUtils';
import {
  DESIGN_W,
  MARGIN,
  d,
  disc,
  font,
  frame,
  poly,
  pxLine,
  rd,
  rect,
  u,
  v,
  type Layout,
} from './cockpitPixels';

export interface CockpitRadarBlip {
  dx: number;
  dy: number;
  kind: 'enemy' | 'missile' | 'ally' | 'rival' | 'priority' | 'boss';
}

/** Per-hand aim/cooldown for the mech's missile hands, mirrored in the visor corners. */
export interface CockpitMechHand {
  /** Aim progress 0..1 toward launch (0 = idle). */
  aim: number;
  /** Seconds until this hand can aim again. */
  cooldown: number;
}

export interface CockpitData {
  /** Which character is flying; selects the jet cockpit or the mech visor overlay. */
  character?: CharacterId;
  /** Per-hand status, present only for the mech. */
  mechHands?: { left: CockpitMechHand; right: CockpitMechHand };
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
  /** Second lock slot (mech dual lock); progress 0..1, absent for the jet. */
  lock2Progress?: number;
  lock2TargetPosition?: Vector3 | null;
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

// Jet cockpit layout (design units for a 384 x 216 view; pixel helpers live in cockpitPixels).
export const P = {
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

export const COL = {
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

// Pixel helpers (rect/frame/pxLine/poly/disc/font/layoutFor) are shared with the mech visor.

// dial helpers: value 0..1 -> sweeps from 135deg to 405deg (bottom-left, clockwise, to bottom-right)
const dialAngle = (t: number): number => (0.75 + 1.5 * clamp(t, 0, 1)) * Math.PI;

export function needle(ctx: CanvasRenderingContext2D, cx: number, cy: number, len: number, t: number, c: string): void {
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

export function drawStaticShell(ctx: CanvasRenderingContext2D, L: Layout): void {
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
