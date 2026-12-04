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

  const pointer = input.getPointerSteer();
  if (pointer.active) {
    if (yaw === 0) yaw = pointer.x;
    if (pitch === 0) pitch = -pointer.y;
  }

  intent.yaw = clamp(yaw, -1, 1);
  intent.pitch = clamp(pitch, -1, 1);
  intent.boost = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
  intent.brake = input.isDown('KeyB');
  intent.fireCannon = input.isDown('Space');
  intent.evade = input.wasJustPressed('KeyX') || input.wasJustPressed('KeyF');
  intent.rearMissile = input.wasJustPressed('KeyZ');
  intent.emp = input.wasJustPressed('KeyQ');
  intent.repair = input.wasJustPressed('KeyE');
  return intent;
}
