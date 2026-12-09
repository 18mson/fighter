import { describe, expect, it } from 'vitest';
import { CloudField } from './CloudGenerator';
import { CARRIER_CARVE_PROFILE, JET_CARVE_PROFILE, forEachCarveSample } from './CloudCarve';
import { CLOUD_VS, CloudVolume, HEAL_DELAY, HEAL_SPREAD, HP_FULL, HP_MIN } from './CloudVoxels';
import { makeRasterCamera, rasterizeCloud, resetBand, type RasterBand } from './CloudRaster';

function isolated() {
  const cf = new CloudField(421337, 30);
  const clouds = cf.getClouds() as unknown as {
    velocityX: number;
    velocityY: number;
    position: { x: number; y: number; z: number };
    boundRx: number;
  }[];
  clouds.forEach((c, i) => {
    c.velocityX = 0;
    c.velocityY = 0;
    c.position.x = 3000 + i * 10;
    c.position.y = 3000;
  });
  const cloud = cf.getClouds()[0];
  cloud.position.x = 0;
  cloud.position.y = 0;
  cloud.position.z = 150;
  const vol = cf.ensureVolume(cloud);
  masks.set(vol, Uint8Array.from(vol.base.hp));
  return { cf, cloud, vol };
}

/** hp of every voxel when the cloud was pristine, to tell "removed" apart from "never cloud". */
const masks = new WeakMap<CloudVolume, Uint8Array>();

function fly(cf: CloudField, cloud: { position: { x: number; y: number; z: number } }, ox: number, oz: number, opts: { speed?: number; profile?: typeof JET_CARVE_PROFILE; roll?: number } = {}) {
  const speed = opts.speed ?? 190;
  const dt = 1 / 60;
  for (let y = cloud.position.y - 160; y < cloud.position.y + 160; y += speed * dt) {
    forEachCarveSample(
      { position: { x: cloud.position.x + ox, y, z: cloud.position.z + oz }, yaw: 0, pitch: 0, roll: opts.roll ?? 0 },
      opts.profile ?? JET_CARVE_PROFILE,
      (i, x, yy, z, r) => cf.carve(16 + i, x, yy, z, r)
    );
    cf.update(dt);
  }
}

const solid = (h: number) => h >= HP_MIN;
const removedCount = (v: CloudVolume) => {
  const m = masks.get(v) as Uint8Array;
  let n = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > 0 && v.base.hp[i] === 0) n++;
  return n;
};
const partialCount = (v: CloudVolume) => {
  const m = masks.get(v) as Uint8Array;
  let n = 0;
  for (let i = 0; i < m.length; i++) if (m[i] > 0 && v.base.hp[i] >= HP_MIN && v.base.hp[i] < HP_FULL) n++;
  return n;
};

describe('stacked voxel clouds', () => {
  it('builds terraced layers: each cloud narrows with height and has a flat floor', () => {
    const { vol } = isolated();
    const L = vol.base;
    const perLayer: number[] = [];
    for (let k = 0; k < L.nz; k++) {
      let n = 0;
      for (let ij = 0; ij < L.nx * L.ny; ij++) if (solid(L.hp[ij + k * L.nx * L.ny])) n++;
      perLayer.push(n);
    }
    const widest = Math.max(...perLayer);
    expect(perLayer.findIndex((n) => n === widest)).toBeLessThan(L.nz * 0.5); // widest part is low
    expect(perLayer[L.nz - 1]).toBeLessThan(widest * 0.3); // narrow crown
    expect(perLayer[0]).toBeGreaterThan(widest * 0.25); // flat floor
    expect(vol.solidCount()).toBeGreaterThan(2000);
  });

  it('is deterministic for a seed', () => {
    const a = new CloudField(77, 6);
    const b = new CloudField(77, 6);
    a.getClouds().forEach((c, i) => {
      const va = a.ensureVolume(c);
      const vb = b.ensureVolume(b.getClouds()[i]);
      expect(Array.from(va.base.hp)).toEqual(Array.from(vb.base.hp));
    });
  });

  it('keeps mip levels coarser but covering the same footprint', () => {
    const { vol } = isolated();
    expect(vol.levels.length).toBe(3);
    expect(vol.levels[1].vs).toBe(CLOUD_VS * 2);
    expect(vol.levels[2].vs).toBe(CLOUD_VS * 4);
    const surf = (l: typeof vol.base) => l.faces.reduce((n, f) => n + (f ? 1 : 0), 0);
    expect(surf(vol.levels[1])).toBeLessThan(surf(vol.levels[0]));
    expect(surf(vol.levels[2])).toBeLessThan(surf(vol.levels[1]));
  });
});

describe('gradual per-pixel erosion', () => {
  it('a fast pass leaves a ragged edge: some voxels gone, many only damaged', () => {
    const { cf, cloud, vol } = isolated();
    const before = vol.solidCount();
    fly(cf, cloud, 0, 6);
    expect(removedCount(vol)).toBeGreaterThan(5);
    expect(partialCount(vol)).toBeGreaterThan(removedCount(vol) * 0.3); // dissolving rim, not a hard cut
    expect(vol.solidCount()).toBeGreaterThan(before * 0.8); // the cloud is eroded, not destroyed
  });

  it('is gradual: brief contact only damages, sustained contact removes', () => {
    const { vol } = isolated();
    const L = vol.base;
    // pick a solid voxel near the middle of the cloud
    let target = -1;
    for (let idx = Math.floor(L.hp.length / 2); idx < L.hp.length; idx++) {
      if (solid(L.hp[idx])) {
        target = idx;
        break;
      }
    }
    const k = Math.floor(target / (L.nx * L.ny));
    const rem = target - k * L.nx * L.ny;
    const j = Math.floor(rem / L.nx);
    const i = rem - j * L.nx;
    const lx = vol.ox + (i + 0.5) * L.vs;
    const ly = vol.oy + (j + 0.5) * L.vs;
    const lz = vol.oz + (k + 0.5) * L.vs;
    vol.erodeSphere(lx, ly, lz, 12, 1 / 60);
    expect(L.hp[target]).toBeLessThan(HP_FULL);
    expect(solid(L.hp[target])).toBe(true); // one frame does not delete it
    for (let f = 0; f < 30; f++) vol.erodeSphere(lx, ly, lz, 12, 1 / 60);
    expect(L.hp[target]).toBe(0);
  });

  it('is frame-rate independent', () => {
    const run = (dt: number) => {
      const { vol } = isolated();
      const L = vol.base;
      const cx = vol.ox + (L.nx / 2) * L.vs;
      const cy = vol.oy + (L.ny / 2) * L.vs;
      const cz = vol.oz + (L.nz / 3) * L.vs;
      for (let t = 0; t < 0.2; t += dt) vol.erodeSphere(cx, cy, cz, 14, dt);
      return removedCount(vol) + partialCount(vol) * 0.01;
    };
    const a = run(1 / 30);
    const b = run(1 / 120);
    expect(Math.abs(a - b) / Math.max(a, b)).toBeLessThan(0.25);
  });

  it('erodes at the side and the crown just as well (anywhere)', () => {
    const side = isolated();
    fly(side.cf, side.cloud, side.cloud.boundRx * 0.6, 6);
    const crown = isolated();
    fly(crown.cf, crown.cloud, 0, 30);
    expect(removedCount(side.vol) + partialCount(side.vol)).toBeGreaterThan(5);
    expect(removedCount(crown.vol) + partialCount(crown.vol)).toBeGreaterThan(5);
    // the side pass left the centre column alone
    const L = side.vol.base;
    const ci = Math.floor((0 - side.vol.ox) / L.vs);
    const cj = Math.floor((0 - side.vol.oy) / L.vs);
    const m = masks.get(side.vol) as Uint8Array;
    for (let k = 0; k < L.nz; k++) {
      const idx = ci + cj * L.nx + k * L.nx * L.ny;
      if (m[idx] > 0) expect(L.hp[idx]).toBe(HP_FULL);
    }
  });

  it('keeps face masks correct through incremental erosion and healing', () => {
    const { cf, cloud, vol } = isolated();
    fly(cf, cloud, 0, 6);
    const snap = Uint8Array.from(vol.base.faces);
    vol.recomputeAllFaces();
    expect(Array.from(vol.base.faces)).toEqual(Array.from(snap));
    for (let t = 0; t < 12; t += 1 / 30) cf.update(1 / 30);
    const snap2 = Uint8Array.from(vol.base.faces);
    vol.recomputeAllFaces();
    expect(Array.from(vol.base.faces)).toEqual(Array.from(snap2));
  });

  it('regrows pixel by pixel until fully healed', () => {
    const { cf, cloud, vol } = isolated();
    fly(cf, cloud, 0, 6);
    const start = removedCount(vol);
    expect(start).toBeGreaterThan(0);
    for (let t = 0; t < HEAL_DELAY + HEAL_SPREAD * 0.5; t += 1 / 30) cf.update(1 / 30);
    const mid = removedCount(vol);
    expect(mid).toBeLessThan(start); // closing gradually...
    expect(mid).toBeGreaterThan(0); // ...not all at once
    for (let t = 0; t < 30; t += 1 / 30) cf.update(1 / 30);
    expect(vol.erodedCount).toBe(0);
    expect(removedCount(vol)).toBe(0);
    expect(Array.from(vol.base.hp)).toEqual(Array.from(masks.get(vol) as Uint8Array));
  });

  it('the carrier boss erodes a much wider swath than a jet', () => {
    const a = isolated();
    fly(a.cf, a.cloud, 0, 8);
    const b = isolated();
    fly(b.cf, b.cloud, 0, 8, { profile: CARRIER_CARVE_PROFILE, speed: 120 });
    expect(removedCount(b.vol)).toBeGreaterThan(removedCount(a.vol) * 1.5);
  });

  it('wing samples tilt with the aircraft roll', () => {
    const wing = (roll: number) => {
      let r: number[] = [];
      forEachCarveSample({ position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, roll }, JET_CARVE_PROFILE, (i, x, _y, z) => {
        if (i === 2) r = [x, z];
      });
      return r;
    };
    expect(Math.abs(wing(0)[0])).toBeGreaterThan(10);
    expect(Math.abs(wing(0)[1])).toBeLessThan(1);
    expect(Math.abs(wing(Math.PI / 2)[0])).toBeLessThan(1);
    expect(Math.abs(wing(Math.PI / 2)[1])).toBeGreaterThan(10);
  });

  it('thins the fog inside an eroded tunnel but never removes it entirely', () => {
    const { cf, cloud, vol } = isolated();
    const cam = { x: 0, y: 0, z: 156 };
    const whole = cf.getCameraImmersion(cam);
    expect(whole).toBeGreaterThan(0);
    for (let f = 0; f < 40; f++) vol.erodeSphere(cam.x - cloud.position.x, cam.y - cloud.position.y, cam.z - cloud.position.z, 20, 1 / 60);
    const inTunnel = cf.getCameraImmersion(cam);
    expect(inTunnel).toBeLessThan(whole);
    expect(inTunnel).toBeGreaterThan(whole * 0.3);
  });
});

describe('stack rasterizer', () => {
  const W = 192;
  const H = 108;
  const newBand = (): RasterBand => {
    const b: RasterBand = { buf: new Uint32Array(W * H), minX: 0, minY: 0, maxX: -1, maxY: -1, count: 0 };
    resetBand(b);
    return b;
  };
  const cam = (yaw = 0) =>
    makeRasterCamera({ position: { x: 0, y: -150, z: 200 }, yaw, pitch: 0.25, roll: 0, focalLength: 100 }, W, H, 8);
  const pal = Uint32Array.from([0xff886644, 0xffccaa88, 0xffeeddcc, 0xffffffff]);
  const lit = (b: RasterBand) => b.buf.reduce((n, v) => n + (v ? 1 : 0), 0);
  const draw = (vol: CloudVolume, c: { x: number; y: number; z: number }, bands: RasterBand[], splits: number[] | null, yaw = 0) =>
    rasterizeCloud(vol.base, { x: c.x + vol.ox, y: c.y + vol.oy, z: c.z + vol.oz }, cam(yaw), pal, bands, splits);

  it('draws a cloud with a lit top ledge and shaded walls', () => {
    const { cloud, vol } = isolated();
    const b = newBand();
    draw(vol, { x: 0, y: 0, z: 150 }, [b], null);
    expect(b.count).toBeGreaterThan(300);
    expect(lit(b)).toBeGreaterThan(1500);
    const colours = new Set(Array.from(b.buf).filter((v) => v));
    expect(colours.has(pal[3])).toBe(true); // top
    expect(colours.size).toBeGreaterThanOrEqual(3); // top + at least two wall tones
    void cloud;
  });

  it('has no hairline gaps at any camera yaw', () => {
    const { vol } = isolated();
    for (const yaw of [0, 0.4, 0.785, 1.2]) {
      const b = newBand();
      draw(vol, { x: 0, y: 0, z: 150 }, [b], null, yaw);
      // inside the silhouette, an unlit pixel with lit pixels both left and right = a gap
      let gaps = 0;
      for (let y = b.minY; y <= b.maxY; y++) {
        for (let x = b.minX + 2; x < b.maxX - 1; x++) {
          if (!b.buf[y * W + x] && b.buf[y * W + x - 1] && b.buf[y * W + x + 1] && b.buf[y * W + x - 2] && b.buf[y * W + x + 2]) gaps++;
        }
      }
      expect(gaps).toBeLessThan(20);
    }
  });

  it('draws fewer pixels once voxels are eroded', () => {
    const { cf, cloud, vol } = isolated();
    const a = newBand();
    draw(vol, { x: 0, y: 0, z: 150 }, [a], null);
    fly(cf, cloud, 0, 6, { profile: CARRIER_CARVE_PROFILE });
    const b = newBand();
    draw(vol, { x: 0, y: 0, z: 150 }, [b], null);
    expect(lit(b)).toBeLessThan(lit(a));
  });

  it('splits the cloud into depth bands around an aircraft', () => {
    const { vol } = isolated();
    const near = newBand();
    const far = newBand();
    draw(vol, { x: 0, y: 0, z: 150 }, [near, far], [150]);
    expect(near.count).toBeGreaterThan(0);
    expect(far.count).toBeGreaterThan(0);
    const all = newBand();
    draw(vol, { x: 0, y: 0, z: 150 }, [all], null);
    expect(near.count + far.count).toBe(all.count);
  });
});
