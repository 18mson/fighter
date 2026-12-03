import { describe, expect, it } from 'vitest';
import { CameraController } from '../camera/CameraController';
import { projectPoint } from '../engine/Projection';
import {
  createInitialAircraftState,
  stepAircraftPhysics,
  triggerBarrelRoll,
} from '../entities/AircraftPhysics';
import { EjectionSequence } from '../entities/EjectionSequence';
import { EVADE_TTI_MAX, MissileSystem } from '../entities/MissileSystem';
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

describe('Barrel Roll & MissileSystem', () => {
  it('performs a 360 sideways roll while continuing forward without turning around', () => {
    const state = createInitialAircraftState();
    const initialYaw = state.yaw;
    expect(triggerBarrelRoll(state)).toBe(true);

    let sawMidRoll = false;
    for (let i = 0; i < 38; i++) {
      stepAircraftPhysics(
        state,
        {
          throttleDelta: 0,
          yawInput: 1,
          pitchInput: 0,
          boostPressed: false,
          brakePressed: false,
        },
        1 / 60
      );
      if (state.roll > 0.6 && state.roll < 1.2) {
        sawMidRoll = true;
      }
    }

    expect(sawMidRoll).toBe(true);
    expect(state.yaw).toBe(initialYaw);

    for (let i = 0; i < 3; i++) {
      stepAircraftPhysics(
        state,
        {
          throttleDelta: 0,
          yawInput: 0,
          pitchInput: 0,
          boostPressed: false,
          brakePressed: false,
        },
        1 / 60
      );
    }
    expect(state.barrelRollTimer).toBe(0);
  });

  it('ring progress is monotonic, reaches exactly 1 when the evade window opens, never past it', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);
    expect(missiles.getIncomingStatus(playerPos, playerVel).count).toBe(2);

    let prev = -1;
    let openedAtTti = -1;
    let sawVisible = false;
    for (let i = 0; i < 600; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => undefined);
      const st = missiles.getIncomingStatus(playerPos, playerVel);
      if (st.count === 0) break;
      if (st.ringVisible) {
        sawVisible = true;
        expect(st.ringProgress).toBeLessThanOrEqual(1);
        expect(st.ringProgress).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = st.ringProgress;
      }
      if (st.inEvadeWindow && openedAtTti < 0) {
        openedAtTti = st.minTti;
        expect(st.ringProgress).toBe(1);
      } else if (!st.inEvadeWindow) {
        expect(st.ringProgress).toBeLessThan(1 + 1e-9);
        expect(st.minTti).toBeGreaterThan(EVADE_TTI_MAX - 1e-9);
      }
    }
    expect(sawVisible).toBe(true);
    expect(openedAtTti).toBeGreaterThan(0);
    expect(openedAtTti).toBeLessThanOrEqual(EVADE_TTI_MAX);
  });

  it('pressing evade too early dodges nothing, inside the window it dodges both missiles', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);

    // Too early
    expect(missiles.getIncomingStatus(playerPos, playerVel).inEvadeWindow).toBe(false);
    expect(missiles.triggerEvasion(playerPos, playerVel)).toBe(0);
    expect(missiles.getIncomingStatus(playerPos, playerVel).count).toBe(2);

    // Fly until the window opens
    let opened = false;
    for (let i = 0; i < 600 && !opened; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => undefined);
      opened = missiles.getIncomingStatus(playerPos, playerVel).inEvadeWindow;
    }
    expect(opened).toBe(true);
    expect(missiles.triggerEvasion(playerPos, playerVel)).toBe(2);
    expect(missiles.getIncomingStatus(playerPos, playerVel).count).toBe(0);
    expect(missiles.drainEvents().filter((e) => e.type === 'dodge')).toHaveLength(2);
  });

  it('a dodged missile veers away and never hits the player', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);
    let hit = false;
    let dodged = false;
    for (let i = 0; i < 900; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => {
        hit = true;
      });
      if (!dodged && missiles.getIncomingStatus(playerPos, playerVel).inEvadeWindow) {
        missiles.triggerEvasion(playerPos, playerVel);
        dodged = true;
      }
    }
    expect(dodged).toBe(true);
    expect(hit).toBe(false);
  });

  it('an undodged enemy missile reaches and hits a stationary player', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);
    let hit = false;
    for (let i = 0; i < 900 && !hit; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => {
        hit = true;
      });
    }
    expect(hit).toBe(true);
  });

  it('time-to-impact accounts for player speed (flying away is safer than flying toward)', () => {
    const away = new MissileSystem();
    const toward = new MissileSystem();
    const pos = { x: 0, y: 0, z: 100 };
    away.launchEnemyTwinSalvo({ x: 0, y: 600, z: 100 }, pos);
    toward.launchEnemyTwinSalvo({ x: 0, y: 600, z: 100 }, pos);
    const ttiAway = away.getIncomingStatus(pos, { x: 0, y: -150, z: 0 }).minTti;
    const ttiToward = toward.getIncomingStatus(pos, { x: 0, y: 150, z: 0 }).minTti;
    expect(ttiAway).toBeGreaterThan(ttiToward);
  });

  it('player missile curves onto and destroys a moving target', () => {
    const missiles = new MissileSystem();
    const target = {
      position: { x: 160, y: 520, z: 110 },
      yaw: Math.PI / 2,
      pitch: 0,
      roll: 0,
      speed: 115,
      turnRate: 0.8,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
    };
    missiles.launchPlayerMissile({ x: 0, y: 0, z: 100 }, 0, 0, 0, 140);
    let killed = false;
    for (let i = 0; i < 360 && !killed; i++) {
      target.position.x += Math.sin(target.yaw) * target.speed / 60;
      target.position.y += Math.cos(target.yaw) * target.speed / 60;
      missiles.update(1 / 60, { x: 0, y: 0, z: 100 }, [target], () => {
        killed = true;
      }, () => undefined);
    }
    expect(killed).toBe(true);
  });
});
