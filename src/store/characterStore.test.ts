import { describe, expect, it } from 'vitest';
import {
  CHARACTER_KEY,
  MECH_UNLOCK_KEY,
  loadCharacterProgress,
  saveCharacterProgress,
  shouldUnlockMechTrooper,
  type CharacterStorage,
} from './characterStore';
import type { SimEvent } from '../sim/SimEvents';

function memoryStorage(initial: Record<string, string> = {}): CharacterStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

const runComplete: SimEvent = { type: 'runComplete', level: 10, kills: 42, elapsedSec: 600, deaths: 0 };

describe('character progress persistence', () => {
  it('starts locked on the pilot', () => {
    expect(loadCharacterProgress(memoryStorage())).toEqual({ mechUnlocked: false, character: 'pilot' });
  });

  it('round-trips unlock + mech selection', () => {
    const storage = memoryStorage();
    saveCharacterProgress({ mechUnlocked: true, character: 'mech-trooper' }, storage);
    expect(storage.data.get(MECH_UNLOCK_KEY)).toBe('1');
    expect(storage.data.get(CHARACTER_KEY)).toBe('mech-trooper');
    expect(loadCharacterProgress(storage)).toEqual({ mechUnlocked: true, character: 'mech-trooper' });
  });

  it('degrades a mech selection to pilot while still locked', () => {
    const storage = memoryStorage({ [MECH_UNLOCK_KEY]: '0', [CHARACTER_KEY]: 'mech-trooper' });
    expect(loadCharacterProgress(storage)).toEqual({ mechUnlocked: false, character: 'pilot' });
  });

  it('ignores garbage saved values', () => {
    const storage = memoryStorage({ [MECH_UNLOCK_KEY]: 'yes', [CHARACTER_KEY]: 'ufo' });
    expect(loadCharacterProgress(storage)).toEqual({ mechUnlocked: false, character: 'pilot' });
  });
});

describe('shouldUnlockMechTrooper', () => {
  it('unlocks only on a flawless (0-death) completion in an eligible run', () => {
    expect(shouldUnlockMechTrooper([runComplete], true)).toBe(true);
    expect(shouldUnlockMechTrooper([runComplete], false)).toBe(false);
    expect(shouldUnlockMechTrooper([], true)).toBe(false);
    expect(shouldUnlockMechTrooper([{ type: 'gameOver', level: 10, kills: 1, elapsedSec: 1, deaths: 1 }], true)).toBe(false);
    // Campaign: the run continues after a death, but finishing with deaths > 0 must not unlock.
    expect(shouldUnlockMechTrooper([{ ...runComplete, deaths: 1 }], true)).toBe(false);
  });
});
