import { getProjectionViewport, projectPoint } from '../../engine/Projection';
import { SpriteStackRenderer } from '../../engine/SpriteStack';
import { createAircraftSpriteAtlas } from '../../sprites/AircraftSprite';
import { THERMAL_PALETTE } from '../../sprites/SpritePalette';
import { clamp, radToDeg, wrapAngle } from '../../utils/MathUtils';
import type { CockpitData, CockpitMechHand } from './CockpitRenderer';
import {
  DESIGN_W,
  MARGIN,
  d,
  disc,
  font,
  layoutFor,
  poly,
  pxLine,
  rd,
  rect,
  u,
  v,
  type Layout,
} from './cockpitPixels';

/**
 * Mech visor overlay, drawn procedurally in internal-resolution pixels.
 *
 * Where the jet cockpit is a bubble canopy over a physical dashboard, the
 * mech view is the inside of a helmet: an armored brow and chin guard with
 * cheek plates framing a mostly open viewport. Palette and the split
 * yellow-green/cyan visor line come straight from the Mech Trooper model
 * (src/sprites/MechTrooperSprite.ts) so the frame reads as the same suit.
 *
 *  STEP 1  static shell (brow, cheek guards, chin guard, pauldron caps) -> cached offscreen
 *  STEP 2  corner sensor displays: thermal window (top-left), radar scope (top-right)
 *  STEP 3  per-hand pods (bottom corners): aim progress / cooldown per missile hand
 *  STEP 4  centre systems strip: hull, boost, cannon energy bars
 *  STEP 5  centre HUD: heading tape, speed/altitude, pitch ladder, lock brackets, warnings
 */

const MCOL = {
  shell: '#17191d',
  shell2: '#2d3036',
  plate: '#4a4e55',
  plateL: '#6a6f78',
  black: '#04060a',
  green: '#3db31b',
  greenL: '#66dc3c',
  greenD: '#237511',
  visT: '#e6f58c',
  visB: '#72e8f6',
  amber: '#fbbf24',
  amberDim: '#5b4310',
  red: '#ef4444',
  redDim: '#4a1414',
  hud: '#e6f58c',
} as const;

// Corner displays and pods (design units, 384 x 216).
const THERMAL = { x: 40, y: 26, w: 62, h: 21 } as const;
const RADAR_C = { x: 320, y: 40, r: 13 } as const;
const POD_L = { x: 8, y: 154, w: 78, h: 34 } as const;
const POD_R = { x: 298, y: 154, w: 78, h: 34 } as const;
const SYS = { x: 140, y: 160, w: 104, h: 28 } as const;

/** How a hand pod should present one hand: actively aiming, resting, or ready. */
export type MechHandPodState = 'aiming' | 'cooldown' | 'ready';

export function mechHandPodState(hand: CockpitMechHand): MechHandPodState {
  if (hand.aim > 0.02) return 'aiming';
  if (hand.cooldown > 0.05) return 'cooldown';
  return 'ready';
}

// Deterministic visor specks for the hull-damage overlay (normalised 0..1).
const SPECKS: ReadonlyArray<readonly [number, number]> = (() => {
  const out: Array<readonly [number, number]> = [];
  let seed = 777001;
  const next = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 70; i++) out.push([next(), next()] as const);
  return out;
})();

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number): void {
  ctx.fillStyle = 'rgba(4, 6, 10, 0.85)';
  ctx.fillText(s, x + 1, y + 1);
  ctx.fillStyle = MCOL.hud;
  ctx.fillText(s, x, y);
}

/** Shadowed text in a caller-chosen colour, for labels floating over bright sky. */
function shadowText(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, color: string): void {
  ctx.fillStyle = 'rgba(4, 6, 10, 0.85)';
  ctx.fillText(s, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

// ───────────────────────────── STEP 1: static shell ─────────────────────────────

function drawCheek(ctx: CanvasRenderingContext2D, L: Layout, side: 'L' | 'R'): void {
  const X = (x: number): number => u(L, side === 'L' ? x : DESIGN_W - x);
  const Y = (y: number): number => v(L, y);
  // cheek plate tapering from the brow down to the chin guard
  poly(ctx, [[X(-MARGIN / L.s), Y(16)], [X(30), Y(24)], [X(34), Y(92)], [X(26), Y(192)], [X(-MARGIN / L.s), Y(198)]], MCOL.shell);
  poly(ctx, [[X(-MARGIN / L.s), Y(16)], [X(30), Y(24)], [X(32), Y(92)], [X(-MARGIN / L.s), Y(96)]], MCOL.shell2);
  pxLine(ctx, X(30), Y(24), X(34), Y(92), MCOL.plateL);
  pxLine(ctx, X(34), Y(92), X(26), Y(192), MCOL.plate);
  // ear disc: dark ring with a bright hub screw
  disc(ctx, X(15), Y(64), d(L, 6), MCOL.shell2);
  disc(ctx, X(15), Y(64), d(L, 4), MCOL.black);
  ctx.fillStyle = MCOL.plateL;
  ctx.fillRect(X(15) - 1, Y(64) - 1, 2, 2);
  // vent slits low on the cheek
  for (let i = 0; i < 3; i++) {
    rect(ctx, L, side === 'L' ? 8 : DESIGN_W - 22, 104 + i * 7, 14, 2, MCOL.black);
    rect(ctx, L, side === 'L' ? 8 : DESIGN_W - 22, 103 + i * 7, 14, 1, MCOL.plate);
  }
}

function drawStaticShell(ctx: CanvasRenderingContext2D, L: Layout): void {
  const { w, h } = L;

  // visor glass glare streaks (kept faint so the viewport stays open)
  poly(ctx, [[u(L, 44), v(L, 24)], [u(L, 64), v(L, 24)], [u(L, 44), v(L, 96)], [u(L, 26), v(L, 96)]], 'rgba(186, 230, 253, 0.07)');
  poly(ctx, [[u(L, 306), v(L, 30)], [u(L, 316), v(L, 30)], [u(L, 302), v(L, 76)], [u(L, 294), v(L, 76)]], 'rgba(186, 230, 253, 0.06)');

  // brow armor across the top, dipping at the centre over the heading tape
  const xl = -MARGIN;
  const xr = w + MARGIN;
  poly(
    ctx,
    [
      [xl, -MARGIN],
      [xr, -MARGIN],
      [xr, v(L, 12)],
      [u(L, 300), v(L, 20)],
      [u(L, 238), v(L, 13)],
      [u(L, 146), v(L, 13)],
      [u(L, 84), v(L, 20)],
      [xl, v(L, 12)],
    ],
    MCOL.shell
  );
  const browEdge: Array<readonly [number, number]> = [
    [xr, v(L, 12)],
    [u(L, 300), v(L, 20)],
    [u(L, 238), v(L, 13)],
    [u(L, 146), v(L, 13)],
    [u(L, 84), v(L, 20)],
    [xl, v(L, 12)],
  ];
  for (let i = 0; i < browEdge.length - 1; i++) {
    pxLine(ctx, browEdge[i][0], browEdge[i][1], browEdge[i + 1][0], browEdge[i + 1][1], MCOL.plateL);
  }
  // forehead plate stripe + chevron, echoing the helmet's green crest plate
  rect(ctx, L, 188, 1, 8, 9, MCOL.greenD);
  rect(ctx, L, 191, 1, 2, 9, MCOL.green);
  poly(ctx, [[u(L, 186), v(L, 13)], [u(L, 198), v(L, 13)], [u(L, 192), v(L, 19)]], MCOL.green);
  // split visor glow line just under the brow: yellow-green over cyan, like the lens
  rect(ctx, L, 84, 21, 216, 1, MCOL.visT);
  rect(ctx, L, 84, 22.6, 216, 1, MCOL.visB);

  drawCheek(ctx, L, 'L');
  drawCheek(ctx, L, 'R');

  // chin guard across the bottom with a shallow centre peak
  poly(
    ctx,
    [
      [xl, v(L, 196)],
      [u(L, 90), v(L, 190)],
      [u(L, 170), v(L, 197)],
      [u(L, 192), v(L, 200)],
      [u(L, 214), v(L, 197)],
      [u(L, 294), v(L, 190)],
      [xr, v(L, 196)],
      [xr, h + MARGIN],
      [xl, h + MARGIN],
    ],
    MCOL.shell
  );
  const chinEdge: Array<readonly [number, number]> = [
    [xl, v(L, 196)],
    [u(L, 90), v(L, 190)],
    [u(L, 170), v(L, 197)],
    [u(L, 192), v(L, 200)],
    [u(L, 214), v(L, 197)],
    [u(L, 294), v(L, 190)],
    [xr, v(L, 196)],
  ];
  for (let i = 0; i < chinEdge.length - 1; i++) {
    pxLine(ctx, chinEdge[i][0], chinEdge[i][1], chinEdge[i + 1][0], chinEdge[i + 1][1], MCOL.plate);
  }
  // cyan lower visor line along the chin edge, completing the split-lens motif
  rect(ctx, L, 90, 194, 204, 1, MCOL.visB);

  // pauldron caps peeking in at the bottom corners over the chin guard
  for (const side of ['L', 'R'] as const) {
    const m = (x: number): number => (side === 'L' ? x : DESIGN_W - x);
    poly(
      ctx,
      [
        [u(L, m(-2)), v(L, 216)],
        [u(L, m(62)), v(L, 216)],
        [u(L, m(50)), v(L, 199)],
        [u(L, m(8)), v(L, 201)],
      ],
      MCOL.plate
    );
    pxLine(ctx, u(L, m(8)), v(L, 201), u(L, m(50)), v(L, 199), MCOL.plateL);
    rect(ctx, L, side === 'L' ? 14 : DESIGN_W - 38, 207, 24, 3, MCOL.greenD);
  }
}

// ───────────────────────────── renderer ─────────────────────────────

export class MechCockpitRenderer {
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
    if (!c) throw new Error('MechCockpit: 2D context unavailable.');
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

    // frame sways a little with G-forces, same feel as the jet cockpit
    const gx = rd(clamp(-a.roll * 6.5, -6, 6));
    const gy = rd(clamp(a.pitch * 7.2, -5, 5));

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(gx, gy);
    ctx.drawImage(this.getStatic(L), -MARGIN, -MARGIN);

    this.drawThermal(ctx, L, data);
    this.drawRadar(ctx, L, data, t);
    this.drawCornerLabels(ctx, L, data, blink, missileAlert);
    this.drawHandPod(ctx, L, 'L', data, blink);
    this.drawHandPod(ctx, L, 'R', data, blink);
    this.drawSystems(ctx, L, data, hullRatio);
    ctx.restore();

    this.drawVisorDamage(ctx, L, hullRatio);
    this.drawHud(ctx, L, data, blink, fastBlink, missileAlert);
  }

  // ── STEP 2: thermal window, top-left ──
  private drawThermal(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData): void {
    const vx = u(L, THERMAL.x);
    const vy = v(L, THERMAL.y);
    const vw = d(L, THERMAL.w);
    const vh = d(L, THERMAL.h);

    ctx.save();
    ctx.beginPath();
    ctx.rect(vx, vy, vw, vh);
    ctx.clip();
    ctx.fillStyle = '#030305';
    ctx.fillRect(vx, vy, vw, vh);
    font(ctx, L, 4);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
    ctx.textAlign = 'left';
    ctx.fillText('FLIR', vx + d(L, 2), vy + d(L, 6));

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
      projected.sort((x, y) => y.depth - x.depth);
      for (const item of projected) {
        spriteRenderer.render(ctx, {
          screenX: item.tx,
          screenY: item.ty,
          scale: item.scale,
          relativeYaw: wrapAngle(item.target.yaw - data.camera.yaw),
          cameraPitch: data.camera.pitch,
          aircraftPitch: item.target.pitch,
          aircraftRoll: item.target.roll,
          cameraRoll: data.camera.roll,
          flameLevel: 1,
          flameTime: data.timeSec,
        });
      }
    }
    ctx.restore();

    ctx.strokeStyle = MCOL.plate;
    ctx.lineWidth = 1;
    ctx.strokeRect(vx + 0.5, vy + 0.5, vw - 1, vh - 1);
  }

  // ── STEP 2: radar scope, top-right ──
  private drawRadar(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData, t: number): void {
    const a = data.aircraft;
    const cx = u(L, RADAR_C.x);
    const cy = v(L, RADAR_C.y);
    const R = d(L, RADAR_C.r);
    const range = 1200;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#021008';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.32)';
    ctx.lineWidth = 1;
    for (const k of [1, 0.66, 0.33]) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.round(R * k), 0, Math.PI * 2);
      ctx.stroke();
    }
    pxLine(ctx, cx - R, cy, cx + R, cy, 'rgba(74,222,128,0.22)');
    pxLine(ctx, cx, cy - R, cx, cy + R, 'rgba(74,222,128,0.22)');

    const sweep = (t * 1.7) % (Math.PI * 2);
    for (let i = 0; i < 14; i++) {
      const ang = sweep - i * 0.045 - Math.PI / 2;
      ctx.strokeStyle = `rgba(74, 222, 128, ${(0.5 - i * 0.035).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R);
      ctx.stroke();
    }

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
      ctx.fillStyle =
        b.kind === 'missile' ? MCOL.amber : b.kind === 'ally' ? MCOL.visB : b.kind === 'boss' || b.kind === 'priority' ? MCOL.amber : MCOL.red;
      const sz = b.kind === 'missile' ? 1 : 2;
      ctx.fillRect(px - 1, py - 1, sz + (b.kind === 'enemy' || b.kind === 'boss' ? 1 : 0), sz);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#d1fae5';
    ctx.fillRect(cx, cy - 2, 1, 4);
    ctx.fillRect(cx - 1, cy, 3, 1);
    ctx.restore();

    ctx.strokeStyle = MCOL.plate;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    font(ctx, L, 4);
    ctx.fillStyle = MCOL.greenL;
    ctx.textAlign = 'center';
    ctx.fillText('SCAN', cx, cy + R + d(L, 7));
  }

  // Level + abilities under the thermal window; warning lamps live on the brow ends.
  private drawCornerLabels(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    data: CockpitData,
    blink: boolean,
    missileAlert: boolean
  ): void {
    font(ctx, L, 4.5);
    ctx.textAlign = 'left';
    shadowText(ctx, `LVL ${data.level} (${data.killsInLevel}/${data.killsRequired})`, u(L, 40), v(L, 56), MCOL.greenL);
    const q = data.empUnlocked ? (data.empCooldown > 0 ? `Q:${Math.ceil(data.empCooldown)}` : 'Q:RDY') : 'Q:--';
    const e = data.repairUnlocked ? (data.repairCooldown > 0 ? `E:${Math.ceil(data.repairCooldown)}` : 'E:RDY') : 'E:--';
    shadowText(ctx, `${q} ${e}`, u(L, 40), v(L, 63), MCOL.visB);

    disc(ctx, u(L, 128), v(L, 10), d(L, 2.5), missileAlert && blink ? MCOL.red : MCOL.redDim);
    disc(ctx, u(L, 256), v(L, 10), d(L, 2.5), data.laserWarning && blink ? MCOL.red : MCOL.redDim);
  }

  // ── STEP 3: per-hand pods ──
  private drawHandPod(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    side: 'L' | 'R',
    data: CockpitData,
    blink: boolean
  ): void {
    const pod = side === 'L' ? POD_L : POD_R;
    const hand = data.mechHands?.[side === 'L' ? 'left' : 'right'];
    const state: MechHandPodState = hand ? mechHandPodState(hand) : 'ready';

    rect(ctx, L, pod.x, pod.y, pod.w, pod.h, MCOL.shell2);
    ctx.strokeStyle = MCOL.plate;
    ctx.lineWidth = 1;
    ctx.strokeRect(u(L, pod.x) + 0.5, v(L, pod.y) + 0.5, d(L, pod.w) - 1, d(L, pod.h) - 1);
    // corner screws
    ctx.fillStyle = MCOL.plateL;
    for (const [sx, sy] of [
      [pod.x + 2, pod.y + 2],
      [pod.x + pod.w - 3, pod.y + 2],
      [pod.x + 2, pod.y + pod.h - 3],
      [pod.x + pod.w - 3, pod.y + pod.h - 3],
    ] as const) {
      ctx.fillRect(u(L, sx), v(L, sy), 1, 1);
    }

    font(ctx, L, 5);
    ctx.textAlign = 'left';
    ctx.fillStyle = state === 'aiming' ? MCOL.greenL : state === 'cooldown' ? MCOL.amber : MCOL.visB;
    ctx.fillText(side === 'L' ? 'L HAND' : 'R HAND', u(L, pod.x + 5), v(L, pod.y + 8));

    // segmented bar: aim fills green, cooldown drains amber, ready shows a dim outline
    const cells = 12;
    const cellW = 5.4;
    const barX = pod.x + 5;
    const barY = pod.y + 14;
    const filled = hand
      ? state === 'aiming'
        ? clamp(hand.aim, 0, 1)
        : state === 'cooldown'
          ? clamp(1 - hand.cooldown / 2, 0, 1)
          : 0
      : 0;
    for (let i = 0; i < cells; i++) {
      const on = i / cells < filled;
      const c =
        state === 'aiming'
          ? on
            ? MCOL.greenL
            : MCOL.greenD
          : state === 'cooldown'
            ? on
              ? blink
                ? MCOL.amber
                : MCOL.amberDim
              : '#0e131b'
            : i === 0
              ? MCOL.visB
              : '#0e131b';
      rect(ctx, L, barX + i * (cellW + 0.8), barY, cellW, 9, c);
    }

    font(ctx, L, 4.5);
    ctx.textAlign = 'right';
    const status =
      !hand || state === 'ready' ? 'RDY' : state === 'aiming' ? `${Math.round(hand.aim * 100)}%` : `${hand.cooldown.toFixed(1)}s`;
    ctx.fillStyle = state === 'aiming' ? MCOL.greenL : state === 'cooldown' ? MCOL.amber : MCOL.visB;
    ctx.fillText(status, u(L, pod.x + pod.w - 5), v(L, pod.y + 8));
  }

  // ── STEP 4: centre systems strip ──
  private drawSystems(ctx: CanvasRenderingContext2D, L: Layout, data: CockpitData, hullRatio: number): void {
    const a = data.aircraft;
    rect(ctx, L, SYS.x, SYS.y, SYS.w, SYS.h, MCOL.shell2);
    ctx.strokeStyle = MCOL.plate;
    ctx.lineWidth = 1;
    ctx.strokeRect(u(L, SYS.x) + 0.5, v(L, SYS.y) + 0.5, d(L, SYS.w) - 1, d(L, SYS.h) - 1);

    const rows: Array<[string, number, string]> = [
      ['HP', hullRatio, hullRatio <= 0.25 ? MCOL.red : hullRatio <= 0.5 ? MCOL.amber : MCOL.greenL],
      ['BST', clamp(a.boost, 0, 1), a.isBoosting ? MCOL.amber : MCOL.greenL],
      [
        'EN',
        clamp(data.cannonEnergy, 0, 1),
        data.cannonOverheated ? MCOL.red : data.cannonEnergy < 0.25 ? MCOL.amber : MCOL.visB,
      ],
    ];
    rows.forEach(([label, ratio, color], i) => {
      const y = SYS.y + 4 + i * 8.5;
      font(ctx, L, 4.5);
      ctx.fillStyle = MCOL.plateL;
      ctx.textAlign = 'left';
      ctx.fillText(label, u(L, SYS.x + 4), v(L, y + 4));
      rect(ctx, L, SYS.x + 20, y, 76, 4, '#0e131b');
      rect(ctx, L, SYS.x + 20, y, 76 * clamp(ratio, 0, 1), 4, color);
      if (i === 0 && data.regenActive) {
        ctx.fillStyle = MCOL.visB;
        ctx.fillText('RGN+', u(L, SYS.x + SYS.w - 4), v(L, y + 4));
      }
    });
  }

  // Hull damage reads as scratched/cracked visor glass, denser as the hull fails.
  private drawVisorDamage(ctx: CanvasRenderingContext2D, L: Layout, hullRatio: number): void {
    if (hullRatio >= 0.7) return;
    const n = Math.min(SPECKS.length, Math.floor(((0.7 - hullRatio) / 0.7) * SPECKS.length));
    ctx.fillStyle = 'rgba(10, 13, 18, 0.8)';
    const top = v(L, 26);
    const bottom = v(L, 190);
    for (let i = 0; i < n; i++) {
      const [sx, sy] = SPECKS[i];
      const px = rd(u(L, 40) + sx * (L.w - u(L, 40) * 2));
      const py = rd(top + sy * (bottom - top));
      ctx.fillRect(px, py, i % 5 === 0 ? 2 : 1, 1);
      if (i % 7 === 0) ctx.fillRect(px, py + 1, 1, 2);
    }
  }

  // ── STEP 5: centre HUD (no combiner box; the visor itself is the frame) ──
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

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    const spd = Math.round(a.speed * 1.4);
    const alt = Math.round(a.position.z * 2.5);
    let hdg = Math.round(radToDeg(a.yaw)) % 360;
    if (hdg < 0) hdg += 360;

    font(ctx, L, 6);
    ctx.textAlign = 'center';
    text(ctx, `${String(hdg).padStart(3, '0')}°`, cx, v(L, 36));
    for (let i = -4; i <= 4; i++) {
      const tx = cx + i * d(L, 8) - rd(((hdg % 10) / 10) * d(L, 8));
      ctx.fillStyle = MCOL.hud;
      ctx.fillRect(tx, v(L, 39), 1, i % 2 === 0 ? 3 : 2);
    }

    font(ctx, L, 5);
    ctx.textAlign = 'left';
    text(ctx, `THR ${String(Math.round(a.throttle * 100)).padStart(3, '0')}`, u(L, 120), v(L, 52));
    ctx.fillStyle = a.isBoosting ? MCOL.amber : MCOL.hud;
    ctx.fillText(`BST ${String(Math.round(a.boost * 100)).padStart(3, '0')}`, u(L, 120), v(L, 59));

    const locked = data.lockProgress >= 1;
    if (locked || data.lockProgress > 0.05) {
      font(ctx, L, 5);
      ctx.textAlign = 'center';
      const label = locked ? 'TRG LOCK' : `LOCKING ${Math.round(data.lockProgress * 100)}%`;
      ctx.fillStyle = locked ? (blink ? MCOL.red : MCOL.hud) : MCOL.amber;
      ctx.fillText(label, cx, v(L, 52));
    }
    const lock2 = data.lock2Progress ?? 0;
    if (lock2 > 0.05) {
      font(ctx, L, 4.5);
      ctx.textAlign = 'center';
      const label2 = lock2 >= 1 ? 'LOCK 2 READY' : `LOCK 2 ${Math.round(lock2 * 100)}%`;
      ctx.fillStyle = MCOL.visB;
      ctx.fillText(label2, cx, v(L, 60));
    }

    // speed / altitude readouts flanking the boresight
    font(ctx, L, 7);
    ctx.textAlign = 'left';
    text(ctx, String(spd), u(L, 108), v(L, 116));
    ctx.textAlign = 'right';
    text(ctx, String(alt), u(L, 276), v(L, 116));

    // pitch ladder, clipped to a band around the centre of the viewport
    const cy = v(L, 108);
    ctx.save();
    ctx.beginPath();
    ctx.rect(u(L, 96), v(L, 66), d(L, 192), d(L, 84));
    ctx.clip();
    ctx.translate(cx, cy);
    const pitchPx = a.pitch * 56 * L.s;
    const step = d(L, 14);
    const hHalf = d(L, 28);
    const gHalf = d(L, 8);
    const pHalf = d(L, 16);
    ctx.strokeStyle = MCOL.hud;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-hHalf, pitchPx);
    ctx.lineTo(-gHalf, pitchPx);
    ctx.moveTo(gHalf, pitchPx);
    ctx.lineTo(hHalf, pitchPx);
    for (const k of [-2, -1, 1, 2]) {
      const y = pitchPx + k * step;
      ctx.moveTo(-pHalf, y);
      ctx.lineTo(-6, y);
      ctx.moveTo(6, y);
      ctx.lineTo(pHalf, y);
    }
    ctx.stroke();
    font(ctx, L, 4);
    ctx.fillStyle = MCOL.hud;
    ctx.textAlign = 'right';
    for (const k of [-2, -1, 1, 2]) {
      ctx.fillText(String(-k * 15), -pHalf - 2, pitchPx + k * step + 2);
    }
    ctx.restore();

    // boresight, static in the visor regardless of world roll
    ctx.save();
    ctx.strokeStyle = MCOL.hud;
    ctx.lineWidth = Math.max(1, Math.round(L.s * 0.6));
    const armOut = d(L, 5);
    const armIn = d(L, 2);
    const upOut = d(L, 3);
    ctx.beginPath();
    ctx.moveTo(cx - armOut, cy);
    ctx.lineTo(cx - armIn, cy);
    ctx.moveTo(cx + armIn, cy);
    ctx.lineTo(cx + armOut, cy);
    ctx.moveTo(cx, cy - upOut);
    ctx.lineTo(cx, cy - 1);
    ctx.stroke();
    ctx.restore();

    this.drawLockBracket(ctx, L, data, data.lockTargetPosition, data.lockProgress, locked ? MCOL.red : MCOL.visT);
    this.drawLockBracket(ctx, L, data, data.lock2TargetPosition ?? null, data.lock2Progress ?? 0, MCOL.visB);

    if (data.laserWarning && fastBlink) {
      font(ctx, L, 6);
      ctx.textAlign = 'center';
      ctx.fillStyle = MCOL.red;
      ctx.fillText('LASER', cx, v(L, 150));
    }
    if (missileAlert) {
      font(ctx, L, 6);
      ctx.textAlign = 'center';
      if (data.incoming.inEvadeWindow) {
        ctx.fillStyle = fastBlink ? MCOL.red : '#fef08a';
        ctx.fillText(data.evadeReady ? 'EVADE [X]' : 'ROLL RECHARGING', cx, v(L, 142));
      } else if (blink) {
        ctx.fillStyle = MCOL.red;
        ctx.fillText('MISSILE', cx, v(L, 142));
      }
    }
    ctx.restore();
  }

  private drawLockBracket(
    ctx: CanvasRenderingContext2D,
    L: Layout,
    data: CockpitData,
    targetPosition: CockpitData['lockTargetPosition'],
    progress: number,
    color: string
  ): void {
    if (!targetPosition || progress <= 0.05) return;
    const vp = getProjectionViewport();
    const pr = projectPoint(targetPosition, data.camera);
    if (!pr.visible) return;
    const p = clamp(progress, 0, 1);
    const half = rd((5 + (1 - p) * 14) * L.s);
    const x = rd(pr.screenX * (L.w / Math.max(1, vp.width)));
    const y = rd(pr.screenY * (L.h / Math.max(1, vp.height)));
    const arm = Math.max(2, rd(half * 0.45));
    ctx.fillStyle = color;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      ctx.fillRect(x + sx * half - (sx > 0 ? arm - 1 : 0), y + sy * half, arm, 1);
      ctx.fillRect(x + sx * half, y + sy * half - (sy > 0 ? arm - 1 : 0), 1, arm);
    }
  }
}
