import type { GeneratedSpriteAtlas } from './AircraftSprite';
import { hash3, makeVoxelAtlas, Sculpt, type Shape } from './VoxelKit';

/**
 * "Mech Trooper": heavy armored voxel soldier with jet boots / fist thrusters
 * (reference: dark gunmetal armor, toxic-green plates, glowing split visor).
 *
 * Same articulated layout as the Iron Man suit so IronManKinematics (FK/IK)
 * and a rig can drive it later without any change:
 *   - X = right, F = head direction, Z = back side (chest + face are on -Z)
 *   - every limb atlas is built along +F starting at its joint origin
 *   - joint positions / segment lengths below MUST equal IronManKinematics
 *     (guarded by mechTrooper.test.ts)
 */

export const MECH_JOINTS = {
  shoulderX: 9.8,
  shoulderF: 7.6,
  shoulderZ: 0,
  upperArmLength: 11,
  forearmLength: 11.4,
  hipX: 3.1,
  hipF: -11,
  hipZ: 0.2,
  thighLength: 8.6,
  shinLength: 10.4,
  /** Back jet nozzle exits (body frame); exhaust points toward -F. */
  backJets: [
    { x: -4.4, f: -5.4, z: 7.4 },
    { x: 4.4, f: -5.4, z: 7.4 },
  ],
} as const;

// ── palette ──────────────────────────────────────────────────────────────
const AR = '#4a4e55';       // gunmetal base
const AR_L = '#6a6f78';     // lit plate
const AR_D = '#2d3036';     // shadow plate
const AR_X = '#17191d';     // joints, vents, nozzles
const GR = '#3db31b';       // toxic green plate
const GR_L = '#66dc3c';     // green highlight
const GR_D = '#237511';     // green shadow
const VIS_T = '#e6f58c';    // visor, upper half (yellow-green)
const VIS_B = '#72e8f6';    // visor, lower half (cyan)
const FL_W = '#fff7d0';
const FL_Y = '#ffd33d';
const FL_O = '#ff8a1c';
const FL_R = '#e2480f';

const EMISSIVE: ReadonlySet<string> = new Set([VIS_T, VIS_B, FL_W, FL_Y, FL_O, FL_R]);

const make = (name: string, shape: Shape): GeneratedSpriteAtlas => makeVoxelAtlas(name, shape, { emissive: EMISSIVE });

/** Slightly varies plain armor so large flat areas read as plated, not flat-filled. */
const plated = (base: string, alt: string): Shape => (X, F, Z) =>
  hash3(Math.floor(X / 2), Math.floor(F / 2), Math.floor(Z / 2)) < 0.16 ? alt : base;

// ───────────────────────────── body: pelvis, torso, head, backpack ─────────────────────────────

export function createMechBodyAtlas(): GeneratedSpriteAtlas {
  const s = new Sculpt();

  // pelvis, belt, codpiece
  s.ell(0, -10.6, 0, 7.4, 4.4, 5.4, AR_D);
  s.box(-7.4, 7.4, -8.4, -6.8, -5.8, 5.8, AR_L);
  s.box(-1.8, 1.8, -8.4, -6.8, -6.4, -5.4, GR);
  s.box(-3.4, 3.4, -14.6, -9, -6.2, -4.6, AR);
  s.box(-0.5, 0.5, -14.6, -9, -6.4, -4.6, AR_X);
  // hip side plates
  s.ell(7, -10.4, 0, 2.4, 3.6, 4.4, AR);

  // ribbed abdomen: alternating layered plates, widening toward the chest
  for (let k = 0; k < 5; k++) {
    const f0 = -6.6 + k * 1.9;
    const w = 5.6 + k * 0.55;
    const depthZ = 4.6 + k * 0.2;
    s.box(-w, w, f0, f0 + 1.5, -depthZ - (k % 2) * 0.5, depthZ, k % 2 ? AR : AR_D);
  }

  // chest shell
  s.ell(0, 6.4, 0, 11, 8.6, 6.6, plated(AR, AR_D));
  // lower chest plate + sternum
  s.ell(0, 1.6, -3.4, 6.4, 2.6, 3.2, AR_D);
  s.box(-0.8, 0.8, 3, 12, -7.2, -4.8, AR_X);
  // big green pectoral plates (belly side) with dark rim
  s.ell(5.6, 7.6, -3.6, 6.1, 4.6, 4.0, AR_X, true);
  s.ell(5.6, 7.6, -4.0, 5.4, 4.0, 3.9, (_X, F, Z) => (F > 9.4 || Z < -6.4 ? GR_L : GR), true);
  // secondary lower-chest green patches
  s.ell(7.8, 3.0, -3.0, 2.2, 1.6, 2.0, GR_D, true);

  // trapezius + neck
  s.ell(0, 12.2, 0, 7.4, 2.8, 4.8, AR);
  s.cylF(0, 0, 2.6, 12, 15, AR_X);

  // pauldrons: domes flattened into caps above the shoulder joint (no disc on
  // the front: it read as an exposed joint disc from front three-quarter views
  // like yaw 240). The cap bottom stays above the joint so the bicep emerging
  // underneath breaks the dome silhouette instead of a perfect sphere showing.
  s.ell(11.6, 10.2, 1.6, 5.6, 5.2, 4.6, AR, true);
  s.ell(11.8, 10.2, 2.0, 4.8, 4.4, 4.2, AR_L, true);
  s.ell(11.4, 10.4, 4.4, 3.8, 3.4, 1.8, GR, true);
  s.ell(11.4, 10.8, 5.2, 2.4, 2.0, 1.2, GR_L, true);

  // helmet shell + jaw
  s.ell(0, 18.4, 0, 5.8, 6.2, 6.2, plated(AR, AR_D));
  s.ell(0, 15.6, -1.0, 4.4, 2.8, 4.6, AR_D);
  // ear discs
  s.cylX(18.2, 0.4, 2.2, 5.0, 6.6, AR_D, true);
  s.cylX(18.2, 0.4, 1.1, 6.2, 7.0, AR_X, true);
  // visor: dark rim, glowing split lens (yellow-green over cyan)
  s.ell(0, 18.6, -4.0, 5.3, 3.9, 3.6, AR_X);
  s.ell(0, 18.6, -4.3, 4.7, 3.2, 3.3, (_X, F) => (F > 18.9 ? VIS_T : VIS_B));
  // green forehead plate and stripe running over the helmet
  s.ell(0, 22.8, -3.2, 2.8, 1.8, 2.6, GR);
  s.box(-1.2, 1.2, 20.0, 24.2, -0.5, 6.7, GR_D);
  s.box(-0.6, 0.6, 20.0, 24.4, 3.0, 7.0, GR);

  // backpack: housing, twin jet nozzles pointing down the spine, whip antenna behind the right shoulder
  s.box(-7, 7, -3, 9.6, 5.4, 9.2, AR_D);
  s.box(-6, 6, 6.6, 8.0, 8.6, 9.8, GR_D);
  s.cylF(4.4, 7.4, 2.5, -5.4, -2.6, AR_X, true);
  s.cylF(4.4, 7.4, 1.6, -5.5, -4.8, AR_D, true);
  s.box(7.4, 8.8, 7, 19, 4.4, 6.0, AR_L);
  s.box(7.4, 8.8, 17, 19.6, 4.4, 6.0, GR);

  return make('mech-body', s.shape());
}

// ───────────────────────────── arms ─────────────────────────────

/** Upper arm along +F from the shoulder joint (length = upperArmLength). */
export function createMechUpperArmAtlas(): GeneratedSpriteAtlas {
  const L = MECH_JOINTS.upperArmLength;
  const s = new Sculpt();
  // no joint rings at either end: the shoulder disc hid inside the pauldron
  // dome and the elbow disc showed as a black oval in the bend; the plain
  // plated cylinder runs joint to joint instead
  s.cylF(0, 0, 3.1, 1.0, L + 0.4, plated(AR, AR_D));
  // layered green armor patch on the belly side
  s.cylF(0, 0, 3.4, 2.6, 8.6, (_X, F, Z) => (Z < -0.9 ? (F > 7.6 || F < 3.4 ? GR_D : GR) : null));
  // lit top plate on the back side
  s.box(-1.8, 1.8, 2.0, 9.0, 2.4, 3.5, AR_L);
  return make('mech-upperarm', s.shape());
}

/** Forearm gauntlet + clenched fist along +F from the elbow joint (hand at forearmLength). */
export function createMechForearmAtlas(): GeneratedSpriteAtlas {
  const L = MECH_JOINTS.forearmLength;
  const s = new Sculpt();
  // no elbow ring at the segment start: the joint sits inside the upper arm
  // end, so its cap disc must never show through from axial views
  s.cylF(0, 0, 3.0, 1.4, L - 3.2, plated(AR, AR_D)); // gauntlet (slimmed again: lower arm only)
  // green plate on the belly side of the gauntlet, dark bevel under it
  s.cylF(0, 0, 3.25, 2.4, L - 4.2, (_X, _F, Z) => (Z < -1.2 ? GR : null));
  s.cylF(0, 0, 3.25, 2.0, 2.6, (_X, _F, Z) => (Z < -1.2 ? GR_D : null));
  s.cylF(0, 0, 3.25, L - 4.6, L - 4.1, (_X, _F, Z) => (Z < -1.2 ? GR_D : null));
  // armored back-of-forearm with the thruster port
  s.box(-1.7, 1.7, 2.2, L - 4.4, 2.3, 3.3, AR_L);
  s.cylZ(0, 3.0, 1.0, 2.9, 3.7, AR_X);
  // wrist ring
  s.cylF(0, 0, 2.5, L - 3.4, L - 2.6, AR_X);
  // fist: compact block with finger grooves on the knuckle side, thumb on the belly side
  s.box(-2.2, 2.2, L - 2.4, L + 0.3, -2.4, 2.6, AR_D);
  s.box(-1.9, 1.9, L - 1.9, L + 0.1, -2.6, 2.4, (X, F, Z) => (Z < 0 && Math.abs(Math.round(X * 1.1)) % 2 === 1 && F > L - 1.4 ? AR_X : AR));
  s.box(-1.9, 1.9, L - 2.1, L - 0.1, 2.0, 2.7, AR_L); // knuckle plate
  s.box(-0.8, 0.8, L - 2.2, L - 0.3, -3.1, -2.1, AR_L); // thumb
  // palm thruster nozzle on the fist end
  s.cylF(0, 0, 1.2, L + 0.1, L + 0.6, AR_X);
  return make('mech-forearm', s.shape());
}

// ───────────────────────────── legs ─────────────────────────────

/** Thigh along +F from the hip joint (knee plate at the far end). */
export function createMechThighAtlas(): GeneratedSpriteAtlas {
  const L = MECH_JOINTS.thighLength;
  const s = new Sculpt();
  // no hip ring at the segment start (same joint-disc problem as the arms)
  s.cylF(0, 0.2, 4.6, 1.0, L - 0.4, plated(AR, AR_D));
  s.cylF(0, 0.2, 4.9, 3.4, 4.1, AR_D); // plate seam
  // green side patches (symmetric, so both legs share one atlas)
  s.cylF(0, 0.2, 5.0, 4.6, L - 1.6, (X, _F, Z) => (Math.abs(X) > 3.0 && Math.abs(Z) < 2.8 ? GR : null));
  // big green knee pad on the belly side with dark rim
  // (leg parts are pitched PI at the hip, flipping local Z, so the belly
  // side is authored at +Z here to land on the body's -Z front side)
  s.ell(0, L, 3.0, 5.4, 3.8, 3.9, AR_X);
  s.ell(0, L + 0.2, 3.3, 4.7, 3.1, 3.6, (_X, F) => (F > L + 1.9 ? GR_L : GR));
  return make('mech-thigh', s.shape());
}

/** Shin + jet boot along +F from the knee joint (nozzle at the far end = foot joint). */
export function createMechShinAtlas(): GeneratedSpriteAtlas {
  const L = MECH_JOINTS.shinLength;
  const s = new Sculpt();
  // no knee ring at the segment start (same joint-disc problem as the arms)
  s.cylF(0, 0.2, 3.8, 1.2, L - 2.0, plated(AR, AR_D));
  // calf armor on the back side, greave on the belly side
  // (authored with Z flipped from the body frame: the PI hip pitch flips it back)
  s.ell(0, 4.6, -2.4, 4.6, 4.6, 3.2, AR_D);
  s.box(-2.8, 2.8, 1.8, 8.2, 3.2, 4.8, AR_L);
  s.box(-1.0, 1.0, 2.6, 7.6, 4.6, 5.3, GR);
  // boot: ankle ring, heel-to-toe block (toe toward the body's front), green toe cap, sole thruster
  s.cylF(0, 0.2, 4.4, L - 3.0, L - 2.4, AR_X);
  s.box(-4.0, 4.0, L - 2.8, L + 0.2, -3.8, 8.6, AR_D);
  s.box(-3.4, 3.4, L - 2.4, L - 0.2, 7.0, 8.6, AR);
  s.box(-3.2, 3.2, L - 2.4, L - 0.4, 6.0, 8.8, GR);
  s.box(-3.6, 3.6, L - 0.4, L + 0.2, -3.6, 8.4, AR_X); // sole plate
  s.cylF(0, 0, 2.2, L - 0.4, L + 0.6, AR_X);
  s.cylF(0, 0, 1.3, L + 0.2, L + 0.7, AR_D);
  return make('mech-shin', s.shape());
}

// ───────────────────────────── thruster flame ─────────────────────────────

/**
 * Flame cone along +F from F = 0 (hand / boot / back jets). length and radius0 in voxels,
 * frame 0..2 selects a flicker variant. Palette: white-hot core -> yellow -> orange -> red embers.
 */
export function createMechFlameAtlas(length: number, radius0: number, frame: number): GeneratedSpriteAtlas {
  const shape: Shape = (X, F, Z) => {
    if (F < 0 || F > length) return null;
    const t = F / length;
    const wob = 0.72 + 0.5 * hash3(Math.floor(F / 2), frame, 11);
    const r = radius0 * (1 - Math.pow(t, 1.35)) * wob;
    const d = Math.hypot(Math.max(0, Math.abs(X) - 0.5), Math.max(0, Math.abs(Z) - 0.5));
    if (d > r - 0.2) return null;
    const core = d < r * 0.45;
    if (core && t < 0.3) return FL_W;
    if (t < 0.38) return core ? FL_Y : FL_O;
    if (t < 0.7) return core ? FL_O : hash3(Math.floor(X), Math.floor(F), frame) < 0.5 ? FL_O : FL_R;
    return hash3(Math.floor(X), Math.floor(F), frame) < 0.55 ? FL_R : FL_O;
  };
  return make(`mech-flame-${length}-${radius0}-${frame}`, shape);
}
