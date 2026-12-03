import { describe, expect, it } from 'vitest';
import { CameraController } from '../camera/CameraController';
import { projectPoint } from '../engine/Projection';
import { createInitialAircraftState, stepAircraftPhysics } from '../entities/AircraftPhysics';
import { EjectionSequence } from '../entities/EjectionSequence';
import type { CameraState } from '../types';
import { lerpAngle, shortestAngleDelta } from '../utils/MathUtils';
import { generateIslandChunk, selectTerrainLod } from '../world/IslandGenerator';
import { SeededRandom } from './Random';

describe('SeededRandom', () => {
  it('returns repeatable sequences for the same seed', () => {
    const a = new SeededRandom(12345);
    const b = new SeededRandom(12345);
    for (let i = 0; i < 20; i++) {
      expect(a.next()).toBe(b.next());
    }
  });
});

describe('IslandGenerator', () => {
  it('produces identical heightmaps and IDs for the same seed', () => {
    const c1 = generateIslandChunk(421337, 32, 18);
    const c2 = generateIslandChunk(421337, 32, 18);
    expect(c1.id).toBe(c2.id);
    expect(c1.heightmap).toEqual(c2.heightmap);
  });

  it('produces different heightmaps for different seeds', () => {
    const c1 = generateIslandChunk(421337, 32, 18);
    const c2 = generateIslandChunk(999999, 32, 18);
    expect(c1.heightmap).not.toEqual(c2.heightmap);
  });

  it('selects near, medium, and far terrain LOD levels by depth', () => {
    expect(selectTerrainLod(300)).toBe('near');
    expect(selectTerrainLod(1200)).toBe('medium');
    expect(selectTerrainLod(2200)).toBe('far');
  });
});

describe('Projection', () => {
  const baseCamera: CameraState = {
    position: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    focalLength: 340,
  };

  it('culls points at zero depth or behind the near plane', () => {
    expect(projectPoint({ x: 0, y: 0, z: 0 }, baseCamera).visible).toBe(false);
    expect(projectPoint({ x: 0, y: -50, z: 0 }, baseCamera).visible).toBe(false);
    expect(projectPoint({ x: 0, y: 4, z: 0 }, baseCamera).visible).toBe(false);
  });

  it('scales farther objects smaller than nearer objects', () => {
    const near = projectPoint({ x: 10, y: 100, z: 0 }, baseCamera);
    const far = projectPoint({ x: 10, y: 400, z: 0 }, baseCamera);
    expect(near.visible).toBe(true);
    expect(far.visible).toBe(true);
    expect(near.scale).toBeGreaterThan(far.scale);
  });

  it('tilts right-hand world points upward on positive camera roll', () => {
    const rolledCam: CameraState = { ...baseCamera, roll: 0.3 };
    const rightHorizon = projectPoint({ x: 200, y: 1000, z: 0 }, rolledCam);
    expect(rightHorizon.visible).toBe(true);
    expect(rightHorizon.screenY).toBeLessThan(180);
  });
});

describe('Angle & Camera Transitions', () => {
  it('interpolates angles along the shortest path across PI/-PI wrap', () => {
    const delta = shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1);
    expect(delta).toBeCloseTo(0.2, 5);
    const mid = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.abs(mid)).toBeCloseTo(Math.PI, 4);
  });

  it('smoothly converges camera transitions toward target mode', () => {
    const controller = new CameraController();
    const aircraft = createInitialAircraftState();
    controller.snapToTarget(aircraft);
    const chaseZ = controller.getState().position.z;

    controller.setMode('overhead');
    for (let i = 0; i < 120; i++) {
      controller.update(aircraft, 1 / 60);
    }
    const overheadZ = controller.getState().position.z;
    expect(overheadZ).toBeGreaterThan(chaseZ + 150);
  });
});

describe('AircraftPhysics', () => {
  it('moves consistently regardless of step subdivision', () => {
    const s1 = createInitialAircraftState();
    const s2 = createInitialAircraftState();
    const input = {
      throttleDelta: 0,
      yawInput: 0.5,
      pitchInput: 0.2,
      boostPressed: false,
      brakePressed: false,
    };

    for (let i = 0; i < 60; i++) {
      stepAircraftPhysics(s1, input, 1 / 60);
    }
    for (let i = 0; i < 120; i++) {
      stepAircraftPhysics(s2, input, 1 / 120);
    }

    expect(s1.position.x).toBeCloseTo(s2.position.x, 0);
    expect(s1.position.y).toBeCloseTo(s2.position.y, 0);
    expect(s1.yaw).toBeCloseTo(s2.yaw, 2);
  });

  it('prevents aircraft from sinking below water on gentle skim', () => {
    const state = createInitialAircraftState();
    state.position.z = 5;
    state.pitch = -0.05;
    const res = stepAircraftPhysics(
      state,
      {
        throttleDelta: 0,
        yawInput: 0,
        pitchInput: 0,
        boostPressed: false,
        brakePressed: false,
      },
      1 / 60,
      () => 0
    );
    expect(res.crashed).toBe(false);
    expect(state.position.z).toBeGreaterThan(5);
  });

  it('crashes when flying low directly into an island', () => {
    const state = createInitialAircraftState();
    state.position.z = 12;
    state.pitch = 0;
    const res = stepAircraftPhysics(
      state,
      {
        throttleDelta: 0,
        yawInput: 0,
        pitchInput: 0,
        boostPressed: false,
        brakePressed: false,
      },
      1 / 60,
      () => 32
    );
    expect(res.crashed).toBe(true);
  });

  it('detects crash on steep dive impact into terrain', () => {
    const state = createInitialAircraftState();
    state.position.z = 51;
    state.pitch = -0.6;
    const res = stepAircraftPhysics(
      state,
      {
        throttleDelta: 0,
        yawInput: 0,
        pitchInput: -1,
        boostPressed: false,
        brakePressed: false,
      },
      1 / 60,
      () => 50
    );
    expect(res.crashed).toBe(true);
  });
});

describe('EjectionSequence', () => {
  it('progresses through eject, parachute, boarding, closing, and completes', () => {
    const seq = new EjectionSequence();
    seq.start({ x: 0, y: 0, z: 20 }, 0);
    expect(seq.isActive()).toBe(true);
    expect(seq.getPhase()).toBe('eject');

    const seenPhases = new Set<string>([seq.getPhase()]);
    let completed = false;
    for (let i = 0; i < 260; i++) {
      const res = seq.update(1 / 60);
      seenPhases.add(seq.getPhase());
      if (res.completed) {
        completed = true;
        break;
      }
    }

    expect(completed).toBe(true);
    expect(seq.isActive()).toBe(false);
    expect(seenPhases.has('eject')).toBe(true);
    expect(seenPhases.has('parachute')).toBe(true);
    expect(seenPhases.has('boarding')).toBe(true);
    expect(seenPhases.has('closing')).toBe(true);
  });
});
