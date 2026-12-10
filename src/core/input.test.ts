import { describe, expect, it } from 'vitest';
import { InputManager } from './InputManager';
import { readLocalIntent } from './LocalInputSource';
import { sanitizeKeyBindings } from './KeyBindings';

describe('Virtual gamepad input', () => {
  it('maps virtual analog stick and buttons into InputIntent with edge-trigger clearing', () => {
    const input = new InputManager();

    input.setVirtualStick(0.8, -0.5, true);
    input.setVirtualButton('fire', true);
    input.setVirtualButton('boost', true);
    input.setVirtualButton('brake', true);
    input.setVirtualButton('evade', true);
    input.setVirtualButton('rear', true);
    input.setVirtualButton('emp', true);
    input.setVirtualButton('repair', true);

    const firstTick = readLocalIntent(input);
    expect(firstTick.yaw).toBeGreaterThan(0.7);
    expect(firstTick.pitch).toBeLessThan(-0.4);
    expect(firstTick.fireCannon).toBe(true);
    expect(firstTick.boost).toBe(true);
    expect(firstTick.brake).toBe(true);
    expect(firstTick.evade).toBe(true);
    expect(firstTick.rearMissile).toBe(true);
    expect(firstTick.emp).toBe(true);
    expect(firstTick.repair).toBe(true);

    input.endFrame();

    // Held buttons remain true, edge-triggered buttons reset to false
    const secondTick = readLocalIntent(input);
    expect(secondTick.fireCannon).toBe(true);
    expect(secondTick.boost).toBe(true);
    expect(secondTick.brake).toBe(true);
    expect(secondTick.evade).toBe(false);
    expect(secondTick.rearMissile).toBe(false);
    expect(secondTick.emp).toBe(false);
    expect(secondTick.repair).toBe(false);

    input.setVirtualStick(0, 0, false);
    input.setVirtualButton('fire', false);
    input.setVirtualButton('boost', false);
    input.setVirtualButton('brake', false);

    const releasedTick = readLocalIntent(input);
    expect(releasedTick.yaw).toBe(0);
    expect(releasedTick.pitch).toBe(0);
    expect(releasedTick.fireCannon).toBe(false);
    expect(releasedTick.boost).toBe(false);
    expect(releasedTick.brake).toBe(false);
  });

  it('reads gameplay keys from custom bindings instead of defaults', () => {
    const input = new InputManager();
    const bindings = sanitizeKeyBindings({
      yawLeft: ['KeyJ'],
      yawRight: ['KeyL'],
      pitchUp: ['KeyI'],
      pitchDown: ['KeyK'],
      boost: ['CapsLock'],
      evade: ['KeyU'],
      fireMissile: ['KeyO'],
    });

    // Default keys no longer drive flight.
    input.simulateKeyDown('KeyA');
    input.simulateKeyDown('KeyX');
    let intent = readLocalIntent(input, bindings);
    expect(intent.yaw).toBe(0);
    expect(intent.evade).toBe(false);
    input.simulateKeyUp('KeyA');
    input.simulateKeyUp('KeyX');
    input.endFrame();

    // Remapped keys do.
    input.simulateKeyDown('KeyJ');
    input.simulateKeyDown('KeyI');
    input.simulateKeyDown('CapsLock');
    input.simulateKeyDown('KeyU');
    input.simulateKeyDown('KeyO');
    intent = readLocalIntent(input, bindings);
    expect(intent.yaw).toBeLessThan(0);
    expect(intent.pitch).toBeGreaterThan(0);
    expect(intent.boost).toBe(true);
    expect(intent.evade).toBe(true);
    expect(intent.fireMissile).toBe(true);
  });

  it('applies deadzone to virtual analog stick near center', () => {
    const input = new InputManager();
    input.setVirtualStick(0.05, -0.04, true);

    const intent = readLocalIntent(input);
    expect(intent.yaw).toBe(0);
    expect(intent.pitch).toBe(0);
  });
});
