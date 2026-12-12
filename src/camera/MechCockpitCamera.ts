import type { AircraftState, CameraState } from '../types';
import type { CameraRig } from './Camera';

/**
 * First-person rig for the Mech Trooper: the "seat" is the mech's head, which
 * sits raised and slightly forward of the hull centre in the cruise pose.
 * Compared to the jet seat it rides a touch higher, looks through a wider
 * lens (the visor framing supplies the peripheral occlusion the jet canopy
 * struts used to), and damps roll a little harder since the whole torso banks.
 */
export class MechCockpitCamera implements CameraRig {
  computeTarget(aircraft: AircraftState): CameraState {
    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);

    const jitterAmp = aircraft.isBoosting ? 0.6 : aircraft.health <= 20 ? 0.7 : 0;
    const jx = jitterAmp > 0 ? (Math.random() - 0.5) * jitterAmp : 0;
    const jz = jitterAmp > 0 ? (Math.random() - 0.5) * jitterAmp : 0;

    return {
      position: {
        x: aircraft.position.x + sinYaw * 9 + jx,
        y: aircraft.position.y + cosYaw * 9,
        z: aircraft.position.z + 7.5 + jz,
      },
      yaw: aircraft.yaw,
      pitch: aircraft.pitch,
      roll: aircraft.roll * 0.7,
      focalLength: aircraft.isBoosting ? 204 : 216,
    };
  }
}
