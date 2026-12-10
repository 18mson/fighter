import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState } from '../types';
import { clamp, expLerp, lerp, wrapAngle } from '../utils/MathUtils';

export interface FlightInput {
  throttleDelta: number; // -1 to +1
  yawInput: number; // -1 (left) to +1 (right)
  pitchInput: number; // -1 (down) to +1 (up)
  boostPressed: boolean;
  brakePressed: boolean;
}

/** Boost meter level that clears the empty lockout. */
export const BOOST_LOCKOUT_RECOVERY = 0.3;

export function createInitialAircraftState(): AircraftState {
  return {
    position: { x: 0, y: -480, z: 95 },
    velocity: { x: 0, y: GAME_CONFIG.BASE_MAX_SPEED, z: 0 },
    yaw: 0,
    pitch: -0.05,
    roll: 0,
    speed: GAME_CONFIG.BASE_MAX_SPEED,
    throttle: 1.0,
    boost: 1.0,
    isBoosting: false,
    boostLockedOut: false,
    health: 100,
    altitudeAboveGround: 95,
    barrelRollTimer: 0,
    barrelRollDuration: 0.65,
    barrelRollDir: 1,
  };
}

export function triggerBarrelRoll(state: AircraftState, yawInput = 0): boolean {
  if (state.barrelRollTimer > 0) return false;
  state.barrelRollDir = yawInput < 0 ? -1 : 1;
  state.barrelRollTimer = state.barrelRollDuration;
  return true;
}

export interface PhysicsStepResult {
  crashed: boolean;
}

export function stepAircraftPhysics(
  state: AircraftState,
  input: FlightInput,
  dt: number,
  getGroundHeight: (x: number, y: number) => number = () => 0,
  speedMul = 1,
  boostRegenMul = 1
): PhysicsStepResult {
  state.throttle = 1.0;

  // Boost lockout hysteresis: emptying the meter latches the lockout until it
  // recovers to BOOST_LOCKOUT_RECOVERY, so holding boost at empty cannot pulse.
  if (state.boostLockedOut && state.boost >= BOOST_LOCKOUT_RECOVERY) {
    state.boostLockedOut = false;
  }
  const canBoost = input.boostPressed && !state.boostLockedOut && state.boost > 0.04;
  state.isBoosting = canBoost;
  if (canBoost) {
    state.boost = clamp(state.boost - 0.34 * dt, 0, 1);
    // Reaching the empty threshold latches the lockout (the >0.04 gate above
    // means the meter itself never quite reaches zero while draining).
    if (state.boost <= 0.04) {
      state.boostLockedOut = true;
      state.isBoosting = false;
    }
  } else {
    state.boost = clamp(state.boost + 0.16 * boostRegenMul * dt, 0, 1);
  }

  let targetSpeed =
    lerp(GAME_CONFIG.BASE_MIN_SPEED, GAME_CONFIG.BASE_MAX_SPEED, state.throttle) *
    speedMul;
  if (state.isBoosting) {
    targetSpeed *= GAME_CONFIG.BOOST_MULTIPLIER;
  } else if (input.brakePressed) {
    targetSpeed *= 0.65;
  }

  state.speed = expLerp(state.speed, targetSpeed, GAME_CONFIG.ACCEL_RESPONSE, dt);

  const yawInput = clamp(input.yawInput, -1, 1);
  const pitchInput = clamp(input.pitchInput, -1, 1);

  if (state.barrelRollTimer > 0) {
    state.barrelRollTimer = Math.max(0, state.barrelRollTimer - dt);
    const progress = 1 - state.barrelRollTimer / state.barrelRollDuration;
    // Ease dwells near the 90/270 knife-edge attitudes so a missile pass timed
    // with the roll reads clearly instead of flashing through.
    const eased = progress + (0.35 * Math.sin(progress * Math.PI * 4)) / (Math.PI * 4);
    // Flip sideways left (-1) when turning left, or right (+1) when straight/turning right
    state.roll = wrapAngle(state.barrelRollDir * eased * Math.PI * 2);
  } else {
    state.yaw = wrapAngle(state.yaw + yawInput * GAME_CONFIG.YAW_RATE * dt);
    const targetRoll = yawInput * GAME_CONFIG.MAX_BANK;
    state.roll = expLerp(state.roll, targetRoll, 5.5, dt);
  }

  if (Math.abs(pitchInput) > 0.01) {
    state.pitch = clamp(
      state.pitch + pitchInput * GAME_CONFIG.PITCH_RATE * dt,
      -GAME_CONFIG.MAX_PITCH,
      GAME_CONFIG.MAX_PITCH
    );
  } else {
    // Gentle nose auto-leveling when no pitch input is held
    state.pitch = expLerp(state.pitch, 0, 1.15, dt);
  }

  const cosPitch = Math.cos(state.pitch);
  state.velocity.x = Math.sin(state.yaw) * cosPitch * state.speed;
  state.velocity.y = Math.cos(state.yaw) * cosPitch * state.speed;
  state.velocity.z = Math.sin(state.pitch) * state.speed;

  state.position.x += state.velocity.x * dt;
  state.position.y += state.velocity.y * dt;
  state.position.z += state.velocity.z * dt;

  const groundHeight = getGroundHeight(state.position.x, state.position.y);
  const minSafeZ = groundHeight + GAME_CONFIG.MIN_ALTITUDE;
  let crashed = false;

  if (groundHeight > 0 && state.position.z <= groundHeight + 2) {
    // Collided with island cliff or ground
    crashed = true;
    state.position.z = groundHeight + 2;
  } else if (groundHeight === 0 && state.position.z <= 3 && state.pitch < -0.25) {
    // Steep dive into water
    crashed = true;
    state.position.z = 3;
  } else if (state.position.z < minSafeZ) {
    // Gentle low-altitude skim above water or sloping beach
    state.position.z = expLerp(state.position.z, minSafeZ, 12, dt);
    if (state.pitch < 0.04) {
      state.pitch = expLerp(state.pitch, 0.06, 10, dt);
    }
  } else if (state.position.z > GAME_CONFIG.MAX_ALTITUDE) {
    state.position.z = GAME_CONFIG.MAX_ALTITUDE;
    if (state.pitch > 0) {
      state.pitch = expLerp(state.pitch, 0, 8, dt);
    }
  }

  state.altitudeAboveGround = Math.max(0, state.position.z - groundHeight);
  return { crashed };
}
