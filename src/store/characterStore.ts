import { create } from 'zustand';
import { isCharacterId, type CharacterId } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';

export const MECH_UNLOCK_KEY = 'fighter.mechUnlocked';
export const CHARACTER_KEY = 'fighter.character';
export const MECH_UNLOCK_REQUIREMENT = 'Defeat Iron Man with 0 deaths (Hardcore Daily Run or Campaign)';

export interface CharacterStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const browserStorage: CharacterStorage = {
  getItem(k: string): string | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem(k: string, v: string): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(k, v);
    } catch {
      /* storage disabled */
    }
  },
};

export interface CharacterProgress {
  mechUnlocked: boolean;
  character: CharacterId;
}

/** Reads persisted progress. A mech selection without the unlock degrades to the pilot. */
export function loadCharacterProgress(storage: CharacterStorage = browserStorage): CharacterProgress {
  const mechUnlocked = storage.getItem(MECH_UNLOCK_KEY) === '1';
  const saved = storage.getItem(CHARACTER_KEY);
  const character: CharacterId = mechUnlocked && isCharacterId(saved) ? saved : 'pilot';
  return { mechUnlocked, character };
}

export function saveCharacterProgress(progress: CharacterProgress, storage: CharacterStorage = browserStorage): void {
  storage.setItem(MECH_UNLOCK_KEY, progress.mechUnlocked ? '1' : '0');
  storage.setItem(CHARACTER_KEY, progress.character);
}

/**
 * Mech eligibility is decided by the app layer, not the sim: only eligible runs
 * (Hardcore (Daily Run) / seeded offline and Campaign) can unlock, and only a
 * flawless completion (Iron Man defeated with 0 deaths) does. A Campaign death
 * respawns and the run continues, but that death forfeits the unlock.
 */
export function shouldUnlockMechTrooper(events: readonly SimEvent[], eligibleRun: boolean): boolean {
  return eligibleRun && events.some((e) => e.type === 'runComplete' && e.deaths === 0);
}

interface CharacterStoreState extends CharacterProgress {
  /** Returns true when this call newly unlocked the mech (it was still locked). */
  unlockMechTrooper(): boolean;
  /** Selects a character; the locked mech cannot be selected. Returns whether it took effect. */
  selectCharacter(id: CharacterId): boolean;
}

export const useCharacterStore = create<CharacterStoreState>((set, get) => ({
  ...loadCharacterProgress(),
  unlockMechTrooper: () => {
    if (get().mechUnlocked) return false;
    const next: CharacterProgress = { mechUnlocked: true, character: get().character };
    saveCharacterProgress(next);
    set(next);
    return true;
  },
  selectCharacter: (id) => {
    const { mechUnlocked, character } = get();
    if (id === 'mech-trooper' && !mechUnlocked) return false;
    if (id === character) return true;
    const next: CharacterProgress = { mechUnlocked, character: id };
    saveCharacterProgress(next);
    set(next);
    return true;
  },
}));
