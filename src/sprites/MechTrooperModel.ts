import { armChain, legChain, HIP_POS, SHOULDER_POS, type ArmJointAngles, type LimbVec } from '../entities/IronManKinematics';
import { SpriteStackRenderer, spriteElevation, type SpriteStackRenderParams } from '../engine/SpriteStack';
import type { GeneratedSpriteAtlas } from './AircraftSprite';
import {
  createMechBodyAtlas,
  createMechFlameAtlas,
  createMechForearmAtlas,
  createMechShinAtlas,
  createMechThighAtlas,
  createMechUpperArmAtlas,
  MECH_JOINTS,
} from './MechTrooperSprite';

/**
 * Assembles the Mech Trooper parts into one drawable figure.
 *
 * Deliberately gameplay-free: it only knows static poses so the model can be
 * inspected (see MechPreview). The playable character will add a rig on top
 * (pose blending, aiming, input) the same way IronManRig does for the boss.
 */

export type MechPose = 'stand' | 'hover' | 'cruise' | 'fly';

interface PoseDef {
  /** Body pitch about X: 0 = belly-down flight, ~PI/2 = upright. */
  bodyPitch: number;
  armPitch: number;
  armAbduct: number;
  armElbow: number;
  hipPitch: number;
  hipAbduct: number;
  knee: number;
  hand: number;
  foot: number;
  back: number;
}

/**
 * Playable-hull scale relative to the jet at the same projected scale. 1.0 makes
 * the mech roughly jet-sized: its ~55-voxel fly length on a 64-wide atlas
 * (0.5 units/voxel) matches the jet's ~38 voxels on a 48-wide atlas (0.667/voxel).
 * The old 1.5 (borrowed from the boss hull) made the player mech read ~60% too long.
 */
export const MECH_HULL_SCALE = 1.0;

export const MECH_POSES: Readonly<Record<MechPose, PoseDef>> = {
  stand: { bodyPitch: 1.5, armPitch: 3.0, armAbduct: 0.2, armElbow: 0.3, hipPitch: 0.03, hipAbduct: 0.04, knee: 0.03, hand: 0, foot: 0, back: 0 },
  hover: { bodyPitch: 1.35, armPitch: 3.0, armAbduct: 0.3, armElbow: 0.4, hipPitch: 0.3, hipAbduct: 0.12, knee: 0.45, hand: 0.5, foot: 0.8, back: 0.3 },
  // Normal flight pose (reference: humanoid hero flight): arms hang bent at
  // the sides with fists by the hips, legs trail back with a slight knee bend,
  // head raised ~20 degrees above the leg line (feet lower than the head,
  // never the other way around). Hand thrusters stay dark here.
  cruise: { bodyPitch: 0.35, armPitch: 3.65, armAbduct: 0.55, armElbow: 1.15, hipPitch: 0.15, hipAbduct: 0.22, knee: 0.18, hand: 0, foot: 0.8, back: 0.3 },
  // Boost pose: arms sweep straight back along the body and the rig levels
  // toward prone for the dive; every thruster (hands included) lit. The head
  // stays slightly above the leg line, just not as raised as in cruise.
  fly: { bodyPitch: 0.12, armPitch: Math.PI - 0.1, armAbduct: 0.06, armElbow: 0.08, hipPitch: 0, hipAbduct: 0.03, knee: 0.03, hand: 1, foot: 0.7, back: 1 },
};

export interface MechDrawParams {
  screenX: number;
  screenY: number;
  scale: number;
  /** Yaw relative to the camera (0 = seen from behind). */
  relativeYaw: number;
  cameraPitch: number;
  cameraRoll?: number;
  /** Extra body pitch / roll on top of the pose (flight dynamics). */
  pitch?: number;
  roll?: number;
  pose: MechPose;
  /**
   * Blend from `pose` toward this pose; `t` is smoothstepped here (0 = pose, 1 = to).
   * `pitchT`, when given, drives only the body pitch so limbs can sweep first
   * and the body dive follows (boost transition).
   */
  poseBlend?: { to: MechPose; t: number; pitchT?: number };
  /** Flame strength multipliers (0-1.2) applied on top of the pose flames. */
  flames?: { hand?: number; foot?: number; back?: number };
  /**
   * Sim-solved aim joints per arm, blended from the pose joints by `weight`
   * (0 = pose limbs, 1 = fully aimed). Omit for idle arms.
   */
  armAim?: {
    left?: { joints: ArmJointAngles; weight: number };
    right?: { joints: ArmJointAngles; weight: number };
  };
  timeSec: number;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/** Field-wise lerp between two poses with a smoothstepped alpha. Pure, so tests can pin it. */
export function blendPoseDef(from: PoseDef, to: PoseDef, t: number): PoseDef {
  const c = clamp01(t);
  if (c <= 0) return { ...from };
  if (c >= 1) return { ...to };
  const s = c * c * (3 - 2 * c);
  const mix = (a: number, b: number): number => a + (b - a) * s;
  return {
    bodyPitch: mix(from.bodyPitch, to.bodyPitch),
    armPitch: mix(from.armPitch, to.armPitch),
    armAbduct: mix(from.armAbduct, to.armAbduct),
    armElbow: mix(from.armElbow, to.armElbow),
    hipPitch: mix(from.hipPitch, to.hipPitch),
    hipAbduct: mix(from.hipAbduct, to.hipAbduct),
    knee: mix(from.knee, to.knee),
    hand: mix(from.hand, to.hand),
    foot: mix(from.foot, to.foot),
    back: mix(from.back, to.back),
  };
}

/**
 * Picks the aim pitch equivalent (aim ± 2πk, identical pointing direction)
 * whose blend path from the pose pitch swings through the belly side (-Z,
 * below the body) instead of over the back (+Z). Flight pose pitches sit past
 * π (arms hang or sweep back-down), so a naive lerp to a forward aim (~0)
 * rotates the arm up over the back — the long way round and past the
 * shoulder's extension limit. The belly route (down, then forward) is the
 * natural forward raise and usually shorter; it wins unless it is much
 * longer than the direct route (target genuinely up/back), where the
 * shortest path is kept.
 */
export function aimPitchViaBelly(fromPitch: number, aimPitch: number): number {
  const TAU = Math.PI * 2;
  let shortest = aimPitch;
  let shortestTravel = Infinity;
  let belly = aimPitch;
  let bellyTravel = Infinity;
  for (const k of [-1, 0, 1]) {
    const cand = aimPitch + k * TAU;
    const travel = Math.abs(cand - fromPitch);
    if (travel < shortestTravel) {
      shortestTravel = travel;
      shortest = cand;
    }
    if (Math.sin((fromPitch + cand) / 2) < 0 && travel < bellyTravel) {
      bellyTravel = travel;
      belly = cand;
    }
  }
  return bellyTravel <= shortestTravel + Math.PI / 2 ? belly : shortest;
}

interface Part {
  depth: number;
  draw: () => void;
}

const FLAME_LEVELS = [0, 8, 11, 16, 22] as const;
const flameLen = (v: number): number => FLAME_LEVELS[Math.round(Math.max(0, Math.min(1, v)) * (FLAME_LEVELS.length - 1))];

export class MechTrooperModel {
  private readonly cache = new Map<string, SpriteStackRenderer>();

  private renderer(key: string, make: () => GeneratedSpriteAtlas): SpriteStackRenderer {
    let r = this.cache.get(key);
    if (!r) {
      const a = make();
      // Flame cones are only ~2 voxels in radius: keep their interior voxels
      // or the culled center column shows up as a dark slot at some angles.
      r = new SpriteStackRenderer(a.canvas, a.stack, {
        keepInterior: a.stack.name.startsWith('mech-flame'),
      });
      this.cache.set(key, r);
    }
    return r;
  }

  private static depthOf(p: MechDrawParams, bodyPitch: number, roll: number, v: LimbVec): number {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const cp = Math.cos(bodyPitch), sp = Math.sin(bodyPitch);
    const cy = Math.cos(p.relativeYaw), sy = Math.sin(p.relativeYaw);
    const e = spriteElevation(p.cameraPitch);
    const x1 = v.x * cr + v.z * sr;
    const z1 = -v.x * sr + v.z * cr;
    const f2 = v.f * cp - z1 * sp;
    const z2 = v.f * sp + z1 * cp;
    const f3 = -x1 * sy + f2 * cy;
    return f3 * Math.cos(e) - z2 * Math.sin(e);
  }

  render(ctx: CanvasRenderingContext2D, p: MechDrawParams): void {
    let def = MECH_POSES[p.pose];
    if (p.poseBlend) {
      const target = MECH_POSES[p.poseBlend.to];
      def = blendPoseDef(def, target, p.poseBlend.t);
      if (p.poseBlend.pitchT !== undefined) {
        const c = clamp01(p.poseBlend.pitchT);
        const s = c * c * (3 - 2 * c);
        def = { ...def, bodyPitch: MECH_POSES[p.pose].bodyPitch + (target.bodyPitch - MECH_POSES[p.pose].bodyPitch) * s };
      }
    }
    if (p.flames) {
      const mul = (v: number, m?: number): number => v * Math.max(0, Math.min(1.2, m ?? 1));
      def = { ...def, hand: mul(def.hand, p.flames.hand), foot: mul(def.foot, p.flames.foot), back: mul(def.back, p.flames.back) };
    }
    const bodyPitch = def.bodyPitch + (p.pitch ?? 0);
    const roll = p.roll ?? 0;
    const base = (): SpriteStackRenderParams => ({
      screenX: p.screenX,
      screenY: p.screenY,
      scale: p.scale,
      relativeYaw: p.relativeYaw,
      cameraPitch: p.cameraPitch,
      cameraRoll: p.cameraRoll ?? 0,
      aircraftPitch: bodyPitch,
      aircraftRoll: roll,
    });
    const parts: Part[] = [];
    const add = (at: LimbVec, draw: () => void): void => {
      parts.push({ depth: MechTrooperModel.depthOf(p, bodyPitch, roll, at), draw });
    };
    const frame = Math.floor(p.timeSec * 24) % 3;

    const body = this.renderer('body', createMechBodyAtlas);
    // Depth representative point for the whole body part: upper chest toward the
    // head/backpack, not the origin. From behind/chase views this lets the
    // biceps, thighs, and fists (which trail toward the camera) paint over the
    // pauldron/torso silhouette instead of the dome rendering as a perfect
    // circle; from above it still covers the shoulder roots.
    add({ x: 0, f: 10, z: 3 }, () => body.render(ctx, base()));

    const upperArm = this.renderer('upperarm', createMechUpperArmAtlas);
    const forearm = this.renderer('forearm', createMechForearmAtlas);
    const thigh = this.renderer('thigh', createMechThighAtlas);
    const shin = this.renderer('shin', createMechShinAtlas);

    for (const side of [-1, 1] as const) {
      const shoulder: LimbVec = { x: side * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
      const aim = p.armAim?.[side < 0 ? 'left' : 'right'];
      const aimW = aim ? clamp01(aim.weight) : 0;
      const armPitch = aim
        ? def.armPitch + (aimPitchViaBelly(def.armPitch, aim.joints.pitch) - def.armPitch) * aimW
        : def.armPitch;
      const armAbduct = aim ? def.armAbduct + (aim.joints.abduct - def.armAbduct) * aimW : def.armAbduct;
      const armElbow = aim ? def.armElbow + (aim.joints.elbow - def.armElbow) * aimW : def.armElbow;
      const { elbow, hand } = armChain(shoulder, side, armPitch, armAbduct, armElbow);
      const yaw = -side * armAbduct;
      const foreP = armPitch + armElbow;
      // depth from the elbow, not the shoulder: the shoulder joint sits inside
      // the pauldron dome, so the body must paint over the arm's start cap
      add(elbow, () =>
        upperArm.render(ctx, { ...base(), part: { pitch: armPitch, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: shoulder } })
      );
      // forearm depth from the hand, so the upper arm end covers its start cap
      add(hand, () =>
        forearm.render(ctx, { ...base(), part: { pitch: foreP, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: elbow } })
      );
      // A hand that is aiming shuts its thruster off: the flame fading out is
      // the visual cue that this arm is working instead of boosting.
      const handFlame = def.hand * (1 - aimW);
      if (handFlame > 0.08) {
        const fl = this.renderer(`hf${flameLen(handFlame)}-${frame}`, () => createMechFlameAtlas(flameLen(handFlame), 2.4, frame));
        add(hand, () =>
          fl.render(ctx, { ...base(), part: { pitch: foreP, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: hand } })
        );
      }

      const hip: LimbVec = { x: side * HIP_POS.x, f: HIP_POS.f, z: HIP_POS.z };
      const { knee, foot } = legChain(hip, side, def.hipPitch, def.hipAbduct, def.knee);
      const thighPitch = Math.PI + def.hipPitch;
      const shinPitch = thighPitch - def.knee;
      const legYaw = -side * def.hipAbduct;
      // leg depths from the far joint, so each previous segment covers the
      // next segment's start cap (same joint-disc fix as the arms)
      add(knee, () =>
        thigh.render(ctx, { ...base(), part: { pitch: thighPitch, yaw: legYaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: hip } })
      );
      add(foot, () =>
        shin.render(ctx, { ...base(), part: { pitch: shinPitch, yaw: legYaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: knee } })
      );
      if (def.foot > 0.08) {
        const fl = this.renderer(`ff${flameLen(def.foot)}-${frame}`, () => createMechFlameAtlas(flameLen(def.foot), 2.4, frame));
        add(foot, () =>
          fl.render(ctx, { ...base(), part: { pitch: shinPitch, yaw: legYaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: foot } })
        );
      }
    }

    if (def.back > 0.08) {
      const fl = this.renderer(`bf${flameLen(def.back)}-${frame}`, () => createMechFlameAtlas(flameLen(def.back), 2.2, frame));
      for (const j of MECH_JOINTS.backJets) {
        add(j, () =>
          fl.render(ctx, { ...base(), part: { pitch: Math.PI, yaw: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: j } })
        );
      }
    }

    parts.sort((a, b) => b.depth - a.depth);
    for (const part of parts) part.draw();
  }
}
