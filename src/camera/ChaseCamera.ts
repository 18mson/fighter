import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class ChaseCamera implements CameraRig {
  distance = 92;
  heightOffset = 28;
  pitchBias = -0.24;

  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    return {
      position: {
        x: aircraft.position.x - sinYaw * this.distance,
        y: aircraft.position.y - cosYaw * this.distance,
        z: aircraft.position.z + this.heightOffset - Math.sin(aircraft.pitch) * 10,
      },
      yaw: aircraft.yaw,
      pitch: aircraft.pitch * 0.25 + this.pitchBias,
      roll: aircraft.roll * 0.25,
      focalLength: GAME_CONFIG.DEFAULT_FOCAL_LENGTH,
    };
  }
}
