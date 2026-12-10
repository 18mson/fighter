import { describe, expect, it } from 'vitest';
import { GAME_CONFIG, QUALITY_HEIGHTS, QUALITY_VIEW_DISTANCE } from './GameConfig';
import { CameraController } from '../camera/CameraController';
import { OverheadCamera } from '../camera/OverheadCamera';
import { ChaseCamera } from '../camera/ChaseCamera';
import { CockpitCamera } from '../camera/CockpitCamera';
import { RescueCamera } from '../camera/RescueCamera';
import { packAbgr, PixelBuffer, unpackRgb } from '../engine/PixelBuffer';
import { projectPoint, setProjectionViewport } from '../engine/Projection';
import {
  createInitialAircraftState,
  stepAircraftPhysics,
  triggerBarrelRoll,
} from '../entities/AircraftPhysics';
import {
  EjectionSequence,
  PILOT_SEAT_OFFSET,
  PILOT_TO_JET_UNIT,
  RESCUE_TIMELINE,
} from '../entities/EjectionSequence';
import { WreckSystem } from '../entities/WreckSystem';
import { ProjectileSystem } from '../entities/ProjectileSystem';
import {
  EVADE_TTI_MAX,
  PERFECT_TTI_MAX,
  PERFECT_TTI_MIN,
  MissileSystem,
  isPerfectTti,
} from '../entities/MissileSystem';
import { computeFogFactor } from '../rendering/AtmosphereRenderer';
import {
  bayer4,
  bayer8,
  DITHER_ZONE,
  ditherPick,
  ditherRampBanded,
  quantize,
  sharpenFrac,
} from '../rendering/Dither';
import { ATMOSPHERE_PRESETS } from '../rendering/LightingConfig';
import { sampleMaterialFogDither, WORLD_FOG_CACHES, WORLD_PALETTES } from '../rendering/Palette';
import { RenderProfiler } from '../rendering/RenderProfiler';
import { TerrainRaycaster } from '../rendering/TerrainRaycaster';
import { CloudField } from '../world/CloudGenerator';
import { TerrainAtlas, TERRACE_STEP } from '../world/TerrainAtlas';
import { parseQueryHarness } from './QueryHarness';
import { RoguelikeManager } from './RoguelikeManager';
import type { CameraState } from '../types';
import { lerpAngle, shortestAngleDelta } from '../utils/MathUtils';
import {
  generateIslandChunk,
  selectIslandBiome,
  selectTerrainLod,
} from '../world/IslandGenerator';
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

  it('arcs smoothly into the cockpit when switching camera modes', () => {
    const controller = new CameraController();
    const player = createInitialAircraftState();
    controller.snapToTarget(player); // chase POV behind the plane
    const startPos = { ...controller.getState().position };
    const cockpitTarget = new CockpitCamera().computeTarget(player);
    const distToCockpit = (p: { x: number; y: number; z: number }) =>
      Math.hypot(p.x - cockpitTarget.position.x, p.y - cockpitTarget.position.y, p.z - cockpitTarget.position.z);
    const startDist = distToCockpit(startPos);
    expect(startDist).toBeGreaterThan(60);

    controller.setMode('cockpit');
    // Not instant: barely moved after the first frame, and the cockpit HUD
    // must stay hidden until the swoop settles into the seat.
    expect(controller.isCockpitSettled()).toBe(false);
    controller.update(player, 1 / 60);
    expect(controller.isCockpitSettled()).toBe(false);
    expect(distToCockpit(controller.getState().position)).toBeGreaterThan(startDist * 0.8);
    // Mid-arc the camera is lifted over the spine, above the straight line.
    for (let i = 0; i < 30; i++) controller.update(player, 1 / 60);
    expect(controller.getState().position.z).toBeGreaterThan((startPos.z + cockpitTarget.position.z) / 2 + 3);
    // Settles into the cockpit seat position; only now does the HUD appear.
    for (let i = 0; i < 60; i++) controller.update(player, 1 / 60);
    expect(distToCockpit(controller.getState().position)).toBeLessThan(3);
    expect(controller.isCockpitSettled()).toBe(true);
  });

  it('keeps fixed overhead framing distance at every altitude (no zoom-in under clouds)', () => {
    const rig = new OverheadCamera();
    const aircraft = createInitialAircraftState();
    // Low over the sea: camera still climbs the full +145 above the plane, so
    // clouds above the plane render between camera and plane from above
    // instead of the camera shrinking in close underneath them.
    aircraft.position.z = 10;
    const low = rig.computeTarget(aircraft);
    expect(low.position.z).toBe(10 + rig.heightOffset);
    const fwd = Math.hypot(low.position.x - aircraft.position.x, low.position.y - aircraft.position.y);
    expect(fwd).toBeCloseTo(rig.forwardOffset, 5);
    // Above the layer the same fixed framing applies.
    aircraft.position.z = 300;
    const high = rig.computeTarget(aircraft);
    expect(high.position.z).toBe(300 + rig.heightOffset);
    expect(Math.hypot(high.position.x - aircraft.position.x, high.position.y - aircraft.position.y)).toBeCloseTo(rig.forwardOffset, 5);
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

    expect(Math.abs(s1.position.x - s2.position.x)).toBeLessThan(1.5);
    expect(Math.abs(s1.position.y - s2.position.y)).toBeLessThan(1.5);
    expect(s1.yaw).toBeCloseTo(s2.yaw, 2);
  });

  it('boost lockout: emptying the meter blocks boost until it recovers', () => {
    const state = createInitialAircraftState();
    const held = {
      throttleDelta: 0,
      yawInput: 0,
      pitchInput: 0,
      boostPressed: true,
      brakePressed: false,
    };
    const dt = 1 / 60;

    // Drain the meter fully while holding boost.
    for (let i = 0; i < 600 && !state.boostLockedOut; i++) stepAircraftPhysics(state, held, dt);
    expect(state.boostLockedOut).toBe(true);
    expect(state.boost).toBeLessThanOrEqual(0.04);
    expect(state.isBoosting).toBe(false);

    // Keep holding: boost must not pulse back on while locked out and below
    // the recovery threshold, even though regen is trickling in.
    let stayedOff = true;
    for (let i = 0; i < 60; i++) {
      stepAircraftPhysics(state, held, dt);
      if (state.isBoosting) stayedOff = false;
    }
    expect(stayedOff).toBe(true);
    expect(state.boost).toBeLessThan(0.3);

    // Once regen crosses the recovery threshold, holding boost works again.
    let recovered = false;
    for (let i = 0; i < 600 && !recovered; i++) {
      stepAircraftPhysics(state, held, dt);
      recovered = state.isBoosting;
    }
    expect(recovered).toBe(true);
    expect(state.boostLockedOut).toBe(false);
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

describe('ProjectileSystem wing guns', () => {
  it('spawns twin bolts at the wings (right and left), center bolt only with spread shot', () => {
    const aircraft = createInitialAircraftState();
    aircraft.position = { x: 0, y: 0, z: 100 };
    aircraft.yaw = 0;
    aircraft.pitch = 0;
    aircraft.speed = 100;

    const ps = new ProjectileSystem();
    ps.fire(aircraft, false);
    const bolts = ps.getActiveProjectiles().filter((p) => p.active);
    expect(bolts.length).toBe(2);
    expect(bolts.map((b) => b.position.x).sort()).toEqual([-12, 12]);
    // Wing leading-edge station: right at the aircraft centerline longitudinally,
    // far behind where the old spawn put them (ahead of the nose).
    for (const b of bolts) {
      expect(b.position.y).toBeCloseTo(1, 5);
      expect(b.position.z).toBeCloseTo(101, 5);
    }

    const ps3 = new ProjectileSystem();
    ps3.fire(aircraft, true);
    const bolts3 = ps3.getActiveProjectiles().filter((p) => p.active);
    expect(bolts3.length).toBe(3);
    const center = bolts3.find((b) => b.position.x === 0);
    expect(center?.position.y).toBeCloseTo(13, 5); // nose-tip station for the 3rd bolt
  });
});

describe('EjectionSequence & RescueCamera', () => {
  it('progresses deterministically through eject, parachute, rendezvous, boarding, closing, departure and completes', () => {
    const seq = new EjectionSequence();
    seq.start({ x: 0, y: 0, z: 20 }, 0.4);
    expect(seq.isActive()).toBe(true);
    expect(seq.getPhase()).toBe('eject');

    const seenPhases = new Set<string>([seq.getPhase()]);
    let completed = false;
    let finalRes = { completed: false, finalPos: { x: 0, y: 0, z: 0 }, finalYaw: 0, finalSpeed: 0, finalPitch: 0 };
    for (let i = 0; i < 600; i++) {
      const res = seq.update(1 / 60);
      seenPhases.add(seq.getPhase());
      if (res.completed) {
        completed = true;
        finalRes = res;
        break;
      }
    }

    expect(completed).toBe(true);
    expect(seq.isActive()).toBe(false);
    expect(seenPhases.has('eject')).toBe(true);
    expect(seenPhases.has('parachute')).toBe(true);
    expect(seenPhases.has('rendezvous')).toBe(true);
    expect(seenPhases.has('boarding')).toBe(true);
    expect(seenPhases.has('closing')).toBe(true);
    expect(seenPhases.has('departure')).toBe(true);
    expect(finalRes.finalYaw).toBeCloseTo(0.4, 5);
    expect(finalRes.finalSpeed).toBe(220);
    expect(finalRes.finalPitch).toBe(0);
  });

  it('opens the canopy from the body before launching the pilot, and the wreck canopy stays open', () => {
    const seq = new EjectionSequence();
    seq.start({ x: 0, y: 0, z: 20 }, 0);
    const seatU = seq.computePilotLocal(0).u;
    // Still seated at seat height while the canopy swings open...
    expect(seq.computePilotLocal(0.15).u).toBe(seatU);
    expect(seq.computePilotLocal(0.3).u).toBe(seatU);
    // ...fully launched by the end of the eject phase.
    expect(seq.computePilotLocal(RESCUE_TIMELINE.EJECT_END).u).toBeGreaterThan(70);
    seq.update(0.3);
    expect((seq as any).canopyOpen).toBeCloseTo(1, 5);

    // Player wreck: canopy hinges open after the crash and stays open.
    const ws = new WreckSystem();
    const evts: any[] = [];
    ws.spawn({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 }, 0, 0, 0, false);
    ws.update(0.15, () => 0, evts);
    expect(ws.exportState()[0].canopyOpen).toBeCloseTo(0.5, 5);
    ws.update(0.3, () => 0, evts);
    expect(ws.exportState()[0].canopyOpen).toBe(1);
    ws.update(0.5, () => 0, evts);
    expect(ws.exportState()[0].canopyOpen).toBe(1);

    // Enemy wrecks keep their canopy shut.
    const wsE = new WreckSystem();
    wsE.spawn({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 }, 0, 0, 0, true);
    wsE.update(1, () => 0, evts);
    expect(wsE.exportState()[0].canopyOpen).toBe(0);
  });

  it('sizes the pilot to fit under the canopy and inside the cockpit cavity', () => {
    // Seated pilot: head top ~15 pilot voxels, pivotZ 3 -> 12 voxels above the
    // seat pivot. Scaled into jet voxels over the seat (z=1.2) it must stay
    // below the canopy top (~5.7 jet voxels), with arms inside the cavity.
    const seatedHeadTopJetZ = 1.2 + (15 - 3) * PILOT_TO_JET_UNIT;
    expect(seatedHeadTopJetZ).toBeLessThan(5.7);
    // Widest seated extent (arms ~9.4 pilot voxels) vs cavity width ~5.4 jet voxels.
    expect(9.4 * PILOT_TO_JET_UNIT).toBeLessThan(5.4);
    expect(PILOT_TO_JET_UNIT).toBeLessThanOrEqual(0.4);
  });

  it('maintains continuous trajectories, aligns pilot on jet centerline, and is frame-rate independent', () => {
    const seqA = new EjectionSequence();
    seqA.start({ x: 100, y: -200, z: 40 }, 1.1);
    const dt = 0.01;
    let prevPilot = { ...seqA.getPilotPosition() };
    let prevJet = { ...seqA.getJetPosition() };
    let jetWasVisible = false;

    for (let t = dt; t < RESCUE_TIMELINE.TOTAL - dt; t += dt) {
      seqA.update(dt);
      const curPilot = seqA.getPilotPosition();
      const curJet = seqA.getJetPosition();

      const pStep = Math.hypot(curPilot.x - prevPilot.x, curPilot.y - prevPilot.y, curPilot.z - prevPilot.z);
      // Max jump over 0.01s is bounded cleanly (< 5 units even during eject peak velocity)
      expect(pStep).toBeLessThan(5.0);

      if (t >= 1.85 && jetWasVisible) {
        const jStep = Math.hypot(curJet.x - prevJet.x, curJet.y - prevJet.y, curJet.z - prevJet.z);
        expect(jStep).toBeLessThan(5.0);
      }
      if (t >= 1.85) jetWasVisible = true;
      prevPilot = { ...curPilot };
      prevJet = { ...curJet };
    }

    // Centerline & SEAT offset alignment at end of rendezvous / boarding
    const pAt5 = seqA.computePilotLocal(RESCUE_TIMELINE.RENDEZVOUS_END);
    const jAt5 = seqA.computeJetLocal(RESCUE_TIMELINE.RENDEZVOUS_END);
    expect(Math.abs(pAt5.r)).toBeLessThan(1e-6);
    expect(Math.abs(jAt5.pos.r)).toBeLessThan(1e-6);

    const seqBoard = new EjectionSequence();
    seqBoard.start({ x: 0, y: 0, z: 50 }, 0);
    for (let i = 0; i < Math.round(5.7 * 60); i++) {
      seqBoard.update(1 / 60);
    }
    expect(seqBoard.getPilotOffset().x).toBe(0);
    expect(seqBoard.getPilotOffset().f).toBeCloseTo(PILOT_SEAT_OFFSET.f, 4);
    expect(seqBoard.getPilotOffset().z).toBeCloseTo(PILOT_SEAT_OFFSET.z, 3);

    // 30 FPS vs 120 FPS determinism on elapsed t = 5.4s and final handoff
    const seq30 = new EjectionSequence();
    const seq120 = new EjectionSequence();
    seq30.start({ x: 50, y: 80, z: 35 }, -0.7);
    seq120.start({ x: 50, y: 80, z: 35 }, -0.7);
    for (let i = 0; i < 162; i++) seq30.update(1 / 30); // 5.4s
    for (let i = 0; i < 648; i++) seq120.update(1 / 120); // 5.4s
    expect(seq30.getPilotPosition().x).toBeCloseTo(seq120.getPilotPosition().x, 4);
    expect(seq30.getJetPosition().x).toBeCloseTo(seq120.getJetPosition().x, 4);

    let r30 = seq30.update(1 / 30);
    while (!r30.completed) r30 = seq30.update(1 / 30);
    let r120 = seq120.update(1 / 120);
    while (!r120.completed) r120 = seq120.update(1 / 120);
    expect(Math.hypot(r30.finalPos.x - r120.finalPos.x, r30.finalPos.y - r120.finalPos.y, r30.finalPos.z - r120.finalPos.z)).toBeLessThan(1e-4);
  });

  it('aims RescueCamera toward target and restores player camera mode on endCinematic()', () => {
    const controller = new CameraController();
    controller.setMode('overhead');
    const rescue = new RescueCamera();
    rescue.reset({ x: 0, y: 0, z: 40 }, 0.5);
    const focusPt = { x: 40, y: 20, z: 85 };
    rescue.updateTimeline(0, 2.0, focusPt, focusPt);

    const player = createInitialAircraftState();
    controller.beginCinematic(rescue);
    expect(controller.isCinematic()).toBe(true);
    expect(controller.getMode()).toBe('overhead');

    const cam = rescue.computeTarget(player);
    setProjectionViewport(384, 216);
    const projected = projectPoint(focusPt, cam);
    expect(projected.visible).toBe(true);
    expect(projected.screenX).toBeCloseTo(192, 1);
    expect(projected.screenY).toBeCloseTo(108, 1);

    controller.endCinematic();
    expect(controller.isCinematic()).toBe(false);
    expect(controller.getMode()).toBe('overhead');

    const ctrl2 = new CameraController();
    ctrl2.setMode('cockpit');
    ctrl2.beginCinematic(rescue);
    ctrl2.update(player, 1 / 60);
    ctrl2.endCinematic();
    expect(ctrl2.getMode()).toBe('cockpit');
    for (let i = 0; i < 180; i++) ctrl2.update(player, 1 / 60);
    expect(Math.abs(ctrl2.getState().position.z - (player.position.z + 6))).toBeLessThan(1.5);
  });

  it('frames a close above-side pilot shot, widens for the rescue jet, then settles behind it', () => {
    const yaw = 0.5;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const rel = (camPos: { x: number; y: number; z: number }, base: { x: number; y: number; z: number }) => {
      const dx = camPos.x - base.x, dy = camPos.y - base.y;
      return {
        f: dx * sin + dy * cos,
        r: dx * cos - dy * sin,
        u: camPos.z - base.z,
        dist: Math.hypot(dx, dy, camPos.z - base.z),
      };
    };
    const player = createInitialAircraftState();
    const rescue = new RescueCamera();
    rescue.reset({ x: 0, y: 0, z: 40 }, yaw);

    // Parachute phase: close-up above and dominant-side of the pilot (not behind).
    const pilot = { x: 20, y: 60, z: 110 };
    rescue.updateTimeline(0, 2.0, pilot, { x: 500, y: 500, z: 60 });
    const camA = rescue.computeTarget(player);
    const a = rel(camA.position, pilot);
    expect(a.dist).toBeLessThan(75);
    expect(a.u).toBeGreaterThan(15);
    expect(a.r).toBeGreaterThan(35);
    expect(Math.abs(a.r)).toBeGreaterThan(Math.abs(a.f));
    expect(camA.focalLength).toBeGreaterThan(240);

    // Rendezvous: wider framing anchored on the incoming jet, room to see both.
    const jet = { x: 60, y: 140, z: 100 };
    rescue.updateTimeline(0, RESCUE_TIMELINE.RENDEZVOUS_END, pilot, jet);
    const camB = rescue.computeTarget(player);
    const b = rel(camB.position, jet);
    expect(b.dist).toBeLessThan(120);
    expect(b.r).toBeGreaterThan(40);
    expect(b.u).toBeGreaterThan(25);

    // Departure: camera settles behind the jet as it accelerates away.
    const jetAway = { x: 300, y: 420, z: 160 };
    rescue.updateTimeline(0, 7.2, jetAway, jetAway);
    const camC = rescue.computeTarget(player);
    const c = rel(camC.position, jetAway);
    expect(c.f).toBeLessThan(-40);
    expect(Math.abs(c.f)).toBeGreaterThan(Math.abs(c.r));
  });

  it('swoops smoothly from the chase POV into the crash camera angle instead of cutting', () => {
    const controller = new CameraController();
    const rescue = new RescueCamera();
    rescue.reset({ x: 0, y: 0, z: 40 }, 0.5);
    const pilot = { x: 0, y: 0, z: 46 };
    rescue.updateTimeline(0, 0, pilot, pilot);
    const player = createInitialAircraftState();
    const target = rescue.computeTarget(player);
    const startPos = { ...controller.getState().position };
    const distTo = (p: { x: number; y: number; z: number }) =>
      Math.hypot(p.x - target.position.x, p.y - target.position.y, p.z - target.position.z);
    const startDist = distTo(startPos);
    expect(startDist).toBeGreaterThan(60);

    controller.beginCinematic(rescue);
    // Not instant: one frame in, the camera has barely left the chase POV.
    controller.update(player, 1 / 60);
    expect(distTo(controller.getState().position)).toBeGreaterThan(startDist * 0.8);

    // Mid-blend (~0.45s): halfway there but lifted above the straight line.
    for (let i = 0; i < 26; i++) controller.update(player, 1 / 60);
    const midZ = controller.getState().position.z;
    const straightMidZ = (startPos.z + target.position.z) / 2;
    expect(midZ).toBeGreaterThan(straightMidZ + 3);
    expect(distTo(controller.getState().position)).toBeLessThan(startDist * 0.75);

    // Blend complete: locked onto the rig's angle.
    for (let i = 0; i < 63; i++) controller.update(player, 1 / 60);
    expect(distTo(controller.getState().position)).toBeLessThan(3);
    expect(Math.abs(controller.getState().yaw - target.yaw)).toBeLessThan(0.05);

    // Leaving the cinematic swoops back to chase just as smoothly — no snap.
    const chaseTarget = new ChaseCamera().computeTarget(player);
    const distToChase = (p: { x: number; y: number; z: number }) =>
      Math.hypot(p.x - chaseTarget.position.x, p.y - chaseTarget.position.y, p.z - chaseTarget.position.z);
    const beforeReturn = distToChase(controller.getState().position);
    expect(beforeReturn).toBeGreaterThan(40);
    controller.endCinematic();
    controller.update(player, 1 / 60);
    expect(distToChase(controller.getState().position)).toBeGreaterThan(beforeReturn * 0.8);
    for (let i = 0; i < 90; i++) controller.update(player, 1 / 60);
    expect(distToChase(controller.getState().position)).toBeLessThan(3);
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

    // Turning left rolls to the left (negative roll first)
    const leftState = createInitialAircraftState();
    expect(triggerBarrelRoll(leftState, -1)).toBe(true);
    stepAircraftPhysics(
      leftState,
      { throttleDelta: 0, yawInput: -1, pitchInput: 0, boostPressed: false, brakePressed: false },
      1 / 60
    );
    expect(leftState.roll).toBeLessThan(0);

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

  it('perfect evade: twin missiles pass on opposite flanks at the knife-edge roll', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);

    let hit = false;
    let pressed = false;
    let pressTick = -1;
    let roll = 0;
    const passes: { side: number; clearance: number; roll: number }[] = [];
    const dt = 1 / 60;
    for (let i = 0; i < 600; i++) {
      // Nominal barrel-roll attitude after the press (easing only widens the dwell).
      if (pressed) roll = Math.min(1, ((i - pressTick) * dt) / 0.65) * Math.PI * 2;
      const st = missiles.getIncomingStatus(playerPos, playerVel);
      if (!pressed && st.count > 0 && isPerfectTti(st.minTti)) {
        const outcome = missiles.triggerEvasionDetailed(playerPos, playerVel);
        expect(outcome.count).toBe(2);
        expect(isPerfectTti(outcome.minTti)).toBe(true);
        pressed = true;
        pressTick = i;
      }
      missiles.step(dt, {
        players: [{ id: 0, position: playerPos, velocity: playerVel, roll }],
        enemies: [],
        getGroundHeight: () => 0,
        onEnemyHit: () => undefined,
        onPlayerHit: () => {
          hit = true;
        },
      });
      for (const ev of missiles.drainEvents()) {
        if (ev.type === 'pass') {
          passes.push({ side: ev.side ?? 0, clearance: ev.clearance ?? 0, roll: ev.roll ?? 0 });
        }
      }
    }

    expect(pressed).toBe(true);
    expect(hit).toBe(false);
    expect(passes).toHaveLength(2);
    expect([...new Set(passes.map((p) => p.side))].sort()).toEqual([-1, 1]);
    for (const pass of passes) {
      expect(pass.clearance).toBeGreaterThan(18);
      expect(pass.clearance).toBeLessThan(48);
      const wrapped = ((pass.roll % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const toKnife = Math.min(Math.abs(wrapped - Math.PI / 2), Math.abs(wrapped - (3 * Math.PI) / 2));
      expect(toKnife).toBeLessThan(0.7);
    }
    expect(PERFECT_TTI_MIN).toBeLessThan(EVADE_TTI_MAX);
    expect(PERFECT_TTI_MAX).toBeLessThanOrEqual(EVADE_TTI_MAX);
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
      id: 0,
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

  it('an unguided near-miss inside the graze band reports a graze once, a hit does not', () => {
    const straightMissile = (x: number) => ({
      owner: 'enemy' as const,
      position: { x, y: 300, z: 100 },
      velocity: { x: 0, y: -235, z: 0 },
      speed: 235,
      cruiseSpeed: 235,
      launchSpeed: 235,
      rampTime: 0.1,
      turnRate: 0,
      age: 0,
      life: 5,
      evaded: false,
      targetId: 0,
      targetKind: 'player' as const,
      ownerId: -1,
      ownerTeam: -1,
      lateralOffset: 0,
    });
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };

    // Passes 45 units abeam: graze, no hit.
    const grazed = new MissileSystem();
    grazed.importState([straightMissile(45)]);
    let grazeCount = 0;
    let hit = false;
    for (let i = 0; i < 240; i++) {
      grazed.update(1 / 60, playerPos, [], () => undefined, () => {
        hit = true;
      });
      grazeCount += grazed.drainEvents().filter((e) => e.type === 'graze').length;
    }
    expect(grazeCount).toBe(1);
    expect(hit).toBe(false);

    // Passes 140 units abeam: outside the band, nothing reported.
    const far = new MissileSystem();
    far.importState([straightMissile(140)]);
    let farGraze = 0;
    for (let i = 0; i < 240; i++) {
      far.update(1 / 60, playerPos, [], () => undefined, () => undefined);
      farGraze += far.drainEvents().filter((e) => e.type === 'graze').length;
    }
    expect(farGraze).toBe(0);

    // Straight at the player: hits, and no graze is reported first.
    const direct = new MissileSystem();
    direct.importState([straightMissile(0)]);
    let directHit = false;
    let directGraze = 0;
    for (let i = 0; i < 240 && !directHit; i++) {
      direct.update(1 / 60, playerPos, [], () => undefined, () => {
        directHit = true;
      });
      directGraze += direct.drainEvents().filter((e) => e.type === 'graze').length;
    }
    expect(directHit).toBe(true);
    expect(directGraze).toBe(0);
    void playerVel;
  });

  it('EMP-cleared missiles detonate on a staggered fuse and cannot hit', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    const playerVel = { x: 0, y: 0, z: 0 };
    missiles.launchEnemyTwinSalvo({ x: 0, y: 700, z: 100 }, playerPos);
    expect(missiles.clearAllIncomingEnemyMissiles()).toBe(2);
    // Guidance is gone immediately even though the warheads pop a few ticks later.
    expect(missiles.getIncomingStatus(playerPos, playerVel).count).toBe(0);

    let hit = false;
    const detonateTicks: number[] = [];
    for (let i = 0; i < 120; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => {
        hit = true;
      });
      for (const ev of missiles.drainEvents()) {
        if (ev.type === 'detonate') detonateTicks.push(i);
      }
    }
    expect(hit).toBe(false);
    expect(detonateTicks).toHaveLength(2);
    expect(detonateTicks[1] - detonateTicks[0]).toBeGreaterThanOrEqual(3);
  });

  it('rear unguided missile flies straight back and intercepts incoming enemy missiles', () => {
    const missiles = new MissileSystem();
    const playerPos = { x: 0, y: 0, z: 100 };
    // Enemy fires twin missiles from directly behind (y = -180)
    missiles.launchEnemyTwinSalvo({ x: 0, y: -180, z: 100 }, playerPos);
    // Player fires rear unguided counter-missile (yaw = 0 -> flies toward -Y)
    missiles.launchPlayerRearMissile(playerPos, 0, 0);

    for (let i = 0; i < 60; i++) {
      missiles.update(1 / 60, playerPos, [], () => undefined, () => undefined);
    }

    const events = missiles.drainEvents();
    expect(events.some((e) => e.type === 'detonate')).toBe(true);
    expect(events.some((e) => e.type === 'detonate' && e.intercept === true)).toBe(true);
    expect(missiles.getIncomingStatus(playerPos, { x: 0, y: 0, z: 0 }).count).toBeLessThan(2);
  });
});

describe('Atmosphere, Biomes & RenderProfiler (M14-M18)', () => {
  it('computes monotonic distance fog clamped at 0.85', () => {
    const preset = ATMOSPHERE_PRESETS.daylight;
    expect(computeFogFactor(100, preset)).toBe(0);
    const mid = computeFogFactor(2500, preset);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(0.85);
    expect(computeFogFactor(9999, preset)).toBe(0.85);
  });

  it('selects deterministic island biomes per sector seed', () => {
    expect(selectIslandBiome(0, 0, 421337)).toBe('tropical');
    const b1 = selectIslandBiome(1, -2, 421337);
    const b2 = selectIslandBiome(1, -2, 421337);
    expect(b1).toBe(b2);
  });

  it('computes rolling average and p95 frame times in RenderProfiler', () => {
    const profiler = new RenderProfiler();
    for (let i = 1; i <= 20; i++) {
      profiler.recordFrame(i, 0.5, 100);
    }
    const snap = profiler.getSnapshot();
    expect(snap.avgFrameMs).toBeCloseTo(10.5, 2);
    expect(snap.p95FrameMs).toBeGreaterThanOrEqual(19);
    expect(snap.renderablesCount).toBe(100);
  });
});

describe('RoguelikeManager', () => {
  it('tracks kills per level, drafts 3 unique buffs deterministically, and stacks modifiers', () => {
    const rm = new RoguelikeManager();
    expect(rm.level).toBe(1);
    expect(rm.killsRequired).toBe(5);

    for (let i = 0; i < 4; i++) {
      expect(rm.recordKill()).toBe(false);
    }
    expect(rm.recordKill()).toBe(true);

    const cardsA = rm.drawThreeBuffs(421337);
    const cardsB = rm.drawThreeBuffs(421337);
    expect(cardsA.map((c) => c.id)).toEqual(cardsB.map((c) => c.id));
    expect(new Set(cardsA.map((c) => c.id)).size).toBe(3);

    const heal = rm.applyBuff('reinforced_hull');
    expect(heal).toBe(25);
    expect(rm.modifiers.maxHealth).toBe(125);

    rm.advanceLevel();
    expect(rm.level).toBe(2);
    expect(rm.killsRequired).toBe(7);

    rm.resetRun();
    expect(rm.level).toBe(1);
    expect(rm.modifiers.maxHealth).toBe(100);
  });
});

describe('PixelBuffer, Dither, Palette & QueryHarness (G0-G1)', () => {
  it('packs and unpacks ABGR colors cleanly and writes PixelBuffer columns', () => {
    const abgr = packAbgr(0x2a, 0x8f, 0xc4);
    expect(unpackRgb(abgr)).toEqual([0x2a, 0x8f, 0xc4]);

    const pb = new PixelBuffer(8, 8);
    pb.fillColumn(3, 2, 5, abgr);
    expect(pb.pixels[2 * 8 + 3]).toBe(abgr >>> 0);
    expect(pb.pixels[4 * 8 + 3]).toBe(abgr >>> 0);
    expect(pb.pixels[5 * 8 + 3]).toBe(0);
  });

  it('produces uniform Bayer thresholds and deterministic ditherPick/quantize outputs', () => {
    expect(bayer4(0, 0)).toBe(0);
    expect(bayer8(7, 7)).toBeCloseTo(21 / 64, 5);
    expect(quantize(0, 4)).toBe(0);
    expect(quantize(0.99, 4)).toBe(3);

    const a = packAbgr(10, 20, 30);
    const b = packAbgr(200, 210, 220);
    let pickedB = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        if (ditherPick(a, b, 0.5, x, y) === b) pickedB++;
      }
    }
    expect(pickedB).toBe(32);

    const pal = WORLD_PALETTES.daylight;
    const cache = WORLD_FOG_CACHES.daylight;
    expect(sampleMaterialFogDither(cache.grass, 0.5, 1.0, 1, 1, pal.fogAbgr)).toBe(pal.fogAbgr);
  });

  it('parses URL query harness flags accurately', () => {
    const parsed = parseQueryHarness(
      '?seed=421337&cam=overhead&weather=sunset&t=12.5&freeze=1&quality=high&pose=bank&eject=1&et=5.9'
    );
    expect(parsed).toEqual({
      seed: 421337,
      cam: 'overhead',
      weather: 'sunset',
      time: 12.5,
      freeze: true,
      quality: 'high',
      pose: 'bank',
      eject: true,
      et: 5.9,
    });
  });

  it('centers optical axis projections at (W/2, H/2) after setProjectionViewport(W, H)', () => {
    const cam: CameraState = {
      position: { x: 100, y: -50, z: 120 },
      yaw: 0.7,
      pitch: 0.1,
      roll: 0.3,
      focalLength: 204,
    };
    const forwardPt = {
      x: cam.position.x + Math.cos(cam.pitch) * Math.sin(cam.yaw) * 180,
      y: cam.position.y + Math.cos(cam.pitch) * Math.cos(cam.yaw) * 180,
      z: cam.position.z + Math.sin(cam.pitch) * 180,
    };
    for (const [w, h] of [
      [384, 216],
      [420, 180],
      [512, 320],
    ] as const) {
      setProjectionViewport(w, h);
      const p = projectPoint(forwardPt, cam);
      expect(p.visible).toBe(true);
      expect(p.screenX).toBeCloseTo(w * 0.5, 4);
      expect(p.screenY).toBeCloseTo(h * 0.5, 4);
    }
    // Restore default baseline for subsequent tests
    setProjectionViewport(GAME_CONFIG.INTERNAL_WIDTH, GAME_CONFIG.INTERNAL_HEIGHT);
  });
});

describe('TerrainAtlas & TerrainRaycaster (G2-G3)', () => {
  it('samples identical terraced heights and renders chase/overhead quickly within budget', () => {
    const atlas = new TerrainAtlas(421337);
    const pb = new PixelBuffer(384, 216);
    const raycaster = new TerrainRaycaster();
    atlas.prepareRenderWindow(0, 0, 6400);

    // Deterministic terraced height query
    const hA = atlas.getHeightAt(40, 180);
    const hB = atlas.getHeightAt(40, 180);
    expect(hA).toBe(hB);
    expect(hA).toBeGreaterThan(20);

    const chaseCam: CameraState = {
      position: { x: 571, y: -612, z: 169 },
      yaw: 2.3,
      pitch: -0.24,
      roll: 0,
      focalLength: 204,
    };
    const overheadCam: CameraState = {
      position: { x: 571, y: -612, z: 364 },
      yaw: 2.3,
      pitch: -1.28,
      roll: 0,
      focalLength: 210,
    };

    // Warm up V8 JIT then measure 10 frames
    for (let i = 0; i < 15; i++) {
      raycaster.render(pb, chaseCam, atlas, 'daylight', 1.2 + i * 0.05, 6400);
    }
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) {
      raycaster.render(pb, chaseCam, atlas, 'daylight', 1.2 + i * 0.1, 6400);
    }
    const chaseMs = (performance.now() - t0) / 10;

    for (let i = 0; i < 15; i++) {
      raycaster.render(pb, overheadCam, atlas, 'daylight', 1.2 + i * 0.05, 6400);
    }
    const t1 = performance.now();
    for (let i = 0; i < 10; i++) {
      raycaster.render(pb, overheadCam, atlas, 'daylight', 1.2 + i * 0.1, 6400);
    }
    const overheadMs = (performance.now() - t1) / 10;

    console.info(`[G2/G3 Benchmark] chase=${chaseMs.toFixed(2)}ms overhead=${overheadMs.toFixed(2)}ms`);
    expect(pb.pixels[0]).not.toBe(0);
    expect(raycaster.depthBuffer[0]).toBeGreaterThan(10);
    expect(chaseMs).toBeLessThan(60);
    expect(overheadMs).toBeLessThan(60);
  });

  it('snaps land heights to flat Minecraft-style terraces with vertical risers', () => {
    const atlas = new TerrainAtlas(421337);
    // Every land height is 0 or a terrace band centre: TERRACE_STEP/2 + k * TERRACE_STEP.
    const levels = new Set<number>();
    for (let x = -360; x <= 360; x += 4) {
      const h = atlas.getHeightAt(x, 180);
      if (h > 0) {
        const k = (h - TERRACE_STEP / 2) / TERRACE_STEP;
        expect(Number.isInteger(k)).toBe(true);
        levels.add(h);
      }
    }
    // Coast-to-peak transect climbs several distinct stacked layers, not a smooth slope.
    expect(levels.size).toBeGreaterThanOrEqual(5);
    // Flat inside a cell: nearby points resolve to the same terrace height.
    expect(atlas.getHeightAt(42, 182)).toBe(atlas.getHeightAt(45, 185));
  });

  it('maintains continuous height continuity across tile boundaries', () => {
    const atlas = new TerrainAtlas(421337);
    const hBefore = atlas.getHeightAt(511.999, 100);
    const hAt = atlas.getHeightAt(512.0, 100);
    const hAfter = atlas.getHeightAt(512.001, 100);
    expect(Math.abs(hAt - hBefore)).toBeLessThan(0.2);
    expect(Math.abs(hAfter - hAt)).toBeLessThan(0.2);
  });

  it('wraps cloud field toroidally around active flight coordinates and defines quality presets', () => {
    const cf = new CloudField(421337, 12);
    cf.update(1, { x: 10000, y: -10000, z: 150 });
    const casters = cf.getShadowCasters();
    expect(casters.length).toBe(12);
    for (const c of casters) {
      expect(Math.abs(c.x - 10000)).toBeLessThanOrEqual(2100);
      expect(Math.abs(c.y + 10000)).toBeLessThanOrEqual(2100);
    }

    expect(GAME_CONFIG.INTERNAL_WIDTH).toBe(384);
    expect(QUALITY_HEIGHTS).toEqual({ low: 180, medium: 216, high: 320 });
    expect(QUALITY_VIEW_DISTANCE.high).toBeGreaterThan(QUALITY_VIEW_DISTANCE.low);
  });
});

describe('Banded dithering (clean pixel look)', () => {
  const ramp = [0x10, 0x20, 0x30, 0x40, 0x50];

  it('sharpenFrac is flat outside the zone and fractional only around the midpoint', () => {
    const zone = DITHER_ZONE.sky;
    expect(sharpenFrac(0, zone)).toBe(0);
    expect(sharpenFrac(0.2, zone)).toBe(0);
    expect(sharpenFrac(0.8, zone)).toBe(1);
    expect(sharpenFrac(1, zone)).toBe(1);
    expect(sharpenFrac(0.5, zone)).toBeCloseTo(0.5, 6);
    expect(sharpenFrac(0.45, zone)).toBeLessThan(0.5);
    expect(sharpenFrac(0.55, zone)).toBeGreaterThan(0.5);
  });

  it('returns a single flat color for any 16x16 block inside a band interior', () => {
    // t at a band center-ish interior: scaled frac = 0.1 (well outside the dither window)
    const t = (1 + 0.1) / (ramp.length - 1);
    const seen = new Set<number>();
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) seen.add(ditherRampBanded(ramp, t, x, y, DITHER_ZONE.sky));
    }
    expect(seen.size).toBe(1);
    expect([...seen][0]).toBe(ramp[1]);
  });

  it('mixes two neighbouring colors only near the band boundary and is deterministic', () => {
    const tMid = (1 + 0.5) / (ramp.length - 1);
    const seen = new Set<number>();
    let b = 0;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const v = ditherRampBanded(ramp, tMid, x, y, DITHER_ZONE.sky);
        seen.add(v);
        if (v === ramp[2]) b++;
        expect(ditherRampBanded(ramp, tMid, x, y, DITHER_ZONE.sky)).toBe(v);
      }
    }
    expect([...seen].sort()).toEqual([ramp[1], ramp[2]]);
    expect(b / 256).toBeGreaterThan(0.35);
    expect(b / 256).toBeLessThan(0.65);
  });

  it('mixed-pixel ratio rises monotonically toward the band edge', () => {
    const ratio = (frac: number): number => {
      const t = (1 + frac) / (ramp.length - 1);
      let hi = 0;
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) if (ditherRampBanded(ramp, t, x, y) === ramp[2]) hi++;
      }
      return hi / 256;
    };
    let prev = -1;
    for (const f of [0.1, 0.35, 0.45, 0.5, 0.55, 0.65, 0.9]) {
      const r = ratio(f);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
  });

  it('renders a much quieter sky and sea than full-range dithering, with sparse sparkles', () => {
    const W = 192;
    const H = 108;
    const atlas = new TerrainAtlas(421337);
    const rc = new TerrainRaycaster();
    const pb = new PixelBuffer(W, H);
    const cam: CameraState = {
      position: { x: 571, y: -612, z: 169 },
      yaw: 2.3,
      pitch: -0.24,
      roll: 0,
      focalLength: 104,
    };
    atlas.prepareRenderWindow(cam.position.x, cam.position.y, 6400);
    rc.render(pb, cam, atlas, 'daylight', 3.3, 6400);

    let skyPairs = 0;
    let skyDiff = 0;
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        if (rc.depthBuffer[i] >= 1e9 && rc.depthBuffer[i + 1] >= 1e9) {
          skyPairs++;
          if (pb.pixels[i] !== pb.pixels[i + 1]) skyDiff++;
        }
      }
    }
    expect(skyPairs).toBeGreaterThan(500);
    // Full-range Bayer dithering gave ~0.49 here; banded must stay clearly below that.
    expect(skyDiff / skyPairs).toBeLessThan(0.3);

    const sparkle = WORLD_PALETTES.daylight.sparkleAbgr >>> 0;
    let sparkles = 0;
    for (let i = 0; i < W * H; i++) if (pb.pixels[i] >>> 0 === sparkle) sparkles++;
    expect(sparkles).toBeLessThan(W * H * 0.004);
  });

  it('renders island land without Bayer dither patterns', () => {
    const W = 384;
    const H = 216;
    const atlas = new TerrainAtlas(421337);
    const rc = new TerrainRaycaster();
    const pb = new PixelBuffer(W, H);
    const cam: CameraState = {
      position: { x: 571, y: -612, z: 364 },
      yaw: 2.3,
      pitch: -1.28,
      roll: 0,
      focalLength: 210,
    };
    atlas.prepareRenderWindow(cam.position.x, cam.position.y, 6400);
    rc.render(pb, cam, atlas, 'daylight', 3.3, 6400);

    const flat = WORLD_FOG_CACHES.daylight.flat;
    const land = new Set<number>();
    for (const t of [flat.sand, flat.grass, flat.forest, flat.rock, flat.snow, flat.lava]) {
      for (const v of t) land.add(v >>> 0);
    }
    let landPx = 0;
    let checker = 0;
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        const a = pb.pixels[i] >>> 0;
        const b = pb.pixels[i + 1] >>> 0;
        const c = pb.pixels[i + W] >>> 0;
        const d = pb.pixels[i + W + 1] >>> 0;
        if (land.has(a)) landPx++;
        // 2x2 checkerboard (a==d, b==c, a!=b) is the signature of Bayer dithering.
        if (land.has(a) && land.has(b) && land.has(c) && land.has(d) && a === d && b === c && a !== b) checker++;
      }
    }
    expect(landPx).toBeGreaterThan(10000);
    // Dithered land measured ~4900 here; hard banding leaves only geometry-edge coincidences.
    expect(checker).toBeLessThan(300);
  });

  it('shades riser sides one light band darker than terrace tops', () => {
    const W = 384;
    const H = 216;
    const atlas = new TerrainAtlas(421337);
    const rc = new TerrainRaycaster();
    const pb = new PixelBuffer(W, H);
    const cam: CameraState = {
      position: { x: 571, y: -612, z: 169 },
      yaw: 2.3,
      pitch: -0.24,
      roll: 0,
      focalLength: 204,
    };
    atlas.prepareRenderWindow(cam.position.x, cam.position.y, 6400);
    rc.render(pb, cam, atlas, 'daylight', 3.3, 6400);

    // Decode each land colour back to (material table, fog step, light band).
    const flat = WORLD_FOG_CACHES.daylight.flat;
    const codeOf = new Map<number, number>();
    [flat.sand, flat.grass, flat.forest, flat.rock, flat.snow, flat.lava].forEach((t, mi) => {
      for (let i = 0; i < t.length; i++) codeOf.set(t[i] >>> 0, mi * 1000 + i);
    });

    let topToSide = 0;
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const a = codeOf.get(pb.pixels[i] >>> 0);
        const b = codeOf.get(pb.pixels[i + W] >>> 0);
        if (a === undefined || b === undefined) continue;
        if (((a / 1000) | 0) !== ((b / 1000) | 0)) continue; // same material
        const fogA = ((a % 1000) / 4) | 0;
        const fogB = ((b % 1000) / 4) | 0;
        if (fogA !== fogB || fogA > 2) continue;
        // Daylight terrace top is light band 2; the riser under it must be band 1.
        if ((a % 1000) % 4 === 2 && (b % 1000) % 4 === 1) topToSide++;
      }
    }
    // Measured ~1366 in this scene; without face shading risers share the top band.
    expect(topToSide).toBeGreaterThan(800);
  });
});

import { EnemyManager } from '../entities/EnemyManager';

describe('R1: ids and seeded gameplay RNG', () => {
  it('same seed spawns identical enemies, different seed does not', () => {
    const a = new EnemyManager(5, new SeededRandom(7));
    const b = new EnemyManager(5, new SeededRandom(7));
    const c = new EnemyManager(5, new SeededRandom(8));
    const p = { x: 0, y: 0, z: 100 };
    a.spawnProcedural(p, 0);
    b.spawnProcedural(p, 0);
    c.spawnProcedural(p, 0);
    const strip = (m: EnemyManager) => m.getEnemies().map((e) => ({ ...e, id: 0 }));
    expect(strip(a)).toEqual(strip(b));
    expect(strip(a)).not.toEqual(strip(c));
  });

  it('enemies have unique ids and are found by id', () => {
    const m = new EnemyManager(5, new SeededRandom(1));
    const ids = m.getEnemies().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(m.getEnemyById(ids[2])).toBe(m.getEnemies()[2]);
    m.destroyEnemy(ids[2]);
    expect(m.getEnemies()[2].alive).toBe(false);
  });
});
