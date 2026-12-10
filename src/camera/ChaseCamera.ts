import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export interface ChaseCameraEffects {
  /** Extra barrel-roll follow applied to the camera roll (0 = normal damping). */
  rollFollow: number;
  /** Extra distance pulled back from the aircraft. */
  distanceBoost: number;
  /** Focal length offset (negative widens the shot). */
  focalOffset: number;
}

export class ChaseCamera implements CameraRig {
  distance = 72;
  heightOffset = 18;
  pitchBias = -0.14;
  /** Presentation effects (perfect-evade slow-mo), set by the Presenter each frame. */
  effects: ChaseCameraEffects = { rollFollow: 0, distanceBoost: 0, focalOffset: 0 };

  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    const camRoll =
      aircraft.barrelRollTimer > 0
        ? Math.sin(aircraft.roll) * (0.14 + this.effects.rollFollow)
        : aircraft.roll * 0.25;

    const speedNorm = Math.max(0, (aircraft.speed - 120) / 180);
    const boostDist = aircraft.isBoosting ? 8 : 0;
    const focalBoost = aircraft.isBoosting ? -14 : -speedNorm * 8;
    const lookAheadYaw = aircraft.roll * 0.06;
    const dist = this.distance + boostDist + this.effects.distanceBoost;

    return {
      position: {
        x: aircraft.position.x - sinYaw * dist,
        y: aircraft.position.y - cosYaw * dist,
        z: aircraft.position.z + this.heightOffset - Math.sin(aircraft.pitch) * 8,
      },
      yaw: aircraft.yaw + lookAheadYaw,
      pitch: aircraft.pitch * 0.25 + this.pitchBias,
      roll: camRoll,
      focalLength: GAME_CONFIG.DEFAULT_FOCAL_LENGTH + focalBoost + this.effects.focalOffset,
    };
  }
}
