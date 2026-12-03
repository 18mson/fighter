import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

export class CockpitCamera implements CameraRig {
  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    const jitterAmp = aircraft.isBoosting ? 0.45 : aircraft.health <= 20 ? 0.6 : 0;
    const jx = jitterAmp > 0 ? (Math.random() - 0.5) * jitterAmp : 0;
    const jz = jitterAmp > 0 ? (Math.random() - 0.5) * jitterAmp : 0;

    return {
      position: {
        x: aircraft.position.x + sinYaw * 10 + jx,
        y: aircraft.position.y + cosYaw * 10,
        z: aircraft.position.z + 6 + jz,
      },
      yaw: aircraft.yaw,
      pitch: aircraft.pitch,
      roll: aircraft.roll * 0.85,
      focalLength: aircraft.isBoosting ? 209 : 219,
    };
  }
}
