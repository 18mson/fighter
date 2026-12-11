import { projectPoint } from '../engine/Projection';
import { armChain, bodyVecToWorld, SHOULDER_POS } from './IronManKinematics';
import {
  MechTrooperModel,
  MECH_HULL_SCALE,
  MECH_POSES,
  aimPitchViaBelly,
  blendPoseDef,
} from '../sprites/MechTrooperModel';
import type { AircraftState, CameraState, RenderableItem, Vector3 } from '../types';
import type { PlayerSim } from '../sim/PlayerSim';
import { clamp, wrapAngle } from '../utils/MathUtils';

const TRAIL_MAX = 26;
const TRAIL_LIFE = 0.55;
const TRAIL_INTERVAL = 0.022;

interface TrailPoint {
  pos: Vector3;
  age: number;
}

/**
 * Draws a player whose chosen character is the Mech Trooper. Same flight state,
 * weapons and camera as the jet; only the hull differs, in the flying pose with
 * hand/foot/back thrusters lit. (The jet's ground shadow is skipped: no
 * matching silhouette. Its wingtip contrails are replaced by wind trails
 * streaming off the mech's fists, fed by the same FK the model draws.)
 */
export class MechPlayerRenderer {
  private readonly model = new MechTrooperModel();
  /** Per-player boost blend (0 = cruise pose, 1 = full fly pose), smoothed over time. */
  private readonly boostBlendByState = new WeakMap<AircraftState, { blend: number; lastTimeSec: number }>();
  /** Per-player arm-aim weights, smoothed toward aiming/not-aiming per hand. */
  private readonly aimWeightByState = new WeakMap<
    AircraftState,
    { left: number; right: number; lastTimeSec: number }
  >();
  /** Per-player fist wind trails (world-space points, newest last). */
  private readonly trailByState = new WeakMap<
    AircraftState,
    { left: TrailPoint[]; right: TrailPoint[]; timer: number; lastTimeSec: number }
  >();

  collectRenderables(
    state: AircraftState,
    camera: CameraState,
    cameraMode: 'chase' | 'overhead',
    timeSec: number,
    out: RenderableItem[],
    width: number,
    height: number,
    depthBuffer?: Float32Array,
    tintFilter?: string,
    mechArms?: PlayerSim['weapons']['mechArms']
  ): void {
    const proj = projectPoint(state.position, camera, { width, height });
    if (!proj.visible) return;
    if (depthBuffer) {
      const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
      const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
      if (proj.depth > depthBuffer[py * width + px] + 18) return;
    }
    const relativeYaw = wrapAngle(state.yaw - camera.yaw);
    const renderScale = proj.scale * (cameraMode === 'chase' ? 1.04 : 0.96) * MECH_HULL_SCALE;
    const { pitch, roll } = state;
    // Cruise pose by default; boosting blends to the prone fly pose (which is
    // also what lights the hand thrusters, since cruise has hand flame 0).
    let boostEntry = this.boostBlendByState.get(state);
    if (!boostEntry) {
      boostEntry = { blend: 0, lastTimeSec: timeSec };
      this.boostBlendByState.set(state, boostEntry);
    }
    const boostDt = clamp(timeSec - boostEntry.lastTimeSec, 0, 0.1);
    boostEntry.lastTimeSec = timeSec;
    const boostTarget = state.isBoosting ? 1 : 0;
    boostEntry.blend += (boostTarget - boostEntry.blend) * (1 - Math.exp(-boostDt * 6));
    const boostBlend = boostEntry.blend;
    // Arm aim weights ease toward the sim's aiming state per hand.
    let aimEntry = this.aimWeightByState.get(state);
    if (!aimEntry) {
      aimEntry = { left: 0, right: 0, lastTimeSec: timeSec };
      this.aimWeightByState.set(state, aimEntry);
    }
    const aimDt = clamp(timeSec - aimEntry.lastTimeSec, 0, 0.1);
    aimEntry.lastTimeSec = timeSec;
    const aimEase = 1 - Math.exp(-aimDt * 7);
    const armAim = mechArms
      ? {
          left: {
            joints: mechArms.left.joints,
            weight: (aimEntry.left += ((mechArms.left.targetId >= 0 ? 1 : 0) - aimEntry.left) * aimEase),
          },
          right: {
            joints: mechArms.right.joints,
            weight: (aimEntry.right += ((mechArms.right.targetId >= 0 ? 1 : 0) - aimEntry.right) * aimEase),
          },
        }
      : undefined;
    // Wind trails off the fists, mirroring the jet's wingtip contrails: same
    // sample interval/life and 1px ribbon, emitted from the aimed/posed hand
    // positions (FK replicated from the pose blend + aim blend above).
    {
      let trail = this.trailByState.get(state);
      if (!trail) {
        trail = { left: [], right: [], timer: 0, lastTimeSec: timeSec };
        this.trailByState.set(state, trail);
      }
      const trailDt = clamp(timeSec - trail.lastTimeSec, 0, 0.1);
      trail.lastTimeSec = timeSec;
      for (const key of ['left', 'right'] as const) {
        const pts = trail[key];
        for (const p of pts) p.age += trailDt;
        while (pts.length > 0 && pts[0].age >= TRAIL_LIFE) pts.shift();
      }
      trail.timer += trailDt;
      if (trail.timer >= TRAIL_INTERVAL && state.speed >= 95) {
        trail.timer = 0;
        const limbT = clamp(boostBlend * 1.45, 0, 1);
        const posed = blendPoseDef(MECH_POSES.cruise, MECH_POSES.fly, limbT);
        const pitchC = clamp((boostBlend - 0.35) / 0.65, 0, 1);
        const pitchS = pitchC * pitchC * (3 - 2 * pitchC);
        const bodyPitch =
          MECH_POSES.cruise.bodyPitch + (MECH_POSES.fly.bodyPitch - MECH_POSES.cruise.bodyPitch) * pitchS;
        for (const side of [-1, 1] as const) {
          const aimSide = armAim?.[side < 0 ? 'left' : 'right'];
          const armPitch = aimSide
            ? posed.armPitch + (aimPitchViaBelly(posed.armPitch, aimSide.joints.pitch) - posed.armPitch) * aimSide.weight
            : posed.armPitch;
          const armAbduct = aimSide
            ? posed.armAbduct + (aimSide.joints.abduct - posed.armAbduct) * aimSide.weight
            : posed.armAbduct;
          const armElbow = aimSide
            ? posed.armElbow + (aimSide.joints.elbow - posed.armElbow) * aimSide.weight
            : posed.armElbow;
          const shoulder = { x: side * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
          const hand = armChain(shoulder, side, armPitch, armAbduct, armElbow).hand;
          const off = bodyVecToWorld(hand, state.yaw, state.pitch + bodyPitch, roll);
          // FK returns voxel units; the mech hull runs 0.5 world units per
          // voxel, so unscaled offsets emit the trail ~2x too far from the fist.
          const VOX = 0.5;
          const pts = side < 0 ? trail.left : trail.right;
          // Emit slightly outboard/behind the fist so the trail reads as air
          // streaming off the arm's side, not exhaust coming out of the hand.
          const drift = bodyVecToWorld(
            { x: side * 1.6, f: -1.2, z: -0.4 },
            state.yaw,
            state.pitch + bodyPitch,
            roll
          );
          pts.push({
            pos: {
              x: state.position.x + off.x * VOX + drift.x,
              y: state.position.y + off.y * VOX + drift.y,
              z: state.position.z + off.z * VOX + drift.z,
            },
            age: 0,
          });
          if (pts.length > TRAIL_MAX) pts.shift();
        }
      }
      const drawTrail = (pts: TrailPoint[]): void => {
        if (pts.length < 2) return;
        const screen: { x: number; y: number; d: number; u: number }[] = [];
        for (let i = pts.length - 1; i >= 0; i--) {
          const p = projectPoint(pts[i].pos, camera, { width, height });
          if (!p.visible) continue;
          if (depthBuffer) {
            const tx = Math.min(width - 1, Math.max(0, Math.round(p.screenX)));
            const ty = Math.min(height - 1, Math.max(0, Math.round(p.screenY)));
            if (p.depth > depthBuffer[ty * width + tx] + 12) continue;
          }
          screen.push({ x: p.screenX, y: p.screenY, d: p.depth, u: pts[i].age / TRAIL_LIFE });
        }
        if (screen.length < 2) return;
        out.push({
          depth: screen[0].d + 1.2,
          draw: (ctx) => {
            for (let k = 0; k < screen.length - 1; k++) {
              const a = screen[k];
              const b = screen[k + 1];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const steps = Math.min(32, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
              ctx.fillStyle = a.u < 0.45 ? '#ffffff' : '#dbeafe';
              for (let s = 0; s <= steps; s++) {
                if (a.u > 0.6 && ((s + k) & 1) === 1) continue;
                const t = s / steps;
                ctx.fillRect(Math.round(a.x + dx * t), Math.round(a.y + dy * t), 1, 1);
              }
            }
          },
        });
      };
      drawTrail(trail.left);
      drawTrail(trail.right);
    }
    out.push({
      depth: proj.depth,
      draw: (ctx) => {
        if (tintFilter) {
          ctx.save();
          ctx.filter = tintFilter;
        }
        this.model.render(ctx, {
          screenX: proj.screenX,
          screenY: proj.screenY,
          scale: renderScale,
          relativeYaw,
          cameraPitch: camera.pitch,
          cameraRoll: camera.roll,
          pitch,
          roll,
          pose: 'cruise',
          // Staged boost transition: limbs sweep back first (limbT leads), the
          // body dive follows behind it (pitchT lags).
          poseBlend: {
            to: 'fly',
            t: clamp(boostBlend * 1.45, 0, 1),
            pitchT: clamp((boostBlend - 0.35) / 0.65, 0, 1),
          },
          armAim,
          timeSec,
        });
        if (tintFilter) ctx.restore();
      },
    });
  }
}
