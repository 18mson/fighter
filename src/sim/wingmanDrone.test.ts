import { describe, expect, it } from 'vitest';
import { createNeutralIntent } from './InputIntent';
import { GAME_MODES } from './GameMode';
import { Simulation } from './Simulation';
import { applySnapshot, takeSnapshot } from './Snapshot';
import { encodeSnapshot, decodeSnapshot } from '../net/codec';
import {
  createWingmanState,
  findNearestEnemy,
  stepWingmanDrone,
  syncWingmen,
  WINGMAN_DAMAGE,
  type WingmanDroneState,
  type WingmanTargetCandidate,
} from './WingmanDrone';
import { wrapAngle } from '../utils/MathUtils';
import type { Vector3 } from '../types';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;
const OWNER: Vector3 = { x: 0, y: 0, z: 100 };

function enemy(id: number, x: number, y: number, z = 100, alive = true): WingmanTargetCandidate {
  return { id, position: { x, y, z }, alive };
}

function step(drone: WingmanDroneState, index: number, enemies: WingmanTargetCandidate[], ticks: number, preferredTargetId?: number) {
  let target: WingmanTargetCandidate | null = null;
  for (let t = 0; t < ticks; t++) {
    target = stepWingmanDrone(
      drone,
      index,
      { ownerPosition: OWNER, ownerYaw: 0, time: t * DT, enemies, preferredTargetId },
      DT
    );
  }
  return target;
}

function horizontalDist(a: Vector3, b: Vector3): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('WingmanDrone orbit (idle patrol)', () => {
  it('creates the first drone on its orbit slot at its orbit radius', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    expect(horizontalDist(drone.position, OWNER)).toBeCloseTo(24, 5);
    expect(drone.targetId).toBe(-1);
  });

  it('keeps orbiting at roughly the orbit radius with no enemy around', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    const startAngle = drone.orbitAngle;
    step(drone, 0, [], 180);
    expect(horizontalDist(drone.position, OWNER)).toBeGreaterThan(21);
    expect(horizontalDist(drone.position, OWNER)).toBeLessThan(27);
    const travelled = wrapAngle(drone.orbitAngle - startAngle);
    expect(travelled).toBeGreaterThan(1.5); // ~0.6 rad/s * 3s, still turning
  });

  it('keeps two drones apart from each other while patrolling', () => {
    const drones = syncWingmen([], 2, OWNER, 0, 0);
    expect(drones).toHaveLength(2);
    for (let t = 0; t <= 180; t += 30) {
      step(drones[0], 0, [], 30);
      step(drones[1], 1, [], 30);
      expect(horizontalDist(drones[0].position, drones[1].position)).toBeGreaterThan(10);
    }
  });

  it('clamps the orbit point above the terrain', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    stepWingmanDrone(
      drone,
      0,
      { ownerPosition: OWNER, ownerYaw: 0, time: 0, enemies: [], groundHeightAt: () => 200 },
      0.5
    );
    expect(drone.position.z).toBeGreaterThan(190);
  });
});

describe('WingmanDrone target detection', () => {
  it('findNearestEnemy picks the closest living enemy in range', () => {
    const enemies = [enemy(1, 300, 0), enemy(2, 0, 200), enemy(3, 0, 50, 100, false), enemy(4, 0, 900)];
    expect(findNearestEnemy(OWNER, enemies, 700)?.id).toBe(2);
    expect(findNearestEnemy(OWNER, [enemy(5, 0, 800)], 700)).toBeNull();
  });

  it('engages the nearest enemy and rotates to face it', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    const target = enemy(7, 0, 300);
    const engaged = step(drone, 0, [target], 120);
    expect(engaged?.id).toBe(7);
    expect(drone.targetId).toBe(7);
    const desiredYaw = Math.atan2(target.position.x - drone.position.x, target.position.y - drone.position.y);
    expect(Math.abs(wrapAngle(drone.yaw - desiredYaw))).toBeLessThan(0.15);
    // Orbit slot aligns toward the enemy sector: ahead of the owner (forward is +y at yaw 0).
    expect(drone.position.y).toBeGreaterThan(10);
  });

  it('prefers the owner lock-on target over a nearer enemy', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    const enemies = [enemy(1, 150, 0), enemy(2, 0, 400)];
    const engaged = step(drone, 0, enemies, 1, 2);
    expect(engaged?.id).toBe(2);
  });

  it('hysteresis: keeps the current target unless the new one is clearly closer', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    const bx = drone.position.x;
    const by = drone.position.y;
    drone.targetId = 1;
    // Enemy 2 at 250 vs current enemy 1 at 300: ratio 0.83 > 0.8, keep target 1.
    step(drone, 0, [enemy(1, bx + 300, by), enemy(2, bx, by + 250)], 1);
    expect(drone.targetId).toBe(1);

    drone.targetId = 1;
    drone.retargetTimer = 0;
    // Enemy 2 at 200 vs 300: ratio 0.67 < 0.8, switch.
    step(drone, 0, [enemy(1, bx + 300, by), enemy(2, bx, by + 200)], 1);
    expect(drone.targetId).toBe(2);
  });

  it('retargets immediately when the engaged enemy dies', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    drone.targetId = 1;
    const engaged = step(drone, 0, [enemy(1, 0, 300, 100, false), enemy(2, 200, 0)], 1);
    expect(engaged?.id).toBe(2);
  });

  it('returns to patrol facing tangentially when the target leaves range', () => {
    const drone = createWingmanState(0, OWNER, 0, 0);
    step(drone, 0, [enemy(1, 0, 300)], 60);
    expect(drone.targetId).toBe(1);
    step(drone, 0, [enemy(1, 0, 5000)], 120);
    expect(drone.targetId).toBe(-1);
    const tangentYaw = drone.orbitAngle + Math.PI / 2;
    expect(Math.abs(wrapAngle(drone.yaw - tangentYaw))).toBeLessThan(0.2);
  });
});

describe('Wingman drones in Simulation', () => {
  it('both buff drones orbit and fire from their own positions for 8 damage per shot', () => {
    const sim = new Simulation({ seed: 7, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 1 });
    const p = sim.addPlayer('solo');
    p.progression.applyBuff('wingman_drone');
    p.progression.applyBuff('wingman_drone');
    p.invulnerabilityTimer = 999;
    const enemyRef = sim.enemies.getEnemies()[0];
    expect(enemyRef).toBeTruthy();
    if (!enemyRef) return;
    enemyRef.health = 1000;

    const shots: { from: Vector3; to: Vector3 }[] = [];
    let maxFromDroneError = 0;
    for (let t = 0; t < 180; t++) {
      enemyRef.position = { x: p.state.position.x + 120, y: p.state.position.y + 200, z: p.state.position.z };
      enemyRef.missileCooldown = 999;
      const events = sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
      for (const ev of events) {
        if (ev.type !== 'wingmanShot') continue;
        shots.push({ from: ev.from, to: ev.to });
        // Event originates at a drone's sim position this tick (may have moved <= 1 tick since).
        const nearest = Math.min(
          ...p.wingmen.map((d) => Math.hypot(d.position.x - ev.from.x, d.position.y - ev.from.y, d.position.z - ev.from.z))
        );
        maxFromDroneError = Math.max(maxFromDroneError, nearest);
      }
    }

    expect(p.wingmen).toHaveLength(2);
    expect(shots.length).toBeGreaterThan(0);
    expect(maxFromDroneError).toBeLessThan(15);
    // No missiles were launched (cooldown pinned), so every wingmanShot is cannon damage.
    expect(enemyRef.health).toBe(1000 - WINGMAN_DAMAGE * shots.length);
  });

  it('survives snapshot and codec round-trips', () => {
    const sim = new Simulation({ seed: 11, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 1 });
    const p = sim.addPlayer('solo');
    p.progression.applyBuff('wingman_drone');
    p.invulnerabilityTimer = 999;
    const enemyRef = sim.enemies.getEnemies()[0];
    if (enemyRef) enemyRef.position = { x: p.state.position.x, y: p.state.position.y + 300, z: p.state.position.z };
    for (let t = 0; t < 60; t++) sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    expect(p.wingmen).toHaveLength(1);

    const snap = takeSnapshot(sim);
    expect(snap.players[0].wingmen).toHaveLength(1);
    expect(decodeSnapshot(encodeSnapshot(snap)).players[0].wingmen).toEqual(snap.players[0].wingmen);

    const restored = new Simulation({ seed: 11, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 1 });
    restored.addPlayer('other');
    applySnapshot(restored, snap);
    const rp = [...restored.players.values()][0];
    expect(rp.wingmen).toHaveLength(1);
    expect(rp.wingmen[0].position.x).toBeCloseTo(p.wingmen[0].position.x, 6);
    expect(rp.wingmen[0].targetId).toBe(p.wingmen[0].targetId);
  });

  it('rebuilds a formation from snapshots without wingmen (older peers)', () => {
    const sim = new Simulation({ seed: 3, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('solo');
    p.progression.applyBuff('wingman_drone');
    const snap = takeSnapshot(sim);
    delete snap.players[0].wingmen;
    const restored = new Simulation({ seed: 3, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    applySnapshot(restored, snap);
    const rp = [...restored.players.values()][0];
    expect(rp.wingmen).toHaveLength(1);
  });
});
