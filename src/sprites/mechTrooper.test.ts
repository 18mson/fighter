import { describe, expect, it } from 'vitest';
import { FOREARM_LENGTH, HIP_POS, SHIN_LENGTH, SHOULDER_POS, THIGH_LENGTH, UPPER_ARM_LENGTH } from '../entities/IronManKinematics';
import { createMechShinAtlas, createMechThighAtlas, MECH_JOINTS } from './MechTrooperSprite';
import { aimPitchViaBelly, blendPoseDef, MECH_POSES } from './MechTrooperModel';

describe('Mech Trooper joint layout', () => {
  it('matches IronManKinematics so the shared FK/IK can drive it', () => {
    expect(MECH_JOINTS.shoulderX).toBe(SHOULDER_POS.x);
    expect(MECH_JOINTS.shoulderF).toBe(SHOULDER_POS.f);
    expect(MECH_JOINTS.hipX).toBe(HIP_POS.x);
    expect(MECH_JOINTS.hipF).toBe(HIP_POS.f);
    expect(MECH_JOINTS.upperArmLength).toBe(UPPER_ARM_LENGTH);
    expect(MECH_JOINTS.forearmLength).toBe(FOREARM_LENGTH);
    expect(MECH_JOINTS.thighLength).toBe(THIGH_LENGTH);
    expect(MECH_JOINTS.shinLength).toBe(SHIN_LENGTH);
  });
});

/** Toxic-green plate voxels of an atlas near the segment centreline (|X| < 2). */
async function greenZ(make: () => ReturnType<typeof createMechShinAtlas>, fMin: number): Promise<number[]> {
  const { createCanvas, ImageData } = await import('@napi-rs/canvas');
  const g = globalThis as any;
  const prevDocument = g.document;
  g.document = { createElement: (_t: string) => createCanvas(2, 2) };
  const ctx2d = (createCanvas(2, 2) as any).getContext('2d');
  if (!ctx2d.createImageData) ctx2d.createImageData = (w: number, h: number) => new ImageData(w, h);
  try {
    const atlas = make();
    const ctx = atlas.canvas.getContext('2d') as any;
    const px = ctx.getImageData(0, 0, atlas.canvas.width, atlas.canvas.height).data as Uint8ClampedArray;
    const zs: number[] = [];
    for (let iz = 0; iz < 24; iz++) {
      for (let iy = 0; iy < 64; iy++) {
        const F = -(iy - 32 + 0.5);
        if (F < fMin) continue;
        for (let ix = 0; ix < 64; ix++) {
          const X = ix - 32 + 0.5;
          if (Math.abs(X) >= 2) continue;
          const i = (iy * atlas.canvas.width + iz * 64 + ix) * 4;
          // GR = #3db31b (61, 179, 27): knee pad and toe cap plates
          if (px[i] === 61 && px[i + 1] === 179 && px[i + 2] === 27) zs.push(iz - 12);
        }
      }
    }
    return zs;
  } finally {
    if (prevDocument === undefined) delete g.document;
    else g.document = prevDocument;
  }
}

describe('Mech cruise/boost poses', () => {
  it('cruise hangs humanoid with hand thrusters dark; boost sweeps arms back into a slight dive', () => {
    const { cruise, hover, fly } = MECH_POSES;
    expect(cruise.hand).toBe(0);
    expect(fly.hand).toBe(1);
    // Cruise: head raised above the leg line, bent elbows, slight knee bend.
    expect(cruise.bodyPitch).toBeGreaterThan(0);
    expect(cruise.bodyPitch).toBeLessThan(hover.bodyPitch);
    expect(cruise.armElbow).toBeGreaterThan(0.8);
    expect(cruise.knee).toBeGreaterThan(0.1);
    expect(cruise.knee).toBeLessThan(0.45);
    // Boost: arms swept straight back (near-straight), body levelled toward
    // prone for the dive but head still above the leg line (never a bow).
    expect(Math.abs(fly.armPitch - Math.PI)).toBeLessThan(0.2);
    expect(fly.armElbow).toBeLessThan(0.2);
    expect(fly.bodyPitch).toBeGreaterThan(0);
    expect(fly.bodyPitch).toBeLessThan(cruise.bodyPitch);
  });
});

describe('Mech pose blending', () => {
  it('is the identity at both ends and smooth in between', () => {
    expect(blendPoseDef(MECH_POSES.fly, MECH_POSES.hover, 0)).toEqual(MECH_POSES.fly);
    expect(blendPoseDef(MECH_POSES.fly, MECH_POSES.hover, 1)).toEqual(MECH_POSES.hover);
    const mid = blendPoseDef(MECH_POSES.fly, MECH_POSES.hover, 0.5);
    expect(mid.bodyPitch).toBeCloseTo((MECH_POSES.fly.bodyPitch + MECH_POSES.hover.bodyPitch) / 2);
    expect(blendPoseDef(MECH_POSES.fly, MECH_POSES.hover, -1)).toEqual(MECH_POSES.fly);
    expect(blendPoseDef(MECH_POSES.fly, MECH_POSES.hover, 2)).toEqual(MECH_POSES.hover);
  });
});

describe('Mech aim pitch routing', () => {
  const TAU = Math.PI * 2;
  const midSin = (from: number, to: number): number => Math.sin((from + to) / 2);

  it('swings forward aims through the belly (below), not over the back', () => {
    // Forward aim solution is ~0; cruise/fly pose pitches sit past PI.
    const cruiseAim = aimPitchViaBelly(MECH_POSES.cruise.armPitch, -0.07);
    expect(cruiseAim).toBeCloseTo(TAU - 0.07);
    expect(midSin(MECH_POSES.cruise.armPitch, cruiseAim)).toBeLessThan(0);
    // Fly pose is ~180° from forward either way; belly must still win.
    const flyAim = aimPitchViaBelly(MECH_POSES.fly.armPitch, -0.07);
    expect(flyAim).toBeCloseTo(TAU - 0.07);
    expect(midSin(MECH_POSES.fly.armPitch, flyAim)).toBeLessThan(0);
  });

  it('keeps the same pointing direction and the shortest path when clearly shorter', () => {
    for (const [from, aim] of [
      [MECH_POSES.cruise.armPitch, 1.57],
      [MECH_POSES.cruise.armPitch, -2.5],
      [MECH_POSES.fly.armPitch, 0.8],
      [3.0, 3.0],
    ] as const) {
      const picked = aimPitchViaBelly(from, aim);
      expect(Math.cos(picked)).toBeCloseTo(Math.cos(aim));
      expect(Math.sin(picked)).toBeCloseTo(Math.sin(aim));
    }
    // Straight-up target: direct route is much shorter, keep it.
    expect(aimPitchViaBelly(MECH_POSES.cruise.armPitch, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    // Back-down target: already near the cruise hang, tiny travel via +2π twin.
    expect(aimPitchViaBelly(MECH_POSES.cruise.armPitch, -2.5)).toBeCloseTo(TAU - 2.5);
  });
});

describe('Mech Trooper leg orientation', () => {
  // Leg parts render with a PI hip pitch, which flips local Z: front features
  // (knee pad, toe cap) must be authored at +Z so they land on the body's
  // front (-Z) side instead of pointing backwards.
  it('puts the knee pad and toe cap on the front side', async () => {
    const knee = await greenZ(createMechThighAtlas, MECH_JOINTS.thighLength - 2.5);
    const toe = await greenZ(createMechShinAtlas, MECH_JOINTS.shinLength - 3);
    expect(knee.length).toBeGreaterThan(0);
    expect(toe.length).toBeGreaterThan(0);
    const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
    expect(mean(knee)).toBeGreaterThan(2);
    expect(mean(toe)).toBeGreaterThan(5);
    expect(Math.max(...toe)).toBeGreaterThan(7);
  });
});
