import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import type { EnemyAircraft } from '../entities/EnemyManager';
import { IronManRig, type IronManPose } from '../entities/IronManRig';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { createCarrierSpriteAtlas } from '../sprites/CarrierSprite';
import { CARRIER_GRID } from '../sprites/CarrierModel';
import { BOSS_DEFS, type BossId } from '../sim/boss/BossDefs';
import { BOSS_PALETTE } from '../sprites/SpritePalette';
import {
  BOSS_VISUALS,
  ENEMY_VISUALS,
  createBossEnemyAtlas,
  createEnemyAtlas,
} from '../sprites/EnemyModels';
import { ENEMY_AFFIXES } from '../sim/enemies/EnemyAffixes';
import type { EnemyKindId } from '../sim/enemies/EnemyKinds';
import type { CameraState, RenderableItem } from '../types';
import { wrapAngle } from '../utils/MathUtils';

type ShieldPoint = readonly [number, number];

function drawShieldFacet(
  ctx: CanvasRenderingContext2D,
  points: readonly ShieldPoint[],
  fill: string,
  snap: (value: number) => number
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(snap(points[0][0]), snap(points[0][1]));
  for (let i = 1; i < points.length; i++) ctx.lineTo(snap(points[i][0]), snap(points[i][1]));
  ctx.closePath();
  ctx.fill();
}

/** Faceted, translucent pixel shell sized from the Carrier's actual voxel footprint. */
function drawCarrierShield(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  radiusX: number,
  radiusY: number
): void {
  const q = (v: number): number => Math.round(v / 2) * 2;
  const p = (x: number, y: number): ShieldPoint => [centerX + x * radiusX, centerY + y * radiusY];
  const outline = [
    p(0, -1), p(0.42, -0.88), p(0.78, -0.72), p(1, -0.28), p(1, 0.24),
    p(0.74, 0.72), p(0.28, 0.94), p(0, 1), p(-0.28, 0.94), p(-0.74, 0.72),
    p(-1, 0.24), p(-1, -0.28), p(-0.78, -0.72), p(-0.42, -0.88),
  ];

  ctx.save();
  drawShieldFacet(ctx, outline, 'rgba(14, 165, 233, 0.12)', q);
  drawShieldFacet(ctx, [p(-0.78, -0.72), p(-0.42, -0.88), p(0, -1), p(0, 0.03), p(-0.48, -0.16)], 'rgba(125, 211, 252, 0.18)', q);
  drawShieldFacet(ctx, [p(0, -1), p(0.42, -0.88), p(0.78, -0.72), p(0.48, -0.16), p(0, 0.03)], 'rgba(56, 189, 248, 0.16)', q);
  drawShieldFacet(ctx, [p(-1, -0.28), p(-0.78, -0.72), p(-0.48, -0.16), p(-0.62, 0.72), p(-1, 0.24)], 'rgba(2, 132, 199, 0.17)', q);
  drawShieldFacet(ctx, [p(0.78, -0.72), p(1, -0.28), p(1, 0.24), p(0.74, 0.72), p(0.48, -0.16)], 'rgba(14, 116, 178, 0.2)', q);
  drawShieldFacet(ctx, [p(-0.62, 0.72), p(-0.48, -0.16), p(0, 0.03), p(0, 1), p(-0.28, 0.94)], 'rgba(56, 189, 248, 0.1)', q);
  drawShieldFacet(ctx, [p(0.48, -0.16), p(0.74, 0.72), p(0.28, 0.94), p(0, 1), p(0, 0.03)], 'rgba(7, 89, 133, 0.18)', q);

  // Sparse square glints give the shell a voxel surface without drawing a continuous outline.
  const pixels: readonly [number, number, number, string][] = [
    [-0.58, -0.5, 4, 'rgba(186, 230, 253, 0.55)'],
    [-0.2, -0.66, 3, 'rgba(125, 211, 252, 0.48)'],
    [0.28, -0.56, 4, 'rgba(186, 230, 253, 0.42)'],
    [0.68, -0.28, 3, 'rgba(56, 189, 248, 0.52)'],
    [-0.78, 0.14, 3, 'rgba(125, 211, 252, 0.42)'],
    [0.78, 0.38, 4, 'rgba(125, 211, 252, 0.45)'],
    [-0.42, 0.58, 3, 'rgba(56, 189, 248, 0.42)'],
    [0.22, 0.68, 4, 'rgba(186, 230, 253, 0.4)'],
  ];
  for (const [x, y, size, color] of pixels) {
    ctx.fillStyle = color;
    ctx.fillRect(q(centerX + x * radiusX), q(centerY + y * radiusY), size, size);
  }
  ctx.restore();
}

/** Draws enemy aircraft from sim data. Holds the sprite atlases (needs a DOM canvas). */
export class EnemyView {
  private fallbackBossRenderer: SpriteStackRenderer | null = null;
  private readonly ironManRig = new IronManRig();
  private lastIronManPulse = 0;
  private lastIronManVolley = 0;
  private lastIronManTime = -1;
  private readonly kindRenderers = new Map<EnemyKindId, SpriteStackRenderer>();
  private readonly bossRenderers = new Map<BossId, SpriteStackRenderer>();
  private carrierRenderer: SpriteStackRenderer | null = null;

  private getCarrierRenderer(): SpriteStackRenderer {
    if (!this.carrierRenderer) {
      const atlas = createCarrierSpriteAtlas();
      this.carrierRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack, { bufSize: 512 });
    }
    return this.carrierRenderer;
  }

  /** Lazily builds one bespoke atlas per kind (like the carrier), never at startup. */
  private getKindRenderer(kind: EnemyKindId): SpriteStackRenderer {
    let renderer = this.kindRenderers.get(kind);
    if (!renderer) {
      const def = ENEMY_VISUALS[kind];
      const atlas = createEnemyAtlas(kind);
      renderer = new SpriteStackRenderer(atlas.canvas, atlas.stack, {
        bufSize: def.bufSize,
        flames: def.flames,
      });
      this.kindRenderers.set(kind, renderer);
    }
    return renderer;
  }

  private getBossRenderer(bossId: BossId | undefined): SpriteStackRenderer {
    if (bossId === 'bulwark' || bossId === 'specter') {
      let renderer = this.bossRenderers.get(bossId);
      if (!renderer) {
        const def = BOSS_VISUALS[bossId]!;
        const atlas = createBossEnemyAtlas(bossId)!;
        renderer = new SpriteStackRenderer(atlas.canvas, atlas.stack, {
          bufSize: def.bufSize,
          flames: def.flames,
        });
        this.bossRenderers.set(bossId, renderer);
      }
      return renderer;
    }
    if (!this.fallbackBossRenderer) {
      const bossAtlas = createAircraftSpriteAtlas(BOSS_PALETTE, 'enemy-boss-v1');
      this.fallbackBossRenderer = new SpriteStackRenderer(bossAtlas.canvas, bossAtlas.stack);
    }
    return this.fallbackBossRenderer;
  }

  getSpriteRenderer(): SpriteStackRenderer {
    return this.getKindRenderer('interceptor');
  }

  collectRenderables(
    enemies: readonly EnemyAircraft[],
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    timeSec = 0,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;

      const proj = projectPoint(e.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 18) continue;
      }

      const relativeYaw = wrapAngle(e.yaw - camera.yaw);
      const isCarrier = Boolean(e.isBoss && e.bossId === 'carrier');
      const scaleMul = e.renderScaleMul ?? (isCarrier ? BOSS_DEFS.carrier.scale : 1.0);
      const renderScale = isCarrier ? Math.min(proj.scale * scaleMul, 12) : proj.scale * scaleMul;
      const isIronMan = Boolean(e.isBoss && e.bossId === 'final');
      if (isIronMan) {
        const dt =
          this.lastIronManTime < 0
            ? 1 / 60
            : Math.max(0.001, Math.min(0.1, timeSec - this.lastIronManTime));
        this.lastIronManTime = timeSec;
        const bp = e.bossPose;
        const entering = e.entranceT !== undefined && e.entranceT < 1;
        const pose: IronManPose = entering
          ? e.entranceT! < 0.55
            ? 'hero_descent'
            : 'aim_dual'
          : (bp?.unibeamTimer ?? 0) > 0
            ? 'unibeam_charge'
            : (bp?.missilePodTimer ?? 0) > 0
              ? 'missile_volley'
              : (bp?.aimTimer ?? 0) > 0
                ? 'aim_dual'
                : e.speed > 170
                  ? 'boost_chase'
                  : 'cruise';
        this.ironManRig.setPose(pose);
        if ((bp?.firePulseSeq ?? 0) > this.lastIronManPulse) {
          this.lastIronManPulse = bp?.firePulseSeq ?? 0;
          this.ironManRig.pulseFire();
        }
        if ((bp?.volleySeq ?? 0) > this.lastIronManVolley) {
          this.lastIronManVolley = bp?.volleySeq ?? 0;
          this.ironManRig.fireVolley();
        }
        const armor = Math.min(2, Math.max(0, (bp?.phase ?? 1) - 1)) as 0 | 1 | 2;
        this.ironManRig.update(dt, {
          aimPitch: bp?.aimPitch ?? 0,
          armor,
          joints:
            bp?.shPitchL !== undefined && bp?.shPitchR !== undefined
              ? {
                  left: { pitch: bp.shPitchL, abduct: bp.shAbductL ?? 0, elbow: bp.elbowL ?? 0 },
                  right: { pitch: bp.shPitchR, abduct: bp.shAbductR ?? 0, elbow: bp.elbowR ?? 0 },
                }
              : undefined,
        });
      }
      const renderer = isCarrier
        ? this.getCarrierRenderer()
        : e.isBoss
        ? this.getBossRenderer(e.bossId)
        : this.getKindRenderer(e.kind ?? 'interceptor');
      const flameLevel = isCarrier
        ? 0
        : e.bossId === 'bulwark' || e.bossId === 'specter'
        ? (BOSS_VISUALS[e.bossId]?.flameLevel ?? 1)
        : e.kind
        ? ENEMY_VISUALS[e.kind].flameLevel
        : 1;
      const maxHp = e.maxHealth ?? 100;
      const telegraph = (e.telegraphTimer ?? 0) > 0;

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          if (isIronMan) {
            this.ironManRig.render(ctx, {
              screenX: proj.screenX,
              screenY: proj.screenY,
              scale: renderScale,
              relativeYaw,
              cameraPitch: camera.pitch,
              cameraRoll: camera.roll,
              pitch: e.pitch,
              roll: e.roll,
              timeSec,
            });
          } else {
            renderer.render(ctx, {
              screenX: proj.screenX,
              screenY: proj.screenY,
              scale: renderScale,
              relativeYaw,
              cameraPitch: camera.pitch,
              aircraftPitch: e.pitch,
              aircraftRoll: e.roll,
              cameraRoll: camera.roll,
              flameLevel,
              flameTime: timeSec + i * 0.37,
            });
          }
          if (isCarrier && e.protectedByEscort) {
            const pixelsPerVoxel = (renderScale * 32) / CARRIER_GRID.W;
            const spanPx = CARRIER_GRID.SPAN * pixelsPerVoxel;
            const lengthPx = CARRIER_GRID.LEN * pixelsPerVoxel;
            const yawCos = Math.abs(Math.cos(relativeYaw));
            const yawSin = Math.abs(Math.sin(relativeYaw));
            const projectedWidth = spanPx * yawCos + lengthPx * yawSin;
            const projectedDepth = spanPx * yawSin + lengthPx * yawCos;
            const radiusX = Math.max(6, Math.max(spanPx, projectedWidth) * 0.58);
            const radiusY = Math.max(6, projectedDepth * 0.55, spanPx * 0.42);
            drawCarrierShield(ctx, proj.screenX, proj.screenY, radiusX, radiusY);
          } else if (e.kind === 'warder' && (e.shield ?? 0) > 0) {
            const radiusX = Math.max(9, 14 * renderScale);
            const radiusY = Math.max(6, 9 * renderScale);
            ctx.save();
            ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
            ctx.beginPath();
            ctx.ellipse(proj.screenX, proj.screenY, radiusX, radiusY, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          if (telegraph) {
            ctx.save();
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(proj.screenX, proj.screenY, Math.max(4, 9 * renderScale), 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          const hp = e.health ?? maxHp;
          const shield = e.shield ?? 0;
          const maxShield = e.maxShield ?? 0;
          if ((hp > 0 && hp < maxHp) || (shield > 0 && maxShield > 0)) {
            const barW = Math.max(12, Math.min(34, Math.round(24 * renderScale)));
            const barH = Math.max(2, Math.round(3 * Math.min(1.4, Math.max(0.7, renderScale))));
            const barX = Math.round(proj.screenX - barW / 2);
            const barY = Math.round(proj.screenY - Math.max(10, 18 * renderScale) - barH);
            if (hp > 0 && hp < maxHp) {
              const ratio = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
              ctx.fillStyle = 'rgba(10, 14, 20, 0.85)';
              ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
              ctx.fillStyle = ratio > 0.5 ? '#4ade80' : ratio > 0.25 ? '#facc15' : '#ef4444';
              ctx.fillRect(barX, barY, Math.max(1, Math.round(barW * ratio)), barH);
            }
            if (shield > 0 && maxShield > 0) {
              const sRatio = Math.max(0, Math.min(1, shield / maxShield));
              const sY = barY - barH - 2;
              ctx.fillStyle = 'rgba(10, 14, 20, 0.85)';
              ctx.fillRect(barX - 1, sY - 1, barW + 2, barH + 2);
              ctx.fillStyle = '#38bdf8';
              ctx.fillRect(barX, sY, Math.max(1, Math.round(barW * sRatio)), barH);
            }
          }
          // Elite affix chevron: drawn even at full hull so the mutation reads at spawn.
          if (e.affix) {
            const s = Math.max(1, Math.min(2, Math.round(renderScale)));
            const cx = Math.round(proj.screenX);
            const cy = Math.round(proj.screenY - Math.max(16, 22 * renderScale));
            ctx.save();
            ctx.fillStyle = ENEMY_AFFIXES[e.affix].color;
            const px = (dx: number, dy: number): void => {
              ctx.fillRect(cx + dx * s, cy + dy * s, s, s);
            };
            px(-2, 0); px(-1, 0); px(1, 0); px(2, 0);
            px(-1, 1); px(1, 1);
            px(0, 2);
            ctx.restore();
          }
        },
      });
    }
  }
}
