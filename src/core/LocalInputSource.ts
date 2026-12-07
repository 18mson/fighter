import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { clamp } from '../utils/MathUtils';
import { readGamepadIntent } from './GamepadSource';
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

  const gp = readGamepadIntent();
  if (yaw === 0 && gp.yaw !== 0) yaw = gp.yaw;
  if (pitch === 0 && gp.pitch !== 0) pitch = gp.pitch;

  intent.yaw = clamp(yaw, -1, 1);
  intent.pitch = clamp(pitch, -1, 1);
  intent.boost =
    input.isDown('ShiftLeft') || input.isDown('ShiftRight') || input.isVirtualDown('boost') || gp.boost;
  intent.brake = input.isDown('KeyB') || input.isVirtualDown('brake') || gp.brake;
  intent.fireCannon = input.isDown('Space') || input.isVirtualDown('fire') || gp.fireCannon;
  intent.fireMissile =
    input.wasJustPressed('KeyF') ||
    input.wasJustPressed('KeyR') ||
    input.wasJustPressed('KeyI') ||
    input.wasVirtualPressed('missile') ||
    gp.fireMissile;
  intent.evade =
    input.wasJustPressed('KeyX') ||
    input.wasJustPressed('KeyM') ||
    input.wasVirtualPressed('evade') ||
    gp.evade;
  intent.rearMissile =
    input.wasJustPressed('KeyZ') ||
    input.wasJustPressed('KeyL') ||
    input.wasVirtualPressed('rear') ||
    gp.rearMissile;
  intent.emp =
    input.wasJustPressed('KeyQ') ||
    input.wasJustPressed('KeyJ') ||
    input.wasVirtualPressed('emp') ||
    gp.emp;
  intent.repair =
    input.wasJustPressed('KeyE') ||
    input.wasJustPressed('KeyK') ||
    input.wasVirtualPressed('repair') ||
    gp.repair;
  return intent;
}
