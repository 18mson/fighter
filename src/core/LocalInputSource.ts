import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { clamp } from '../utils/MathUtils';
import { readGamepadIntent } from './GamepadSource';
import type { InputManager } from './InputManager';
import {
  sanitizeGamepadBindings,
  sanitizeKeyBindings,
  type GamepadBindingsMap,
  type KeyBindingsMap,
} from './KeyBindings';

const DEFAULT_KEY_BINDINGS = sanitizeKeyBindings(undefined);
const DEFAULT_PAD_BINDINGS = sanitizeGamepadBindings(undefined);

/**
 * Converts the local keyboard/pointer/gamepad into a plain InputIntent.
 * Keyboard slots and gamepad buttons come from the player's bindings
 * (primary + alternatives); virtual touch controls are unaffected.
 */
export function readLocalIntent(
  input: InputManager,
  keyBindings: KeyBindingsMap = DEFAULT_KEY_BINDINGS,
  gamepadBindings: GamepadBindingsMap = DEFAULT_PAD_BINDINGS
): InputIntent {
  const intent = createNeutralIntent();
  const down = (action: keyof KeyBindingsMap): boolean =>
    (keyBindings[action] ?? []).some((code) => code !== '' && input.isDown(code));
  const pressed = (action: keyof KeyBindingsMap): boolean =>
    (keyBindings[action] ?? []).some((code) => code !== '' && input.wasJustPressed(code));

  let yaw = 0;
  if (down('yawLeft')) yaw -= 1;
  if (down('yawRight')) yaw += 1;

  let pitch = 0;
  if (down('pitchUp')) pitch += 1;
  if (down('pitchDown')) pitch -= 1;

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

  const gp = readGamepadIntent(gamepadBindings);
  if (yaw === 0 && gp.yaw !== 0) yaw = gp.yaw;
  if (pitch === 0 && gp.pitch !== 0) pitch = gp.pitch;

  intent.yaw = clamp(yaw, -1, 1);
  intent.pitch = clamp(pitch, -1, 1);
  intent.boost = down('boost') || input.isVirtualDown('boost') || gp.boost;
  intent.brake = down('brake') || input.isVirtualDown('brake') || gp.brake;
  intent.fireCannon = down('fireCannon') || input.isVirtualDown('fire') || gp.fireCannon;
  intent.fireMissile = pressed('fireMissile') || input.wasVirtualPressed('missile') || gp.fireMissile;
  intent.evade = pressed('evade') || input.wasVirtualPressed('evade') || gp.evade;
  intent.rearMissile = pressed('rearMissile') || input.wasVirtualPressed('rear') || gp.rearMissile;
  intent.emp = pressed('emp') || input.wasVirtualPressed('emp') || gp.emp;
  intent.repair = pressed('repair') || input.wasVirtualPressed('repair') || gp.repair;
  return intent;
}
