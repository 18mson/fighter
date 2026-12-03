import type { InputManager } from '../core/InputManager';
import { getProjectionViewport, projectPoint } from '../engine/Projection';
import type { SpriteStackRenderer } from '../engine/SpriteStack';
import type { AircraftState, CameraMode, CameraState, RenderableItem } from '../types';
import { clamp, wrapAngle } from '../utils/MathUtils';
import {
  createInitialAircraftState,
  stepAircraftPhysics,
  type FlightInput,
} from './AircraftPhysics';

const CONTRAIL_MAX = 26;
const CONTRAIL_LIFE = 0.55;

export class Aircraft {
  readonly state: AircraftState = createInitialAircraftState();
  private readonly trailL = new Float32Array(CONTRAIL_MAX * 4);
  private readonly trailR = new Float32Array(CONTRAIL_MAX * 4);
  private trailHead = -1;
  private trailCount = 0;
  private trailTimer = 0;

  reset(): void {
    const fresh = createInitialAircraftState();
    this.state.position = { ...fresh.position };
    this.state.velocity = { ...fresh.velocity };
    this.state.yaw = fresh.yaw;
    this.state.pitch = fresh.pitch;
    this.state.roll = fresh.roll;
    this.state.speed = fresh.speed;
    this.state.throttle = fresh.throttle;
    this.state.boost = fresh.boost;
    this.state.isBoosting = fresh.isBoosting;
    this.state.health = fresh.health;
    this.state.altitudeAboveGround = fresh.altitudeAboveGround;
    this.state.barrelRollTimer = fresh.barrelRollTimer;
    this.state.barrelRollDuration = fresh.barrelRollDuration;
    this.state.barrelRollDir = fresh.barrelRollDir;
    this.trailHead = -1;
    this.trailCount = 0;
    this.trailTimer = 0;
  }

  /** Places the aircraft on a procedural coastal approach high enough to clear all peaks if idle. */
  setProceduralStart(seed: number): void {
    const angle = ((seed % 360) * Math.PI) / 180;
    const radius = 760 + (seed % 140);
    const x = Math.sin(angle) * radius;
    const y = Math.cos(angle) * radius;
    // Fly tangentially around the island coastline (never straight into the central peak)
    const tangentYaw = wrapAngle(angle + Math.PI * 0.68);
    const z = 148 + (seed % 28);

    this.state.position = { x, y, z };
    this.state.yaw = tangentYaw;
    this.state.pitch = 0;
    this.state.roll = 0;
    this.state.velocity = {
      x: Math.sin(tangentYaw) * this.state.speed,
      y: Math.cos(tangentYaw) * this.state.speed,
      z: 0,
    };
    this.state.altitudeAboveGround = z;

    // Seed an initial wingtip contrail wake behind the starting flight path
    this.trailHead = -1;
    this.trailCount = 0;
    const cy = Math.cos(tangentYaw);
    const sy = Math.sin(tangentYaw);
    const wingSpan = 11.2;
    for (let s = 14; s >= 0; s--) {
      const back = 5.5 + s * 6.5;
      this.trailHead = (this.trailHead + 1) % CONTRAIL_MAX;
      this.trailCount++;
      const base = this.trailHead * 4;
      for (const side of [-1, 1] as const) {
        const lx = wingSpan * side;
        const arr = side < 0 ? this.trailL : this.trailR;
        arr[base] = x + lx * cy - sy * back;
        arr[base + 1] = y - lx * sy - cy * back;
        arr[base + 2] = z;
        arr[base + 3] = s * 0.03;
      }
    }
  }

  readInput(input: InputManager): FlightInput {
    let yawInput = 0;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) yawInput -= 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) yawInput += 1;

    let pitchInput = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) pitchInput += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) pitchInput -= 1;

    const pointer = input.getPointerSteer();
    if (pointer.active) {
      if (yawInput === 0) yawInput = pointer.x;
      if (pitchInput === 0) pitchInput = -pointer.y;
    }

    return {
      throttleDelta: 0,
      yawInput: clamp(yawInput, -1, 1),
      pitchInput: clamp(pitchInput, -1, 1),
      boostPressed: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
      brakePressed: input.isDown('KeyB'),
    };
  }

  update(
    input: InputManager,
    dt: number,
    getGroundHeight: (x: number, y: number) => number,
    speedMul = 1,
    boostRegenMul = 1
  ): boolean {
    const flightInput = this.readInput(input);
    const result = stepAircraftPhysics(
      this.state,
      flightInput,
      dt,
      getGroundHeight,
      speedMul,
      boostRegenMul
    );

    // Update wingtip contrail ribbon
    for (let k = 0; k < this.trailCount; k++) {
      const idx = (this.trailHead - k + CONTRAIL_MAX) % CONTRAIL_MAX;
      this.trailL[idx * 4 + 3] += dt;
      this.trailR[idx * 4 + 3] += dt;
    }
    while (this.trailCount > 0) {
      const oldest = (this.trailHead - this.trailCount + 1 + CONTRAIL_MAX) % CONTRAIL_MAX;
      if (this.trailL[oldest * 4 + 3] >= CONTRAIL_LIFE) {
        this.trailCount--;
      } else {
        break;
      }
    }

    this.trailTimer += dt;
    if (this.trailTimer >= 0.022 && this.state.speed >= 95) {
      this.trailTimer = 0;
      const cr = Math.cos(this.state.roll);
      const sr = Math.sin(this.state.roll);
      const cp = Math.cos(this.state.pitch);
      const sp = Math.sin(this.state.pitch);
      const cy = Math.cos(this.state.yaw);
      const sy = Math.sin(this.state.yaw);
      const wingSpan = 11.2;
      const wingBack = -5.5;

      this.trailHead = (this.trailHead + 1) % CONTRAIL_MAX;
      if (this.trailCount < CONTRAIL_MAX) this.trailCount++;
      const base = this.trailHead * 4;

      for (const side of [-1, 1] as const) {
        const lx = wingSpan * side;
        const x1 = lx * cr;
        const z1 = -lx * sr;
        const f2 = wingBack * cp - z1 * sp;
        const z2 = wingBack * sp + z1 * cp;
        const wx = this.state.position.x + x1 * cy + f2 * sy;
        const wy = this.state.position.y + (-x1 * sy + f2 * cy);
        const wz = this.state.position.z + z2;
        const arr = side < 0 ? this.trailL : this.trailR;
        arr[base] = wx;
        arr[base + 1] = wy;
        arr[base + 2] = wz;
        arr[base + 3] = 0;
      }
    }

    return result.crashed;
  }

  collectRenderables(
    camera: CameraState,
    cameraMode: CameraMode,
    spriteRenderer: SpriteStackRenderer,
    getGroundHeight: (x: number, y: number) => number,
    out: RenderableItem[],
    debugMode = false,
    timeSec = 0,
    depthBuffer?: Float32Array
  ): void {
    const { width, height } = getProjectionViewport();
    const opts = { width, height };
    const relativeYaw = wrapAngle(this.state.yaw - camera.yaw);

    // 1. Ground/water dithered shadow matching terrain elevation
    const groundZ = getGroundHeight(this.state.position.x, this.state.position.y);
    const shadowProj = projectPoint(
      { x: this.state.position.x, y: this.state.position.y, z: groundZ + 0.5 },
      camera,
      opts
    );

    if (shadowProj.visible) {
      const shadowScale = shadowProj.scale * 0.96;
      const fade = Math.max(0.22, 0.65 - this.state.altitudeAboveGround * 0.0014);

      out.push({
        depth: shadowProj.depth - 0.1,
        draw: (ctx) => {
          spriteRenderer.renderShadow(
            ctx,
            {
              screenX: shadowProj.screenX,
              screenY: shadowProj.screenY,
              scale: shadowScale,
              relativeYaw,
              cameraPitch: camera.pitch,
              aircraftPitch: this.state.pitch,
              aircraftRoll: this.state.roll,
              cameraRoll: camera.roll,
            },
            fade
          );
        },
      });
    }

    if (cameraMode === 'cockpit') {
      return;
    }

    // 2. Wingtip contrails (1px crisp white pixel ribbons trailing wingtips)
    if (this.trailCount >= 2) {
      const drawWingTrail = (arr: Float32Array): void => {
        const pts: { x: number; y: number; d: number; u: number }[] = [];
        for (let k = 0; k < this.trailCount; k++) {
          const idx = (this.trailHead - k + CONTRAIL_MAX) % CONTRAIL_MAX;
          const off = idx * 4;
          const age = arr[off + 3];
          const p = projectPoint({ x: arr[off], y: arr[off + 1], z: arr[off + 2] }, camera, opts);
          if (!p.visible) continue;
          if (depthBuffer) {
            const px = Math.min(width - 1, Math.max(0, Math.round(p.screenX)));
            const py = Math.min(height - 1, Math.max(0, Math.round(p.screenY)));
            if (p.depth > depthBuffer[py * width + px] + 12) continue;
          }
          pts.push({ x: p.screenX, y: p.screenY, d: p.depth, u: age / CONTRAIL_LIFE });
        }
        if (pts.length < 2) return;
        out.push({
          depth: pts[0].d + 1.2,
          draw: (ctx) => {
            for (let k = 0; k < pts.length - 1; k++) {
              const a = pts[k];
              const b = pts[k + 1];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const steps = Math.min(32, Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)))));
              ctx.fillStyle = a.u < 0.45 ? '#ffffff' : '#dbeafe';
              for (let s = 0; s <= steps; s++) {
                if (a.u > 0.6 && ((s + k) & 1) === 1) continue;
                const t = s / steps;
                ctx.fillRect(Math.round(a.x + dx * t), Math.round(a.y + dy * t), 1, 1);
              }
            }
          },
        });
      };
      drawWingTrail(this.trailL);
      drawWingTrail(this.trailR);
    }

    // 3. Aircraft 1:1 pixel sprite stack with integrated animated afterburner flame
    const proj = projectPoint(this.state.position, camera, opts);
    if (!proj.visible) return;

    const renderScale = proj.scale * (cameraMode === 'chase' ? 1.04 : 0.96);

    out.push({
      depth: proj.depth,
      draw: (ctx) => {
        spriteRenderer.render(ctx, {
          screenX: proj.screenX,
          screenY: proj.screenY,
          scale: renderScale,
          relativeYaw,
          cameraPitch: camera.pitch,
          aircraftPitch: this.state.pitch,
          aircraftRoll: this.state.roll,
          cameraRoll: camera.roll,
          debugMode,
          flameLevel: this.state.isBoosting ? 2 : 1,
          flameTime: timeSec,
        });
      },
    });
  }
}
