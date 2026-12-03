import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class ChaseCamera implements CameraRig {
  distance = 72;
  heightOffset = 18;
  pitchBias = -0.14;

  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    const camRoll =
      aircraft.barrelRollTimer > 0
        ? Math.sin(aircraft.roll) * 0.14
        : aircraft.roll * 0.25;

    const speedNorm = Math.max(0, (aircraft.speed - 120) / 180);
    const boostDist = aircraft.isBoosting ? 8 : 0;
    const focalBoost = aircraft.isBoosting ? -14 : -speedNorm * 8;
    const lookAheadYaw = aircraft.roll * 0.06;

    return {
      position: {
        x: aircraft.position.x - sinYaw * (this.distance + boostDist),
        y: aircraft.position.y - cosYaw * (this.distance + boostDist),
        z: aircraft.position.z + this.heightOffset - Math.sin(aircraft.pitch) * 8,
      },
      yaw: aircraft.yaw + lookAheadYaw,
      pitch: aircraft.pitch * 0.25 + this.pitchBias,
      roll: camRoll,
      focalLength: GAME_CONFIG.DEFAULT_FOCAL_LENGTH + focalBoost,
    };
  }
}
