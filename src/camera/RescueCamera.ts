import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraState, Vector3 } from '../types';
import { clamp, expLerp, expLerpVec3 } from '../utils/MathUtils';
import type { CameraRig } from './Camera';
import { RESCUE_TIMELINE } from '../entities/EjectionSequence';

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Witness camera floating beside the rescue corridor, panning smoothly from the
 * ejecting pilot to the incoming rescue jet and then watching it accelerate away.
 */
export class RescueCamera implements CameraRig {
  private originPos: Vector3 = { x: 0, y: 0, z: 0 };
  private sinYaw = 0;
  private cosYaw = 1;
  private elapsed = 0;

  private camPos: Vector3 = { x: 0, y: 0, z: 0 };
  private lookTarget: Vector3 = { x: 0, y: 0, z: 0 };
  private focalLength: number = GAME_CONFIG.DEFAULT_FOCAL_LENGTH;

  reset(crashPos: Vector3, yaw: number): void {
    this.originPos = { ...crashPos };
    this.sinYaw = Math.sin(yaw);
    this.cosYaw = Math.cos(yaw);
    this.elapsed = 0;
    this.camPos = this.computeWitnessPos(0);
    this.lookTarget = { x: crashPos.x, y: crashPos.y, z: crashPos.z + 18 };
    this.focalLength = GAME_CONFIG.DEFAULT_FOCAL_LENGTH;
  }

  private computeWitnessPos(t: number): Vector3 {
    // Base side-witness offset in crash-local frame + gentle cinematic float
    const lf = -32 + t * 2.2;
    const lr = 72 - Math.min(t, 5.5) * 2.1;
    const lu = 28 + Math.min(t, 4.0) * 1.4;
    return {
      x: this.originPos.x + lf * this.sinYaw + lr * this.cosYaw,
      y: this.originPos.y + lf * this.cosYaw - lr * this.sinYaw,
      z: Math.max(24, this.originPos.z + lu),
    };
  }

  updateTimeline(dt: number, elapsed: number, pilotPos: Vector3, jetPos: Vector3): void {
    this.elapsed = elapsed;
    this.camPos = this.computeWitnessPos(elapsed);

    // Smooth handoff of camera gaze from pilot (0..3.6s) toward rescue jet (5.0s+)
    const blendStart = RESCUE_TIMELINE.PARACHUTE_END;
    const blendSpan = RESCUE_TIMELINE.RENDEZVOUS_END - blendStart;
    const blend = smoothstep01((elapsed - blendStart) / blendSpan);
    const desiredTarget: Vector3 = {
      x: pilotPos.x + (jetPos.x - pilotPos.x) * blend,
      y: pilotPos.y + (jetPos.y - pilotPos.y) * blend,
      z: pilotPos.z + (jetPos.z - pilotPos.z) * blend,
    };

    const rate = dt <= 0 ? 1 : 6.0;
    this.lookTarget =
      dt <= 0 ? desiredTarget : expLerpVec3(this.lookTarget, desiredTarget, rate, dt);

    // Slight focal zoom-in during rendezvous & boarding, easing back at departure
    const zoomIn = smoothstep01((elapsed - 3.2) / 1.2);
    const zoomOut = smoothstep01((elapsed - RESCUE_TIMELINE.CLOSING_END) / 1.4);
    const desiredFocal = GAME_CONFIG.DEFAULT_FOCAL_LENGTH + 28 * zoomIn * (1 - zoomOut);
    this.focalLength = dt <= 0 ? desiredFocal : expLerp(this.focalLength, desiredFocal, 4.5, dt);
  }

  computeTarget(_aircraft: AircraftState): CameraState {
    void this.elapsed;
    const dx = this.lookTarget.x - this.camPos.x;
    const dy = this.lookTarget.y - this.camPos.y;
    const dz = this.lookTarget.z - this.camPos.z;
    const horiz = Math.max(1e-3, Math.hypot(dx, dy));

    return {
      position: { ...this.camPos },
      yaw: Math.atan2(dx, dy),
      pitch: Math.atan2(dz, horiz),
      roll: 0,
      focalLength: this.focalLength,
    };
  }
}
