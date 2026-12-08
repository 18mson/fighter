import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class OverheadCamera implements CameraRig {
  forwardOffset = 40;
  heightOffset = 145;
  pitch = -1.28;

  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    return {
      position: {
        x: aircraft.position.x + sinYaw * this.forwardOffset,
        y: aircraft.position.y + cosYaw * this.forwardOffset,
        z: aircraft.position.z + this.heightOffset,
      },
      yaw: aircraft.yaw,
      pitch: this.pitch,
      roll: 0,
      focalLength: 140,
    };
  }
}
