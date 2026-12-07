import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { clamp } from '../utils/MathUtils';
import type { InputManager } from './InputManager';

/** Converts the local keyboard/pointer into a plain InputIntent for the current tick. */
export function readLocalIntent(input: InputManager): InputIntent {
  const intent = createNeutralIntent();

  let yaw = 0;
  if (input.isDown('KeyA') || input.isDown('ArrowLeft')) yaw -= 1;
  if (input.isDown('KeyD') || input.isDown('ArrowRight')) yaw += 1;

  let pitch = 0;
  if (input.isDown('KeyW') || input.isDown('ArrowUp')) pitch += 1;
  if (input.isDown('KeyS') || input.isDown('ArrowDown')) pitch -= 1;

  const stick = input.getVirtualStick();
  if (stick.active) {
    if (yaw === 0) yaw = stick.x;
    if (pitch === 0) pitch = stick.y;
  }

  const pointer = input.getPointerSteer();
  if (pointer.active) {
    if (yaw === 0) yaw = pointer.x;
    if (pitch === 0) pitch = -pointer.y;
  }

  intent.yaw = clamp(yaw, -1, 1);
  intent.pitch = clamp(pitch, -1, 1);
  intent.boost =
    input.isDown('ShiftLeft') || input.isDown('ShiftRight') || input.isVirtualDown('boost');
  intent.brake = input.isDown('KeyB') || input.isVirtualDown('brake');
  intent.fireCannon = input.isDown('Space') || input.isVirtualDown('fire');
  intent.fireMissile =
    input.wasJustPressed('KeyF') ||
    input.wasJustPressed('KeyR') ||
    input.wasVirtualPressed('missile');
  intent.evade =
    input.wasJustPressed('KeyX') ||
    input.wasVirtualPressed('evade');
  intent.rearMissile = input.wasJustPressed('KeyZ') || input.wasVirtualPressed('rear');
  intent.emp = input.wasJustPressed('KeyQ') || input.wasVirtualPressed('emp');
  intent.repair = input.wasJustPressed('KeyE') || input.wasVirtualPressed('repair');
  return intent;
}
