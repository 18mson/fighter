import type { AircraftState, CameraState } from '../types';

export interface CameraRig {
  computeTarget(aircraft: AircraftState): CameraState;
  /** Optional controller follow speed while this rig is the cinematic rig. */
  trackingSpeed?: number;
}
