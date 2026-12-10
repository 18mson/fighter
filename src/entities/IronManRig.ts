import { SpriteStackRenderer, spriteElevation, type SpriteStackRenderParams } from '../engine/SpriteStack';
import { clamp, wrapAngle } from '../utils/MathUtils';
import {
  createIronManBodyAtlas,
  createIronManFlameAtlas,
  createIronManForearmAtlas,
  createIronManGlowAtlas,
  createIronManMissileAtlas,
  createIronManPackAtlas,
  createIronManShinAtlas,
  createIronManThighAtlas,
  createIronManUpperArmAtlas,
  IM_JOINTS,
} from '../sprites/IronManSprite';
import {
  armChain,
  legChain,
  SHOULDER_POS,
  HIP_POS,
  type ArmJointAngles,
  type LegJointAngles,
  type LimbVec,
} from './IronManKinematics';

export type IronManPose =
  | 'hover'
  | 'cruise'
  | 'boost_chase'
  | 'aim'
  | 'repulsor_fire'
  | 'aim_dual'
  | 'missile_volley'
  | 'unibeam_charge'
  | 'ram_dash'
  | 'hero_descent';

interface PoseTarget {
  bodyPitch: number;
  shL: ArmJointAngles;
  shR: ArmJointAngles;
  hipL: LegJointAngles;
  hipR: LegJointAngles;
  handThrustL: number;
  handThrustR: number;
  footThrustL: number;
  footThrustR: number;
  podOpen: number;
  chestGlow: number;
}

const BACK = Math.PI - 0.1;
const armBack: ArmJointAngles = { pitch: BACK, abduct: 0.08, elbow: 0.12 };
const armBackBoost: ArmJointAngles = { pitch: BACK, abduct: 0.05, elbow: 0.08 };
const legsStraight: LegJointAngles = { hipPitch: 0, hipAbduct: 0.03, knee: 0.04 };
const legsBoost: LegJointAngles = { hipPitch: 0, hipAbduct: 0.02, knee: 0.02 };
const armAimFallback: ArmJointAngles = { pitch: 0.1, abduct: 0.3, elbow: 0.15 };

const POSES: Record<IronManPose, PoseTarget> = {
  hover: {
    bodyPitch: 1.25,
    shL: { pitch: 3.0, abduct: 0.3, elbow: 0.4 },
    shR: { pitch: 3.0, abduct: 0.3, elbow: 0.4 },
    hipL: { hipPitch: 0.35, hipAbduct: 0.15, knee: 0.5 },
    hipR: { hipPitch: 0.35, hipAbduct: 0.15, knee: 0.5 },
    handThrustL: 0.5, handThrustR: 0.5, footThrustL: 0.6, footThrustR: 0.6, podOpen: 0, chestGlow: 0.15,
  },
  cruise: {
    bodyPitch: 0,
    shL: armBack, shR: armBack,
    hipL: legsStraight, hipR: legsStraight,
    handThrustL: 0.3, handThrustR: 0.3, footThrustL: 0.5, footThrustR: 0.5, podOpen: 0, chestGlow: 0.1,
  },
  boost_chase: {
    bodyPitch: -0.06,
    shL: armBackBoost, shR: armBackBoost,
    hipL: legsBoost, hipR: legsBoost,
    handThrustL: 1, handThrustR: 1, footThrustL: 1, footThrustR: 1, podOpen: 0, chestGlow: 0.2,
  },
  aim: {
    bodyPitch: 0.12,
    shL: armBack, shR: armAimFallback,
    hipL: legsStraight, hipR: legsStraight,
    handThrustL: 0.6, handThrustR: 0, footThrustL: 0.7, footThrustR: 0.7, podOpen: 0, chestGlow: 0.25,
  },
  repulsor_fire: {
    bodyPitch: 0.12,
    shL: armBack, shR: armAimFallback,
    hipL: legsStraight, hipR: legsStraight,
    handThrustL: 0.6, handThrustR: 0, footThrustL: 0.7, footThrustR: 0.7, podOpen: 0, chestGlow: 0.25,
  },
  aim_dual: {
    bodyPitch: 0.1,
    shL: armAimFallback, shR: armAimFallback,
    hipL: legsStraight, hipR: legsStraight,
    handThrustL: 0, handThrustR: 0, footThrustL: 1, footThrustR: 1, podOpen: 0, chestGlow: 0.35,
  },
  missile_volley: {
    bodyPitch: 0.05,
    shL: armBack, shR: armBack,
    hipL: legsStraight, hipR: legsStraight,
    handThrustL: 0.35, handThrustR: 0.35, footThrustL: 0.7, footThrustR: 0.7, podOpen: 1, chestGlow: 0.2,
  },
  unibeam_charge: {
    bodyPitch: 1.0,
    shL: { pitch: 0, abduct: 1.5, elbow: 0.1 },
    shR: { pitch: 0, abduct: 1.5, elbow: 0.1 },
    hipL: { hipPitch: 0.3, hipAbduct: 0.12, knee: 0.3 },
    hipR: { hipPitch: 0.3, hipAbduct: 0.12, knee: 0.3 },
    handThrustL: 0, handThrustR: 0, footThrustL: 0.6, footThrustR: 0.6, podOpen: 0, chestGlow: 1,
  },
  ram_dash: {
    bodyPitch: -0.04,
    shL: { pitch: 0, abduct: 0.12, elbow: 0.05 },
    shR: { pitch: 0, abduct: 0.12, elbow: 0.05 },
    hipL: { hipPitch: -0.08, hipAbduct: 0.02, knee: 0.02 },
    hipR: { hipPitch: -0.08, hipAbduct: 0.02, knee: 0.02 },
    handThrustL: 0, handThrustR: 0, footThrustL: 1, footThrustR: 1, podOpen: 0, chestGlow: 0.3,
  },
  // Relaxed free-fall descent: arms hang bent at the sides, legs dangle with
  // one knee bent, one boot firing — deliberately asymmetric, not a statue.
  hero_descent: {
    bodyPitch: 1.35,
    shL: { pitch: 3.38, abduct: 0.62, elbow: 0.55 },
    shR: { pitch: 3.48, abduct: 0.48, elbow: 0.35 },
    hipL: { hipPitch: 0.18, hipAbduct: 0.16, knee: 0.38 },
    hipR: { hipPitch: 0.05, hipAbduct: 0.1, knee: 0.1 },
    handThrustL: 0.25, handThrustR: 0.55, footThrustL: 0.35, footThrustR: 0.85, podOpen: 0, chestGlow: 0.5,
  },
};

export interface IronManDrawParams {
  screenX: number;
  screenY: number;
  scale: number;
  /** Boss yaw relative to the camera (0 = seen from behind). */
  relativeYaw: number;
  cameraPitch: number;
  cameraRoll: number;
  /** Extra body pitch/roll from flight dynamics (added to the pose's own body pitch). */
  pitch: number;
  roll: number;
  timeSec: number;
}

export interface IronManUpdateInput {
  /** Elevation of the target above the body's forward axis, radians (positive = above). */
  aimPitch: number;
  armor: 0 | 1 | 2;
  /** Solved aim joints from the simulation; override pose-table arms when present. */
  joints?: { left?: ArmJointAngles; right?: ArmJointAngles };
}

interface Part {
  depth: number;
  draw: () => void;
}

const FLAME_LEVELS = [0, 8, 11, 16, 22] as const;
const MISSILE_LIFE = 0.7;

function lerpAngle(current: number, target: number, k: number): number {
  return current + wrapAngle(target - current) * k;
}

export class IronManRig {
  private pose: IronManPose = 'cruise';
  private clock = 0;
  private bodyPitch = 0;
  private shL: ArmJointAngles = { ...armBack };
  private shR: ArmJointAngles = { ...armBack };
  private hipL: LegJointAngles = { ...legsStraight };
  private hipR: LegJointAngles = { ...legsStraight };
  private handL = 0.3;
  private handR = 0.3;
  private footL = 0.5;
  private footR = 0.5;
  private pods = 0;
  private chest = 0.1;
  private kick = 0;
  private armor: 0 | 1 | 2 = 0;
  private aimPitch = 0;
  private readonly volley: number[] = [-1, -1, -1, -1, -1, -1];
  private readonly cache = new Map<string, SpriteStackRenderer>();

  setPose(p: IronManPose): void { this.pose = p; }
  getPose(): IronManPose { return this.pose; }

  /** Current joint angles for one arm (including recoil), as used by render(). */
  private armAngles(side: -1 | 1): ArmJointAngles {
    const base = side < 0 ? this.shL : this.shR;
    const recoil =
      (this.pose === 'repulsor_fire' || this.pose === 'aim_dual') && this.kick > 0
        ? this.kick * 0.16
        : 0;
    return recoil === 0 ? base : { ...base, pitch: base.pitch + recoil };
  }

  /** Muzzle position of a hand in body-frame voxel units (FK from current joints). */
  muzzle(side: -1 | 1): { x: number; f: number; z: number } {
    const a = this.armAngles(side);
    const shoulder: LimbVec = { x: side * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
    return armChain(shoulder, side, a.pitch, a.abduct, a.elbow).hand;
  }

  /** Back-tube launch points in body-frame voxel units (use to spawn real homing missiles). */
  tubes(): ReadonlyArray<{ x: number; f: number; z: number }> {
    return IM_JOINTS.tubes.map((t) => ({ x: t.x, f: t.f, z: IM_JOINTS.packTopZ }));
  }

  /** One repulsor shot: recoil + muzzle flash. */
  pulseFire(): void { this.kick = 1; }

  /** Start a staggered micro-missile volley from the 6 back tubes (call while in the missile_volley pose). */
  fireVolley(): void { for (let i = 0; i < 6; i++) this.volley[i] = -i * 0.06; }

  update(dt: number, input: IronManUpdateInput): void {
    const t = POSES[this.pose];
    const k = (rate: number): number => 1 - Math.exp(-rate * dt);
    this.clock += dt;
    this.armor = input.armor;
    this.aimPitch = clamp(input.aimPitch, -1.1, 1.1);
    this.kick = Math.max(0, this.kick - dt * 6);

    // Targets start from the pose table; descent adds a gentle procedural sway.
    const sway = this.pose === 'hero_descent';
    const sin1 = Math.sin(this.clock * 1.7);
    const sin2 = Math.sin(this.clock * 1.3 + 1.7);
    const sin3 = Math.sin(this.clock * 0.9 + 0.6);
    const targetBodyPitch = t.bodyPitch + (sway ? sin3 * 0.03 : 0);
    const targetShL: ArmJointAngles = {
      pitch: t.shL.pitch + (sway ? sin1 * 0.05 : 0),
      abduct: t.shL.abduct + (sway ? sin2 * 0.04 : 0),
      elbow: t.shL.elbow + (sway ? sin2 * 0.06 : 0),
    };
    const targetShR: ArmJointAngles = {
      pitch: t.shR.pitch + (sway ? Math.sin(this.clock * 1.7 + 2.1) * 0.05 : 0),
      abduct: t.shR.abduct + (sway ? Math.sin(this.clock * 1.3 + 0.4) * 0.04 : 0),
      elbow: t.shR.elbow + (sway ? Math.sin(this.clock * 1.3 + 0.4) * 0.06 : 0),
    };
    const targetHipL: LegJointAngles = {
      hipPitch: t.hipL.hipPitch + (sway ? sin3 * 0.04 : 0),
      hipAbduct: t.hipL.hipAbduct,
      knee: t.hipL.knee + (sway ? Math.abs(sin1) * 0.05 : 0),
    };
    const targetHipR: LegJointAngles = {
      hipPitch: t.hipR.hipPitch + (sway ? Math.sin(this.clock * 0.9 + 2.4) * 0.04 : 0),
      hipAbduct: t.hipR.hipAbduct,
      knee: t.hipR.knee + (sway ? Math.abs(Math.sin(this.clock * 1.7 + 1.2)) * 0.05 : 0),
    };

    // Simulation-solved aim joints override the pose table for aiming arms.
    let armRate = 8;
    if (input.joints) {
      if ((this.pose === 'aim' || this.pose === 'repulsor_fire') && input.joints.right) {
        Object.assign(targetShR, input.joints.right);
        armRate = 12;
      } else if (this.pose === 'aim_dual') {
        if (input.joints.left) Object.assign(targetShL, input.joints.left);
        if (input.joints.right) Object.assign(targetShR, input.joints.right);
        armRate = 12;
      }
    } else if (this.pose === 'aim' || this.pose === 'repulsor_fire') {
      targetShR.pitch = this.aimPitch;
    } else if (this.pose === 'aim_dual') {
      targetShL.pitch = this.aimPitch;
      targetShR.pitch = this.aimPitch;
    }

    this.bodyPitch += (targetBodyPitch - this.bodyPitch) * k(4);
    this.shL = {
      pitch: lerpAngle(this.shL.pitch, targetShL.pitch, k(armRate)),
      abduct: this.shL.abduct + (targetShL.abduct - this.shL.abduct) * k(armRate),
      elbow: this.shL.elbow + (targetShL.elbow - this.shL.elbow) * k(armRate),
    };
    this.shR = {
      pitch: lerpAngle(this.shR.pitch, targetShR.pitch, k(armRate)),
      abduct: this.shR.abduct + (targetShR.abduct - this.shR.abduct) * k(armRate),
      elbow: this.shR.elbow + (targetShR.elbow - this.shR.elbow) * k(armRate),
    };
    this.hipL = {
      hipPitch: lerpAngle(this.hipL.hipPitch, targetHipL.hipPitch, k(7)),
      hipAbduct: this.hipL.hipAbduct + (targetHipL.hipAbduct - this.hipL.hipAbduct) * k(7),
      knee: this.hipL.knee + (targetHipL.knee - this.hipL.knee) * k(7),
    };
    this.hipR = {
      hipPitch: lerpAngle(this.hipR.hipPitch, targetHipR.hipPitch, k(7)),
      hipAbduct: this.hipR.hipAbduct + (targetHipR.hipAbduct - this.hipR.hipAbduct) * k(7),
      knee: this.hipR.knee + (targetHipR.knee - this.hipR.knee) * k(7),
    };
    this.handL += (t.handThrustL - this.handL) * k(8);
    this.handR += (t.handThrustR - this.handR) * k(8);
    this.footL += (t.footThrustL - this.footL) * k(6);
    this.footR += (t.footThrustR - this.footR) * k(6);
    this.pods += (t.podOpen - this.pods) * k(10);
    this.chest += (t.chestGlow - this.chest) * k(5);
    for (let i = 0; i < 6; i++) if (this.volley[i] > -1) {
      this.volley[i] += dt;
      if (this.volley[i] > MISSILE_LIFE) this.volley[i] = -1;
    }
  }

  private renderer(key: string, make: () => { canvas: HTMLCanvasElement; stack: ConstructorParameters<typeof SpriteStackRenderer>[1] }): SpriteStackRenderer {
    let r = this.cache.get(key);
    if (!r) {
      const a = make();
      r = new SpriteStackRenderer(a.canvas, a.stack);
      this.cache.set(key, r);
    }
    return r;
  }

  private static depthOf(p: IronManDrawParams, bodyPitch: number, X: number, F: number, Z: number): number {
    const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
    const cp = Math.cos(bodyPitch), sp = Math.sin(bodyPitch);
    const cy = Math.cos(p.relativeYaw), sy = Math.sin(p.relativeYaw);
    const e = spriteElevation(p.cameraPitch);
    const x1 = X * cr + Z * sr;
    const z1 = -X * sr + Z * cr;
    const f2 = F * cp - z1 * sp;
    const z2 = F * sp + z1 * cp;
    const f3 = -x1 * sy + f2 * cy;
    return f3 * Math.cos(e) - z2 * Math.sin(e);
  }

  render(ctx: CanvasRenderingContext2D, p: IronManDrawParams): void {
    const bodyPitch = this.bodyPitch + p.pitch;
    const base = (): SpriteStackRenderParams => ({
      screenX: p.screenX,
      screenY: p.screenY,
      scale: p.scale,
      relativeYaw: p.relativeYaw,
      cameraPitch: p.cameraPitch,
      cameraRoll: p.cameraRoll,
      aircraftPitch: bodyPitch,
      aircraftRoll: p.roll,
    });
    const parts: Part[] = [];
    const add = (X: number, F: number, Z: number, draw: () => void): void => {
      parts.push({ depth: IronManRig.depthOf(p, bodyPitch, X, F, Z), draw });
    };
    const frameIdx = Math.floor(p.timeSec * 24) % 3;
    const lvl = (v: number): number => FLAME_LEVELS[Math.round(clamp(v, 0, 1) * (FLAME_LEVELS.length - 1))];

    // body + backpack (legs are articulated segments below)
    const body = this.renderer(`body${this.armor}`, () => createIronManBodyAtlas(this.armor));
    add(0, 0, 0, () => body.render(ctx, base()));
    const podKey = this.pods < 0.2 ? 0 : this.pods < 0.75 ? 1 : 2;
    const pack = this.renderer(`pack${podKey}`, () => createIronManPackAtlas(podKey as 0 | 1 | 2));
    add(0, 3, 5, () => pack.render(ctx, base()));

    const upperArm = this.renderer('upperarm', () => createIronManUpperArmAtlas(1));
    const forearm = this.renderer('forearm', () => createIronManForearmAtlas(1));
    const thigh = this.renderer(`thigh${this.armor}`, () => createIronManThighAtlas(this.armor));
    const shin = this.renderer(`shin${this.armor}`, () => createIronManShinAtlas(this.armor));

    // arms: upper segment from the shoulder, forearm from the elbow (FK positions)
    for (const side of [-1, 1] as const) {
      const a = this.armAngles(side);
      const shoulder: LimbVec = { x: side * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
      const { elbow, hand } = armChain(shoulder, side, a.pitch, a.abduct, a.elbow);
      const yaw = -side * a.abduct;
      add(shoulder.x, shoulder.f, shoulder.z, () =>
        upperArm.render(ctx, {
          ...base(),
          part: { pitch: a.pitch, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: shoulder.x, f: shoulder.f, z: shoulder.z } },
        })
      );
      add(elbow.x, elbow.f, elbow.z, () =>
        forearm.render(ctx, {
          ...base(),
          part: {
            pitch: a.pitch + a.elbow, yaw, hingeF: 0, hingeZ: 0,
            slideF: 0,
            offset: { x: elbow.x, f: elbow.f, z: elbow.z },
          },
        })
      );
      const thrust = side < 0 ? this.handL : this.handR;
      if (thrust > 0.08) {
        const L = lvl(thrust);
        const flame = this.renderer(`hf${L}${frameIdx}`, () => createIronManFlameAtlas(L, 2.4, frameIdx));
        add(hand.x, hand.f, hand.z, () =>
          flame.render(ctx, {
            ...base(),
            part: { pitch: a.pitch + a.elbow, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: hand.x, f: hand.f, z: hand.z } },
          })
        );
      }
      const firing = this.pose === 'repulsor_fire' || this.pose === 'aim_dual';
      if (firing && this.kick > 0.25) {
        const glow = this.renderer('glow4', () => createIronManGlowAtlas(4));
        add(hand.x, hand.f, hand.z, () =>
          glow.render(ctx, {
            ...base(),
            part: { pitch: 0, yaw: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: hand.x, f: hand.f + 2, z: hand.z } },
          })
        );
      }
    }

    // legs: thigh from the hip, shin from the knee, boot flame along the shin
    for (const side of [-1, 1] as const) {
      const leg = side < 0 ? this.hipL : this.hipR;
      const hip: LimbVec = { x: side * HIP_POS.x, f: HIP_POS.f, z: HIP_POS.z };
      const { knee, foot } = legChain(hip, side, leg.hipPitch, leg.hipAbduct, leg.knee);
      const thighPitch = Math.PI + leg.hipPitch;
      const shinPitch = thighPitch - leg.knee;
      const yaw = -side * leg.hipAbduct;
      add(hip.x, hip.f, hip.z, () =>
        thigh.render(ctx, {
          ...base(),
          part: { pitch: thighPitch, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: hip.x, f: hip.f, z: hip.z } },
        })
      );
      add(knee.x, knee.f, knee.z, () =>
        shin.render(ctx, {
          ...base(),
          part: { pitch: shinPitch, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: knee.x, f: knee.f, z: knee.z } },
        })
      );
      const footThrust = side < 0 ? this.footL : this.footR;
      if (footThrust > 0.08) {
        const L = lvl(footThrust);
        const flame = this.renderer(`ff${L}${frameIdx}`, () => createIronManFlameAtlas(L, 2.2, frameIdx));
        add(foot.x, foot.f, foot.z, () =>
          flame.render(ctx, {
            ...base(),
            part: { pitch: shinPitch, yaw, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: foot.x, f: foot.f, z: foot.z } },
          })
        );
      }
    }

    // chest charge glow (belly side)
    if (this.chest > 0.45) {
      const r = this.chest > 0.85 ? 3.5 : this.chest > 0.65 ? 2.6 : 1.8;
      const glow = this.renderer(`glow${r}`, () => createIronManGlowAtlas(r));
      add(0, IM_JOINTS.reactorF, IM_JOINTS.reactorZ - 1.5, () =>
        glow.render(ctx, {
          ...base(),
          part: { pitch: 0, yaw: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: 0, f: IM_JOINTS.reactorF, z: IM_JOINTS.reactorZ - 2 } },
        })
      );
    }

    // micro-missile volley leaving the back tubes
    const missile = this.renderer('missile', () => createIronManMissileAtlas());
    for (let i = 0; i < 6; i++) {
      const t = this.volley[i];
      if (t < 0) continue;
      const tube = IM_JOINTS.tubes[i];
      const sx = tube.x < 0 ? -1 : 1;
      const px = tube.x + sx * t * 9;
      const pf = tube.f - t * 14;
      const pz = IM_JOINTS.packTopZ + 1 + t * 24;
      const pitch = Math.atan2(24, -14);
      add(px, pf, pz, () =>
        missile.render(ctx, {
          ...base(),
          part: { pitch, yaw: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: px, f: pf, z: pz } },
        })
      );
    }

    parts.sort((a, b) => b.depth - a.depth);
    for (const part of parts) part.draw();
  }
}
