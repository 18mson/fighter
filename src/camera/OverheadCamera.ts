import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class OverheadCamera implements CameraRig {
  distance = 45;
  heightOffset = 215;
  pitch = -1.28;

  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    return {
      position: {
        x: aircraft.position.x - sinYaw * this.distance,
        y: aircraft.position.y - cosYaw * this.distance,
        z: aircraft.position.z + this.heightOffset,
      },
      yaw: aircraft.yaw,
      pitch: this.pitch,
      roll: 0,
      focalLength: 350,
    };
  }
}
