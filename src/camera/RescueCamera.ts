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
 * Witness camera that stays close above-and-side of the ejecting pilot during
 * launch and parachute descent, pulls back to frame the rescue jet swooping in
 * beneath the pilot at rendezvous, then settles behind the jet as it departs.
 */
export class RescueCamera implements CameraRig {
  private sinYaw = 0;
  private cosYaw = 1;
  private elapsed = 0;

  private camPos: Vector3 = { x: 0, y: 0, z: 0 };
  private lookTarget: Vector3 = { x: 0, y: 0, z: 0 };
  private focalLength: number = GAME_CONFIG.DEFAULT_FOCAL_LENGTH;

  reset(crashPos: Vector3, yaw: number): void {
    this.sinYaw = Math.sin(yaw);
    this.cosYaw = Math.cos(yaw);
    this.elapsed = 0;
    // Close above-side anchor over the crash point (the pilot sits ~6u above it);
    // updateTimeline replaces this with the exact pilot-relative anchor.
    this.camPos = this.offsetFrom(crashPos, -18, 52, 36);
    this.lookTarget = { x: crashPos.x, y: crashPos.y, z: crashPos.z + 18 };
    this.focalLength = GAME_CONFIG.DEFAULT_FOCAL_LENGTH;
  }

  /** Offset from a base point in the crash-local frame (f forward, r right, u up). */
  private offsetFrom(base: Vector3, lf: number, lr: number, lu: number): Vector3 {
    return {
      x: base.x + lf * this.sinYaw + lr * this.cosYaw,
      y: base.y + lf * this.cosYaw - lr * this.sinYaw,
      z: Math.max(24, base.z + lu),
    };
  }

  private computeCamPos(elapsed: number, pilotPos: Vector3, jetPos: Vector3): Vector3 {
    // Close-up above-side of the pilot while ejecting / parachuting.
    const close = this.offsetFrom(pilotPos, -18, 52, 30);
    // Wider framing for the rendezvous: room for the jet sweeping in below.
    const wide = this.offsetFrom(jetPos, -32, 68, 44);
    // Departure: arc from the wide crash framing all the way to directly
    // behind the jet (the player's chase angle), following it as it accelerates
    // away — the handoff back to the chase rig is then nearly seamless.
    const chase = this.offsetFrom(jetPos, -62, 6, 19);

    const toWide = smoothstep01((elapsed - RESCUE_TIMELINE.PARACHUTE_END) / (RESCUE_TIMELINE.RENDEZVOUS_END - RESCUE_TIMELINE.PARACHUTE_END));
    const toChase = smoothstep01((elapsed - RESCUE_TIMELINE.CLOSING_END) / 1.2);
    const mid: Vector3 = {
      x: close.x + (wide.x - close.x) * toWide,
      y: close.y + (wide.y - close.y) * toWide,
      z: close.z + (wide.z - close.z) * toWide,
    };
    return {
      x: mid.x + (chase.x - mid.x) * toChase,
      y: mid.y + (chase.y - mid.y) * toChase,
      z: mid.z + (chase.z - mid.z) * toChase,
    };
  }

  updateTimeline(dt: number, elapsed: number, pilotPos: Vector3, jetPos: Vector3): void {
    this.elapsed = elapsed;
    this.camPos = this.computeCamPos(elapsed, pilotPos, jetPos);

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

    // Close-up focal while following the pilot, a smaller push-in at rendezvous,
    // easing back to the standard focal for departure.
    const closeZoom = 46 * (1 - smoothstep01((elapsed - RESCUE_TIMELINE.PARACHUTE_END) / 1.4));
    const zoomIn = smoothstep01((elapsed - 3.2) / 1.2);
    const zoomOut = smoothstep01((elapsed - RESCUE_TIMELINE.CLOSING_END) / 1.4);
    const desiredFocal = GAME_CONFIG.DEFAULT_FOCAL_LENGTH + closeZoom + 18 * zoomIn * (1 - zoomOut);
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
