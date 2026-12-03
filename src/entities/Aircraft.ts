import type { InputManager } from '../core/InputManager';
import { projectPoint } from '../engine/Projection';
import type { SpriteStackRenderer } from '../engine/SpriteStack';
import type { AircraftState, CameraMode, CameraState, RenderableItem } from '../types';
import { clamp, wrapAngle } from '../utils/MathUtils';
import {
  createInitialAircraftState,
  stepAircraftPhysics,
  type FlightInput,
} from './AircraftPhysics';

export class Aircraft {
  readonly state: AircraftState = createInitialAircraftState();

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
  }

  readInput(input: InputManager): FlightInput {
    let throttleDelta = 0;
    if (input.isDown('KeyE') || input.isDown('Equal')) throttleDelta += 1;
    if (input.isDown('KeyQ') || input.isDown('Minus')) throttleDelta -= 1;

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
      throttleDelta,
      yawInput: clamp(yawInput, -1, 1),
      pitchInput: clamp(pitchInput, -1, 1),
      boostPressed: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
      brakePressed: input.isDown('KeyB'),
    };
  }

  update(
    input: InputManager,
    dt: number,
    getGroundHeight: (x: number, y: number) => number
  ): boolean {
    const flightInput = this.readInput(input);
    const result = stepAircraftPhysics(this.state, flightInput, dt, getGroundHeight);
    return result.crashed;
  }

  collectRenderables(
    camera: CameraState,
    cameraMode: CameraMode,
    spriteRenderer: SpriteStackRenderer,
    getGroundHeight: (x: number, y: number) => number,
    out: RenderableItem[],
    debugMode = false,
    width = 640,
    height = 360
  ): void {
    const relativeYaw = wrapAngle(this.state.yaw - camera.yaw);

    // 1. Ground/water shadow matching the aircraft's 3D silhouette & maneuver
    const groundZ = getGroundHeight(this.state.position.x, this.state.position.y);
    const shadowProj = projectPoint(
      { x: this.state.position.x, y: this.state.position.y, z: groundZ + 0.5 },
      camera,
      { width, height }
    );

    if (shadowProj.visible) {
      const shadowScale = shadowProj.scale * 0.88;
      const fade = Math.max(0.14, 0.48 - this.state.altitudeAboveGround * 0.0012);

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

    // 2. Aircraft sprite stack (hidden in cockpit mode)
    if (cameraMode === 'cockpit') {
      return;
    }

    const proj = projectPoint(this.state.position, camera, { width, height });
    if (!proj.visible) return;

    // Scale tuned so the 32x32 sprite feels bold and readable in chase & overhead
    const renderScale = proj.scale * 0.88;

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
        });
      },
    });
  }
}
