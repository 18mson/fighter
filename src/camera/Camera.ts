import type { AircraftState, CameraState } from '../types';

export interface CameraRig {
  computeTarget(aircraft: AircraftState): CameraState;
}
