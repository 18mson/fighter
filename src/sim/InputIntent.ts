import type { FlightInput } from '../entities/AircraftPhysics';

/**
 * Everything a player can ask the simulation to do in one fixed tick.
 * Plain data so it can be produced by a keyboard, a bot, a replay or a network peer.
 * Edge-triggered actions (evade, rearMissile, emp, repair) are true only for the tick they were pressed.
 */
export interface InputIntent {
  yaw: number; // -1 (left) .. +1 (right)
  pitch: number; // -1 (down) .. +1 (up)
  boost: boolean;
  brake: boolean;
  fireCannon: boolean;
  fireMissile: boolean;
  evade: boolean;
  rearMissile: boolean;
  emp: boolean;
  repair: boolean;
}

export const NEUTRAL_INTENT: Readonly<InputIntent> = {
  yaw: 0,
  pitch: 0,
  boost: false,
  brake: false,
  fireCannon: false,
  fireMissile: false,
  evade: false,
  rearMissile: false,
  emp: false,
  repair: false,
};

export function createNeutralIntent(): InputIntent {
  return { ...NEUTRAL_INTENT };
}

export function intentToFlightInput(intent: InputIntent): FlightInput {
  return {
    throttleDelta: 0,
    yawInput: intent.yaw,
    pitchInput: intent.pitch,
    boostPressed: intent.boost,
    brakePressed: intent.brake,
  };
}
