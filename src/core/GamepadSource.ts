import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { sanitizeGamepadBindings, type GamepadBindingsMap } from './KeyBindings';

const DEADZONE = 0.15;

function applyDeadzone(val: number): number {
  if (Math.abs(val) < DEADZONE) return 0;
  return (val - Math.sign(val) * DEADZONE) / (1 - DEADZONE);
}

const prevButtons = new Map<number, boolean[]>();
const DEFAULT_PAD_BINDINGS = sanitizeGamepadBindings(undefined);

function isPressed(pad: Gamepad, index: number): boolean {
  const b = pad.buttons[index];
  return Boolean(b && (b.pressed || b.value > 0.5));
}

function firstConnectedPad(): Gamepad | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  const pads = navigator.getGamepads();
  if (!pads) return null;
  for (let i = 0; i < pads.length; i++) {
    if (pads[i] && pads[i]!.connected) return pads[i]!;
  }
  return null;
}

/** First connected gamepad, for menu/UI navigation polling. */
export function pollFirstConnectedGamepad(): Gamepad | null {
  return firstConnectedPad();
}

/** Polls the first connected HTML5 Gamepad and returns an InputIntent. */
export function readGamepadIntent(
  gamepadBindings: GamepadBindingsMap = DEFAULT_PAD_BINDINGS
): InputIntent {
  const intent = createNeutralIntent();
  const pad = firstConnectedPad();
  if (!pad) return intent;

  const prev = prevButtons.get(pad.index) ?? [];
  const buttonsFor = (action: keyof GamepadBindingsMap): readonly number[] =>
    gamepadBindings[action] ?? [];
  const held = (action: keyof GamepadBindingsMap): boolean =>
    buttonsFor(action).some((i) => i >= 0 && isPressed(pad, i));
  const tapped = (action: keyof GamepadBindingsMap): boolean =>
    buttonsFor(action).some((i) => i >= 0 && isPressed(pad, i) && !prev[i]);

  intent.yaw = applyDeadzone(pad.axes[0] ?? 0);
  intent.pitch = applyDeadzone(-(pad.axes[1] ?? 0));

  intent.fireCannon = held('fireCannon'); // RT or A/Cross by default
  intent.fireMissile = tapped('fireMissile'); // RB or B/Circle
  intent.evade = tapped('evade'); // LB or X/Square
  intent.boost = held('boost'); // LT or Y/Triangle
  intent.brake = held('brake'); // D-Pad Up
  intent.rearMissile = tapped('rearMissile'); // D-Pad Down or L3
  intent.emp = tapped('emp'); // D-Pad Left
  intent.repair = tapped('repair'); // D-Pad Right

  prevButtons.set(
    pad.index,
    pad.buttons.map((_, idx) => isPressed(pad!, idx))
  );
  return intent;
}

let prevPauseButton = false;

/**
 * Edge-detects the Start button (index 9) for pause toggling. Uses its own
 * tracker so polling it alongside readGamepadIntent() never consumes the
 * just-pressed edges of the gameplay buttons. Call once per tick, including
 * while paused (when no intent is read).
 */
export function pollGamepadPausePressed(): boolean {
  const pad = firstConnectedPad();
  if (!pad) {
    prevPauseButton = false;
    return false;
  }
  const pressed = isPressed(pad, 9); // Start / Menu
  const justPressed = pressed && !prevPauseButton;
  prevPauseButton = pressed;
  return justPressed;
}

let prevCaptureButtons: boolean[] = [];

/**
 * Returns the index of the first newly pressed gamepad button, for the
 * controls-remap capture flow. Independent edge tracker (like the pause
 * poller) so capturing never consumes gameplay just-pressed edges.
 */
export function pollAnyGamepadButtonPressed(): number | null {
  const pad = firstConnectedPad();
  if (!pad) {
    prevCaptureButtons = [];
    return null;
  }
  let found: number | null = null;
  const next: boolean[] = [];
  for (let i = 0; i < pad.buttons.length; i++) {
    const pressed = isPressed(pad, i);
    next.push(pressed);
    if (found === null && pressed && !prevCaptureButtons[i]) found = i;
  }
  prevCaptureButtons = next;
  return found;
}
