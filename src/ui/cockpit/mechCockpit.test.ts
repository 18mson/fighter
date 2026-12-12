import { describe, expect, it } from 'vitest';
import type { CockpitData } from './CockpitRenderer';
import { EMPTY_INCOMING_STATUS } from '../../entities/MissileSystem';
import { MechCockpitRenderer, mechHandPodState } from './MechCockpitRenderer';
import { pxLine } from './cockpitPixels';
import { CameraController } from '../../camera/CameraController';
import { CockpitCamera } from '../../camera/CockpitCamera';
import { MechCockpitCamera } from '../../camera/MechCockpitCamera';

function baseData(overrides: Partial<CockpitData> = {}): CockpitData {
  return {
    character: 'mech-trooper',
    mechHands: {
      left: { aim: 0.5, cooldown: 0 },
      right: { aim: 0, cooldown: 1.2 },
    },
    aircraft: {
      position: { x: 0, y: 0, z: 300 },
      velocity: { x: 0, y: 100, z: 0 },
      yaw: 0.3,
      pitch: 0.05,
      roll: -0.08,
      speed: 180,
      throttle: 0.7,
      boost: 0.6,
      isBoosting: false,
      health: 80,
      altitudeAboveGround: 120,
      barrelRollTimer: 0,
      barrelRollDuration: 0,
      barrelRollDir: 1,
    },
    camera: {
      position: { x: 0, y: -10, z: 306 },
      yaw: 0.3,
      pitch: 0.05,
      roll: 0,
      focalLength: 219,
    },
    timeSec: 12.34,
    maxHealth: 100,
    level: 2,
    killsInLevel: 3,
    killsRequired: 5,
    empUnlocked: true,
    empCooldown: 0,
    repairUnlocked: false,
    repairCooldown: 0,
    cannonEnergy: 0.8,
    cannonOverheated: false,
    missileCooldown: 0,
    lockProgress: 0.4,
    lockTargetPosition: { x: 0, y: 500, z: 300 },
    lock2Progress: 0,
    lock2TargetPosition: null,
    incoming: EMPTY_INCOMING_STATUS,
    evadeReady: true,
    blips: [{ dx: 200, dy: 600, kind: 'enemy' }],
    thermalTargets: [],
    ...overrides,
  };
}

describe('mech hand pod state', () => {
  it('classifies aiming, cooldown, and ready hands', () => {
    expect(mechHandPodState({ aim: 0.5, cooldown: 0 })).toBe('aiming');
    expect(mechHandPodState({ aim: 0, cooldown: 1.2 })).toBe('cooldown');
    expect(mechHandPodState({ aim: 0, cooldown: 0 })).toBe('ready');
  });

  it('prioritises aiming over a stale cooldown value', () => {
    expect(mechHandPodState({ aim: 0.1, cooldown: 2 })).toBe('aiming');
  });
});

describe('pxLine', () => {
  it('draws horizontal, vertical, and diagonal lines that stay between their endpoints', async () => {
    const { createCanvas } = await import('@napi-rs/canvas');
    const canvas = createCanvas(64, 64) as any;
    const ctx = canvas.getContext('2d');
    pxLine(ctx, 4, 4, 40, 4, '#ffffff');
    pxLine(ctx, 4, 10, 4, 46, '#ffffff');
    pxLine(ctx, 10, 10, 42, 42, '#ffffff');
    const px = ctx.getImageData(0, 0, 64, 64).data as Uint8ClampedArray;
    const lit = (x: number, y: number) => px[(y * 64 + x) * 4 + 3] > 0;
    expect(lit(40, 4)).toBe(true);
    expect(lit(4, 46)).toBe(true);
    expect(lit(42, 42)).toBe(true);
    // Nothing past the far endpoint of the vertical or diagonal lines.
    expect(lit(50, 10)).toBe(false);
    expect(lit(55, 55)).toBe(false);
    expect(lit(30, 60)).toBe(false);
  });
});

describe('mech cockpit camera rig', () => {
  it('keeps the jet seat by default and swaps to the raised mech head rig', () => {
    const aircraft = baseData().aircraft;
    const jetSeat = new CockpitCamera().computeTarget(aircraft);
    const mechHead = new MechCockpitCamera().computeTarget(aircraft);
    // Head sits higher than the jet seat and damps roll harder.
    expect(mechHead.position.z).toBeGreaterThan(jetSeat.position.z);
    expect(Math.abs(mechHead.roll)).toBeLessThan(Math.abs(jetSeat.roll));

    const controller = new CameraController();
    controller.setMode('cockpit');
    controller.snapToTarget(aircraft);
    expect(controller.getState().position.z).toBeCloseTo(jetSeat.position.z, 5);

    controller.setCharacter('mech-trooper');
    controller.snapToTarget(aircraft);
    expect(controller.getState().position.z).toBeCloseTo(mechHead.position.z, 5);
  });
});

describe('MechCockpitRenderer', () => {
  it('renders a visor frame with an open centre viewport', async () => {
    const { createCanvas, ImageData } = await import('@napi-rs/canvas');
    const g = globalThis as any;
    const prevDocument = g.document;
    g.document = {
      createElement: (_t: string) => {
        const cv = createCanvas(2, 2) as any;
        const ctx = cv.getContext('2d');
        if (ctx && !ctx.createImageData) ctx.createImageData = (w: number, h: number) => new ImageData(w, h);
        return cv;
      },
    };
    try {
      const W = 768;
      const H = 432;
      const canvas = createCanvas(W, H) as any;
      const ctx = canvas.getContext('2d');
      expect(ctx).toBeTruthy();
      new MechCockpitRenderer().render(ctx, baseData());

      const px = ctx.getImageData(0, 0, W, H).data as Uint8ClampedArray;
      const at = (x: number, y: number) => {
        const i = (y * W + x) * 4;
        return [px[i], px[i + 1], px[i + 2], px[i + 3]];
      };
      const opaqueCount = (x0: number, y0: number, x1: number, y1: number) => {
        let n = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (at(x, y)[3] > 0) n++;
        return n;
      };

      // Brow band (top) and chin guard (bottom) are solid frame.
      expect(opaqueCount(300, 4, 470, 26)).toBeGreaterThan(2000);
      expect(opaqueCount(300, H - 26, 470, H - 4)).toBeGreaterThan(2000);
      // Centre of the viewport stays open for the world and the evade ring.
      expect(opaqueCount(W / 2 - 30, H / 2 - 40, W / 2 + 30, H / 2 + 40)).toBeLessThan(400);
    } finally {
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
    }
  });
});
