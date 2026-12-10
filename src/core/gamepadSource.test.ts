import { afterEach, describe, expect, it, vi } from 'vitest';
import { pollGamepadPausePressed, readGamepadIntent } from './GamepadSource';

interface FakeButton {
  pressed: boolean;
  value: number;
}

function fakePad(buttons: FakeButton[]) {
  return {
    index: 0,
    connected: true,
    buttons,
    axes: [0, 0],
  } as unknown as Gamepad;
}

function makeButtons(): FakeButton[] {
  return Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
}

describe('pollGamepadPausePressed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('edge-detects the Start button (9): fires once per press', () => {
    const buttons = makeButtons();
    const pad = fakePad(buttons);
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });

    expect(pollGamepadPausePressed()).toBe(false);
    buttons[9]!.pressed = true;
    expect(pollGamepadPausePressed()).toBe(true);
    expect(pollGamepadPausePressed()).toBe(false); // held: no repeat
    buttons[9]!.pressed = false;
    expect(pollGamepadPausePressed()).toBe(false);
    buttons[9]!.pressed = true;
    expect(pollGamepadPausePressed()).toBe(true);
    buttons[9]!.pressed = false;
    pollGamepadPausePressed();
  });

  it('does not consume gameplay button edges from readGamepadIntent', () => {
    const buttons = makeButtons();
    const pad = fakePad(buttons);
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });

    buttons[9]!.pressed = true; // Start
    buttons[5]!.pressed = true; // RB: fireMissile edge
    expect(pollGamepadPausePressed()).toBe(true);
    const intent = readGamepadIntent();
    expect(intent.fireMissile).toBe(true);
    buttons[9]!.pressed = false;
    buttons[5]!.pressed = false;
    pollGamepadPausePressed();
    readGamepadIntent();
  });

  it('returns false with no gamepad connected', () => {
    vi.stubGlobal('navigator', { getGamepads: () => [null] });
    expect(pollGamepadPausePressed()).toBe(false);
  });
});
