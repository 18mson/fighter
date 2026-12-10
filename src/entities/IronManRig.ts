import { SpriteStackRenderer, spriteElevation, type SpriteStackRenderParams } from '../engine/SpriteStack';
import {
  IM_JOINTS,
  createIronManArmAtlas,
  createIronManBodyAtlas,
  createIronManFlameAtlas,
  createIronManGlowAtlas,
  createIronManMissileAtlas,
  createIronManPackAtlas,
} from '../sprites/IronManSprite';
import { clamp } from '../utils/MathUtils';

/**
 * Pose + animation layer for the final boss voxel model.
 * The whole body is oriented like the jet (yaw/pitch/roll). The rig only animates the parts:
 * arms (aim / swept back / T-pose), hand + boot thrusters, backpack pods and micro-missile volley, chest charge.
 */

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
  armL: 'aim' | 'back' | 'out' | 'fwd';
  armR: 'aim' | 'back' | 'out' | 'fwd';
  handThrustL: number;
  handThrustR: number;
  footThrust: number;
  podOpen: number;
  chestGlow: number;
}

const BACK = Math.PI - 0.1;

const POSES: Record<IronManPose, PoseTarget> = {
  hover: { bodyPitch: 1.25, armL: 'back', armR: 'back', handThrustL: 0.5, handThrustR: 0.5, footThrust: 0.5, podOpen: 0, chestGlow: 0.15 },
  cruise: { bodyPitch: 0, armL: 'back', armR: 'back', handThrustL: 0.3, handThrustR: 0.3, footThrust: 0.5, podOpen: 0, chestGlow: 0.1 },
  boost_chase: { bodyPitch: -0.06, armL: 'back', armR: 'back', handThrustL: 1, handThrustR: 1, footThrust: 1, podOpen: 0, chestGlow: 0.2 },
  aim: { bodyPitch: 0.12, armL: 'back', armR: 'aim', handThrustL: 0.6, handThrustR: 0, footThrust: 0.7, podOpen: 0, chestGlow: 0.25 },
  repulsor_fire: { bodyPitch: 0.12, armL: 'back', armR: 'aim', handThrustL: 0.6, handThrustR: 0, footThrust: 0.7, podOpen: 0, chestGlow: 0.25 },
  aim_dual: { bodyPitch: 0.1, armL: 'aim', armR: 'aim', handThrustL: 0, handThrustR: 0, footThrust: 1, podOpen: 0, chestGlow: 0.35 },
  missile_volley: { bodyPitch: 0.05, armL: 'back', armR: 'back', handThrustL: 0.35, handThrustR: 0.35, footThrust: 0.7, podOpen: 1, chestGlow: 0.2 },
  unibeam_charge: { bodyPitch: 1.0, armL: 'out', armR: 'out', handThrustL: 0, handThrustR: 0, footThrust: 0.6, podOpen: 0, chestGlow: 1 },
  ram_dash: { bodyPitch: -0.04, armL: 'fwd', armR: 'fwd', handThrustL: 0, handThrustR: 0, footThrust: 1, podOpen: 0, chestGlow: 0.3 },
  // Upright superhero descent from the sky, used for the boss entrance.
  hero_descent: { bodyPitch: 1.35, armL: 'out', armR: 'out', handThrustL: 0.45, handThrustR: 0.45, footThrust: 1, podOpen: 0, chestGlow: 0.5 },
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
}

interface Part {
  depth: number;
  draw: () => void;
}

const FLAME_LEVELS = [0, 8, 11, 16, 22] as const;
const MISSILE_LIFE = 0.7;

export class IronManRig {
  private pose: IronManPose = 'cruise';
  private bodyPitch = 0;
  private armPitchL = BACK;
  private armPitchR = BACK;
  private armVarL: 'fwd' | 'out' = 'fwd';
  private armVarR: 'fwd' | 'out' = 'fwd';
  private handL = 0.3;
  private handR = 0.3;
  private foot = 0.5;
  private pods = 0;
  private chest = 0.1;
  private kick = 0;
  private armor: 0 | 1 | 2 = 0;
  private aimPitch = 0;
  private readonly volley: number[] = [-1, -1, -1, -1, -1, -1];
  private readonly cache = new Map<string, SpriteStackRenderer>();

  setPose(p: IronManPose): void { this.pose = p; }
  getPose(): IronManPose { return this.pose; }

  /** One repulsor shot: recoil + muzzle flash. */
  pulseFire(): void { this.kick = 1; }

  /** Start a staggered micro-missile volley from the 6 back tubes (call while in the missile_volley pose). */
  fireVolley(): void { for (let i = 0; i < 6; i++) this.volley[i] = -i * 0.06; }

  /** Muzzle position of a hand in body-frame voxel units (use to spawn repulsor shots). */
  muzzle(side: -1 | 1): { x: number; f: number; z: number } {
    const p = side < 0 ? this.armPitchL : this.armPitchR;
    const len = IM_JOINTS.armLength + 0.6;
    return {
      x: side * (IM_JOINTS.shoulderX + IM_JOINTS.armSplay * len),
      f: IM_JOINTS.shoulderF + len * Math.cos(p),
      z: IM_JOINTS.shoulderZ + len * Math.sin(p),
    };
  }

  /** Back-tube launch points in body-frame voxel units (use to spawn real homing missiles). */
  tubes(): ReadonlyArray<{ x: number; f: number; z: number }> {
    return IM_JOINTS.tubes.map((t) => ({ x: t.x, f: t.f, z: IM_JOINTS.packTopZ }));
  }

  update(dt: number, input: IronManUpdateInput): void {
    const t = POSES[this.pose];
    const k = (rate: number): number => 1 - Math.exp(-rate * dt);
    this.armor = input.armor;
    this.aimPitch = clamp(input.aimPitch, -1.1, 1.1);
    this.kick = Math.max(0, this.kick - dt * 6);

    this.bodyPitch += (t.bodyPitch - this.bodyPitch) * k(4);
    this.armPitchL += (this.armTarget(t.armL) - this.armPitchL) * k(9);
    this.armPitchR += (this.armTarget(t.armR) - this.armPitchR) * k(9);
    this.armVarL = t.armL === 'out' ? 'out' : 'fwd';
    this.armVarR = t.armR === 'out' ? 'out' : 'fwd';
    this.handL += (t.handThrustL - this.handL) * k(8);
    this.handR += (t.handThrustR - this.handR) * k(8);
    this.foot += (t.footThrust - this.foot) * k(6);
    this.pods += (t.podOpen - this.pods) * k(10);
    this.chest += (t.chestGlow - this.chest) * k(5);
    for (let i = 0; i < 6; i++) if (this.volley[i] > -1) {
      this.volley[i] += dt;
      if (this.volley[i] > MISSILE_LIFE) this.volley[i] = -1;
    }
    // aim arms follow the target while firing
    if (t.armL === 'aim') this.armPitchL += (this.aimPitch - this.armPitchL) * k(14);
    if (t.armR === 'aim') this.armPitchR += (this.aimPitch - this.armPitchR) * k(14);
  }

  private armTarget(a: PoseTarget['armL']): number {
    if (a === 'back') return BACK;
    if (a === 'aim') return this.aimPitch;
    return 0; // 'fwd' and 'out'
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
    const J = IM_JOINTS;
    const frameIdx = Math.floor(p.timeSec * 24) % 3;
    const lvl = (v: number): number => FLAME_LEVELS[Math.round(clamp(v, 0, 1) * (FLAME_LEVELS.length - 1))];

    // body + backpack
    const body = this.renderer(`body${this.armor}`, () => createIronManBodyAtlas(this.armor));
    add(0, 0, 0, () => body.render(ctx, base()));
    const podKey = this.pods < 0.2 ? 0 : this.pods < 0.75 ? 1 : 2;
    const pack = this.renderer(`pack${podKey}`, () => createIronManPackAtlas(podKey as 0 | 1 | 2));
    add(0, 3, 5, () => pack.render(ctx, base()));

    // arms + hand thrusters + muzzle flash
    for (const side of [-1, 1] as const) {
      const pitch = (side < 0 ? this.armPitchL : this.armPitchR) + (this.pose === 'repulsor_fire' || this.pose === 'aim_dual' ? this.kick * 0.16 : 0);
      const variant = side < 0 ? this.armVarL : this.armVarR;
      const thrust = side < 0 ? this.handL : this.handR;
      const arm = this.renderer(`arm${variant}${side}`, () => createIronManArmAtlas(variant, side));
      const sx = side * J.shoulderX;
      const mid = J.armLength * 0.5;
      add(sx + (variant === 'out' ? side * mid : 0), J.shoulderF + (variant === 'fwd' ? mid * Math.cos(pitch) : 0), variant === 'fwd' ? mid * Math.sin(pitch) : 0, () =>
        arm.render(ctx, {
          ...base(),
          part: { pitch: variant === 'fwd' ? pitch : 0, hingeF: 0, hingeZ: 0, slideF: variant === 'fwd' ? -this.kick * 0.9 * (this.pose === 'repulsor_fire' ? 1 : 0) : 0, offset: { x: sx, f: J.shoulderF, z: J.shoulderZ } },
        })
      );
      if (variant === 'fwd' && thrust > 0.08) {
        const L = lvl(thrust);
        const flame = this.renderer(`hf${L}${frameIdx}`, () => createIronManFlameAtlas(L, 2.4, frameIdx));
        const tip = J.armLength + 0.4;
        add(sx + side * J.armSplay * tip, J.shoulderF + tip * Math.cos(pitch), tip * Math.sin(pitch), () =>
          flame.render(ctx, {
            ...base(),
            part: { pitch, hingeF: -tip, hingeZ: 0, slideF: 0, offset: { x: sx + side * J.armSplay * tip, f: J.shoulderF + tip, z: J.shoulderZ } },
          })
        );
      }
      const firing = this.pose === 'repulsor_fire' || this.pose === 'aim_dual';
      if (variant === 'fwd' && firing && this.kick > 0.25) {
        const m = this.muzzle(side);
        const glow = this.renderer('glow4', () => createIronManGlowAtlas(4));
        add(m.x, m.f, m.z, () => glow.render(ctx, { ...base(), part: { pitch: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: m.x, f: m.f + 2, z: m.z } } }));
      }
    }

    // boot thrusters (point straight back along -F)
    if (this.foot > 0.08) {
      const L = lvl(this.foot);
      const flame = this.renderer(`ff${L}${frameIdx}`, () => createIronManFlameAtlas(L + 2, 2.8, frameIdx));
      for (const side of [-1, 1] as const) {
        add(side * J.footX, J.footF - L * 0.5, J.footZ, () =>
          flame.render(ctx, { ...base(), part: { pitch: Math.PI, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: side * J.footX, f: J.footF, z: J.footZ } } })
        );
      }
    }

    // chest charge glow (belly side)
    if (this.chest > 0.45) {
      const r = this.chest > 0.85 ? 3.5 : this.chest > 0.65 ? 2.6 : 1.8;
      const glow = this.renderer(`glow${r}`, () => createIronManGlowAtlas(r));
      add(0, J.reactorF, J.reactorZ - 1.5, () => glow.render(ctx, { ...base(), part: { pitch: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: 0, f: J.reactorF, z: J.reactorZ - 2 } } }));
    }

    // micro-missile volley leaving the back tubes
    const missile = this.renderer('missile', () => createIronManMissileAtlas());
    for (let i = 0; i < 6; i++) {
      const t = this.volley[i];
      if (t < 0) continue;
      const tube = J.tubes[i];
      const sx = tube.x < 0 ? -1 : 1;
      const px = tube.x + sx * t * 9;
      const pf = tube.f - t * 14;
      const pz = J.packTopZ + 1 + t * 24;
      const pitch = Math.atan2(24, -14);
      add(px, pf, pz, () => missile.render(ctx, { ...base(), part: { pitch, hingeF: 0, hingeZ: 0, slideF: 0, offset: { x: px, f: pf, z: pz } } }));
    }

    parts.sort((a, b) => b.depth - a.depth);
    for (const part of parts) part.draw();
  }
}
