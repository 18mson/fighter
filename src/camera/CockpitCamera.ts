import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class CockpitCamera implements CameraRig {
  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    return {
      position: {
        x: aircraft.position.x + sinYaw * 10,
        y: aircraft.position.y + cosYaw * 10,
        z: aircraft.position.z + 6,
      },
      yaw: aircraft.yaw,
      pitch: aircraft.pitch,
      roll: aircraft.roll * 0.85,
      focalLength: 365,
    };
  }
}
