import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';

const DEADZONE = 0.15;

function applyDeadzone(val: number): number {
  if (Math.abs(val) < DEADZONE) return 0;
  return (val - Math.sign(val) * DEADZONE) / (1 - DEADZONE);
}

const prevButtons = new Map<number, boolean[]>();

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

/** Polls the first connected HTML5 Gamepad and returns an InputIntent. */
export function readGamepadIntent(): InputIntent {
  const intent = createNeutralIntent();
  const pad = firstConnectedPad();
  if (!pad) return intent;

  const prev = prevButtons.get(pad.index) ?? [];
  const justPressed = (index: number): boolean => isPressed(pad!, index) && !prev[index];

  intent.yaw = applyDeadzone(pad.axes[0] ?? 0);
  intent.pitch = applyDeadzone(-(pad.axes[1] ?? 0));

  intent.fireCannon = isPressed(pad, 7) || isPressed(pad, 0); // RT or A/Cross
  intent.fireMissile = justPressed(5) || justPressed(1); // RB or B/Circle
  intent.evade = justPressed(4) || justPressed(2); // LB or X/Square
  intent.boost = isPressed(pad, 6) || isPressed(pad, 3); // LT or Y/Triangle
  intent.brake = isPressed(pad, 12); // D-Pad Up
  intent.rearMissile = justPressed(13) || justPressed(10); // D-Pad Down or L3
  intent.emp = justPressed(14); // D-Pad Left
  intent.repair = justPressed(15); // D-Pad Right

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
