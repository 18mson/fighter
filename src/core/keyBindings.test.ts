import { describe, expect, it } from 'vitest';
import {
  defaultBindings,
  formatKeyLabel,
  sanitizeAllBindings,
  sanitizeGamepadBindings,
  sanitizeKeyBindings,
  setGamepadSlot,
  setKeyboardSlot,
} from './KeyBindings';

describe('defaultBindings', () => {
  it('ships the current defaults including alternatives', () => {
    const { keyboard, gamepad } = defaultBindings();
    expect(keyboard.yawLeft).toEqual(['KeyA', 'ArrowLeft']);
    expect(keyboard.evade).toEqual(['KeyX', 'KeyM']);
    expect(keyboard.fireMissile).toEqual(['KeyF', 'KeyR', 'KeyI']);
    expect(gamepad.fireCannon).toEqual([7, 0]);
    expect(gamepad.evade).toEqual([4, 2]);
  });

  it('sanitize(undefined) resolves the KeyR conflict in favor of fireMissile', () => {
    const kb = sanitizeKeyBindings(undefined);
    expect(kb.fireMissile).toContain('KeyR');
    expect(kb.rerollSeed).toEqual([]);
  });
});

describe('sanitizeKeyBindings', () => {
  it('drops invalid codes, reserved keys, and duplicates (first action wins)', () => {
    const kb = sanitizeKeyBindings({
      evade: ['KeyG', 'Escape', 'F12', 'KeyG', '', 42, 'KeyH'],
      boost: ['KeyG', 'ShiftLeft'],
      fireCannon: 'Space',
      yawLeft: [],
    });
    // Boost (Flight) is sanitized before Evade (Weapons), so it wins KeyG.
    expect(kb.boost).toEqual(['KeyG', 'ShiftLeft']);
    expect(kb.evade).toEqual(['KeyH']);
    // Non-array stored value falls back to defaults.
    expect(kb.fireCannon).toEqual(['Space']);
    // Explicitly cleared stays cleared.
    expect(kb.yawLeft).toEqual([]);
    // Missing actions get defaults.
    expect(kb.pitchUp).toEqual(['KeyW', 'ArrowUp']);
  });

  it('caps slots at three', () => {
    const kb = sanitizeKeyBindings({ brake: ['KeyB', 'KeyN', 'KeyM', 'KeyX'] });
    expect(kb.brake).toHaveLength(3);
  });
});

describe('sanitizeGamepadBindings', () => {
  it('drops the reserved Start button (9) and out-of-range indices', () => {
    const pad = sanitizeGamepadBindings({ evade: [9, 4, -1, 99, 2.5, 2] });
    expect(pad.evade).toEqual([4, 2]);
  });

  it('falls back to defaults when missing', () => {
    expect(sanitizeGamepadBindings(undefined).boost).toEqual([6, 3]);
  });
});

describe('slot assignment', () => {
  it('assigning a key removes it from every other action slot', () => {
    const start = sanitizeKeyBindings(undefined);
    const next = setKeyboardSlot(start, 'evade', 1, 'KeyF');
    expect(next.evade).toContain('KeyF');
    expect(next.fireMissile).not.toContain('KeyF');
  });

  it('clearing a slot leaves an empty marker the sanitizer drops', () => {
    const start = sanitizeKeyBindings(undefined);
    const cleared = setKeyboardSlot(start, 'evade', 0, null);
    expect(cleared.evade?.[0]).toBe('');
    expect(sanitizeKeyBindings(cleared).evade).toEqual(['KeyM']);
  });

  it('gamepad assignment strips the button elsewhere, reserved Start excluded by UI', () => {
    const start = sanitizeGamepadBindings(undefined);
    const next = setGamepadSlot(start, 'evade', 0, 5);
    expect(next.evade?.[0]).toBe(5);
    expect(next.fireMissile).not.toContain(5);
  });
});

describe('sanitizeAllBindings', () => {
  it('returns both maps', () => {
    const all = sanitizeAllBindings({ boost: ['KeyB'] }, { boost: [3] });
    expect(all.keyboard.boost).toEqual(['KeyB']);
    expect(all.gamepad.boost).toEqual([3]);
  });
});

describe('formatKeyLabel', () => {
  it('humanizes common codes', () => {
    expect(formatKeyLabel('KeyW')).toBe('W');
    expect(formatKeyLabel('Digit1')).toBe('1');
    expect(formatKeyLabel('Space')).toBe('Space');
    expect(formatKeyLabel('ShiftLeft')).toBe('Shift');
    expect(formatKeyLabel('ArrowUp')).toBe('↑');
  });
});
