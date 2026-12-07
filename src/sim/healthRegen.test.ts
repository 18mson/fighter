import { describe, expect, it } from 'vitest';
import { RoguelikeManager } from '../core/RoguelikeManager';
import { HealthRegen, REGEN_DEFAULT_CAP_RATIO, REGEN_DEFAULT_DELAY, REGEN_DEFAULT_RATE } from './HealthRegen';

describe('HealthRegen & nanite_weave (G2)', () => {
  it('waits 6s after damage, heals at +3 HP/s, and caps at 90% max HP', () => {
    const regen = new HealthRegen();
    let hp = 60;
    const maxHp = 100;

    regen.onDamage(REGEN_DEFAULT_DELAY);
    expect(regen.delayTimer).toBe(6);

    // During 6s cooldown: no healing
    for (let i = 0; i < 5; i++) {
      hp = regen.update(1, hp, maxHp, true, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
      expect(hp).toBe(60);
      expect(regen.active).toBe(false);
    }

    // Finish remaining 1s of cooldown
    hp = regen.update(1, hp, maxHp, true, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
    expect(hp).toBe(60);

    // Next 1s heals +3 HP
    hp = regen.update(1, hp, maxHp, true, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
    expect(hp).toBe(63);
    expect(regen.active).toBe(true);

    // Taking damage again resets the cooldown
    regen.onDamage(REGEN_DEFAULT_DELAY);
    hp = regen.update(1, hp, maxHp, true, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
    expect(hp).toBe(63);
    expect(regen.active).toBe(false);

    // Skip cooldown and heal up to cap (90)
    regen.delayTimer = 0;
    for (let i = 0; i < 20; i++) {
      hp = regen.update(1, hp, maxHp, true, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
    }
    expect(hp).toBe(90);
    expect(regen.active).toBe(false);
  });

  it('does not heal when player is not alive', () => {
    const regen = new HealthRegen();
    const hp = regen.update(5, 30, 100, false, REGEN_DEFAULT_RATE, REGEN_DEFAULT_CAP_RATIO);
    expect(hp).toBe(30);
    expect(regen.active).toBe(false);
  });

  it('nanite_weave buff reduces delay (min 2.5s), increases rate and cap', () => {
    const prog = new RoguelikeManager();
    expect(prog.modifiers.regenDelay).toBe(6.0);
    expect(prog.modifiers.regenRate).toBe(3.0);
    expect(prog.modifiers.regenCapRatio).toBe(0.9);

    prog.applyBuff('nanite_weave');
    expect(prog.modifiers.regenDelay).toBeCloseTo(4.5);
    expect(prog.modifiers.regenRate).toBe(5.0);
    expect(prog.modifiers.regenCapRatio).toBeCloseTo(1.0);

    prog.applyBuff('nanite_weave');
    prog.applyBuff('nanite_weave');
    expect(prog.modifiers.regenDelay).toBe(2.5);
    expect(prog.modifiers.regenRate).toBe(9.0);
    expect(prog.modifiers.regenCapRatio).toBe(1.0);
  });
});
