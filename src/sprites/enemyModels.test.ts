import { describe, expect, it } from 'vitest';
import { BOSS_VISUALS, ENEMY_VISUALS, type EnemyVisualDef } from './EnemyModels';
import type { EnemyKindId } from '../sim/enemies/EnemyKinds';
import type { Shape } from './VoxelKit';

/** Voxel centers of the 64x64x24 VoxelKit frame, exactly as makeVoxelAtlas samples them. */
const XS: number[] = Array.from({ length: 64 }, (_, i) => i - 32 + 0.5);
const FS: number[] = Array.from({ length: 64 }, (_, i) => -(i - 32 + 0.5));
const ZS: number[] = Array.from({ length: 24 }, (_, i) => i - 12);

interface Metrics {
  count: number;
  span: number;
  len: number;
  height: number;
}

function metrics(shape: Shape): Metrics {
  let count = 0;
  let minX = Infinity, maxX = -Infinity, minF = Infinity, maxF = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const X of XS) {
    for (const F of FS) {
      for (const Z of ZS) {
        if (!shape(X, F, Z)) continue;
        count++;
        if (X < minX) minX = X;
        if (X > maxX) maxX = X;
        if (F < minF) minF = F;
        if (F > maxF) maxF = F;
        if (Z < minZ) minZ = Z;
        if (Z > maxZ) maxZ = Z;
      }
    }
  }
  return {
    count,
    span: maxX - minX + 1,
    len: maxF - minF + 1,
    height: maxZ - minZ + 1,
  };
}

/** F-range occupied at the wingtips (|X| in [24, 28]): wide for a delta, narrow for a crescent. */
function tipChord(shape: Shape): number {
  let minF = Infinity, maxF = -Infinity;
  for (const X of XS) {
    if (Math.abs(X) < 24 || Math.abs(X) > 28) continue;
    for (const F of FS) {
      for (const Z of ZS) {
        if (!shape(X, F, Z)) continue;
        if (F < minF) minF = F;
        if (F > maxF) maxF = F;
      }
    }
  }
  return maxF - minF;
}

const KINDS: EnemyKindId[] = [
  'interceptor',
  'striker',
  'laser_gunner',
  'lancer',
  'aegis',
  'warder',
  'drone',
  'gunship',
  'weaver',
];

describe('enemy silhouettes (Fase 1)', () => {
  const m = new Map<string, Metrics>();
  for (const kind of KINDS) m.set(kind, metrics(ENEMY_VISUALS[kind].shape));
  m.set('boss:bulwark', metrics(BOSS_VISUALS.bulwark!.shape));
  m.set('boss:specter', metrics(BOSS_VISUALS.specter!.shape));

  it('every kind and bespoke boss has a non-empty, bounded shape', () => {
    for (const [name, mm] of m) {
      expect(mm.count, name).toBeGreaterThan(200);
      expect(mm.span, name).toBeLessThanOrEqual(64);
      expect(mm.len, name).toBeLessThanOrEqual(64);
      expect(mm.height, name).toBeLessThanOrEqual(24);
    }
  });

  it('no two silhouettes share the same bounding signature', () => {
    const sigs = new Map<string, string>();
    for (const [name, mm] of m) {
      const sig = `${mm.span}x${mm.len}x${mm.height}`;
      expect(sigs.has(sig), `${name} collides with ${sigs.get(sig)} on ${sig}`).toBe(false);
      sigs.set(sig, name);
    }
  });

  it('drone is a small quad pod craft, not a fighter', () => {
    const drone = m.get('drone')!;
    expect(drone.span).toBeLessThan(25);
    expect(drone.len).toBeLessThan(20);
    expect(drone.count).toBeLessThan(m.get('interceptor')!.count * 0.5);
  });

  it('laser_gunner reads tall and narrow (sail fin), interceptor reads as a wide delta', () => {
    const laser = m.get('laser_gunner')!;
    expect(laser.height).toBeGreaterThanOrEqual(14);
    expect(laser.span).toBeLessThanOrEqual(36);
    expect(m.get('interceptor')!.span).toBeGreaterThanOrEqual(50);
  });

  it('aegis panels give it near-full height; warder stays a short dense block', () => {
    expect(m.get('aegis')!.height).toBeGreaterThanOrEqual(19);
    const warder = m.get('warder')!;
    expect(warder.len).toBeLessThan(46);
    expect(warder.count).toBeGreaterThan(5000);
    expect(warder.len).toBeGreaterThan(m.get('aegis')!.len);
  });

  it('lancer is the widest regular kind; bulwark is larger still', () => {
    expect(m.get('lancer')!.span).toBeGreaterThanOrEqual(58);
    expect(m.get('boss:bulwark')!.count).toBeGreaterThan(m.get('lancer')!.count);
  });

  it('gunship is wider and much shorter than the lancer; weaver is a short crescent', () => {
    const gunship = m.get('gunship')!;
    const lancer = m.get('lancer')!;
    expect(gunship.span).toBeGreaterThanOrEqual(60);
    expect(gunship.len).toBeLessThan(lancer.len - 8);
    const weaver = m.get('weaver')!;
    expect(weaver.len).toBeLessThan(40);
    expect(weaver.span).toBeGreaterThanOrEqual(50);
    expect(weaver.len).toBeLessThan(m.get('boss:specter')!.len - 15);
  });

  it('specter crescent tips are narrower than the interceptor delta tips', () => {
    const spec = tipChord(BOSS_VISUALS.specter!.shape);
    const dart = tipChord(ENEMY_VISUALS.interceptor.shape);
    expect(spec).toBeLessThan(dart - 3);
  });
});

describe('enemy visual registry', () => {
  it('covers every kind with flame config consistent with its shape', () => {
    for (const kind of KINDS) {
      const def: EnemyVisualDef = ENEMY_VISUALS[kind];
      expect(def, kind).toBeDefined();
      expect(def.palette, kind).toBeDefined();
      if (kind === 'drone') {
        expect(def.flames).toBe(false);
        expect(def.flameLevel).toBe(0);
      } else {
        expect(def.flameLevel, kind).toBeGreaterThanOrEqual(1);
        expect(def.flames, kind).not.toBe(false);
      }
      if (kind === 'gunship') {
        expect(def.flames).not.toBe(false);
        if (def.flames !== false) expect(def.flames.xs).toHaveLength(4); // quad engines
      }
      if (kind === 'weaver') {
        expect(def.flames).not.toBe(false);
        if (def.flames !== false) expect(def.flames.xs).toHaveLength(3); // twin rings + center
      }
    }
    expect(BOSS_VISUALS.bulwark).toBeDefined();
    expect(BOSS_VISUALS.specter).toBeDefined();
    expect(BOSS_VISUALS.carrier).toBeUndefined();
    expect(BOSS_VISUALS.final).toBeUndefined();
  });

  it('warder has its own palette, not the aegis palette', () => {
    expect(ENEMY_VISUALS.warder.palette).not.toBe(ENEMY_VISUALS.aegis.palette);
    expect(ENEMY_VISUALS.warder.palette.hullMid).not.toBe(ENEMY_VISUALS.aegis.palette.hullMid);
  });

  it('gunship and weaver have their own palettes (Fase 3)', () => {
    expect(ENEMY_VISUALS.gunship.palette).not.toBe(ENEMY_VISUALS.lancer.palette);
    expect(ENEMY_VISUALS.gunship.palette.hullMid).not.toBe(ENEMY_VISUALS.lancer.palette.hullMid);
    expect(ENEMY_VISUALS.weaver.palette).not.toBe(ENEMY_VISUALS.laser_gunner.palette);
    expect(ENEMY_VISUALS.weaver.palette.hullMid).not.toBe(ENEMY_VISUALS.laser_gunner.palette.hullMid);
  });
});
