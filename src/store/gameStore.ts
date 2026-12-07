import { create } from 'zustand';
import type { BuffDefinition, BuffId } from '../core/RoguelikeManager';
import type { DebugSnapshot } from '../ui/DebugPanel';
import type { HudState } from '../ui/HUD';
import type { MobileControlsState } from '../ui/MobileControls';

export interface BuffModalState {
  open: boolean;
  levelCleared: number;
  cards: [BuffDefinition, BuffDefinition, BuffDefinition] | null;
  onPick: ((id: BuffId) => void) | null;
}

const INITIAL_MOBILE_STATE: MobileControlsState = {
  empUnlocked: false,
  empCooldown: 0,
  repairUnlocked: false,
  repairCooldown: 0,
  evadeReady: true,
  inEvadeWindow: false,
  ejectionPhase: 'idle',
};

const INITIAL_BUFF_MODAL: BuffModalState = {
  open: false,
  levelCleared: 1,
  cards: null,
  onPick: null,
};

interface GameStoreState {
  hud: HudState | null;
  debugVisible: boolean;
  debugSnapshot: DebugSnapshot | null;
  buffModal: BuffModalState;
  mobileEnabled: boolean;
  mobileState: MobileControlsState;
  setHud: (hud: HudState) => void;
  toggleDebug: () => boolean;
  setDebugVisible: (visible: boolean) => void;
  setDebugSnapshot: (snap: DebugSnapshot) => void;
  openBuffModal: (
    levelCleared: number,
    cards: [BuffDefinition, BuffDefinition, BuffDefinition],
    onPick: (id: BuffId) => void
  ) => void;
  pickBuffIndex: (idx: number) => boolean;
  closeBuffModal: () => void;
  setMobileEnabled: (enabled: boolean) => void;
  setMobileState: (mobileState: MobileControlsState) => void;
  reset: () => void;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  hud: null,
  debugVisible: false,
  debugSnapshot: null,
  buffModal: INITIAL_BUFF_MODAL,
  mobileEnabled: false,
  mobileState: INITIAL_MOBILE_STATE,

  setHud: (hud) => set({ hud }),

  toggleDebug: () => {
    const next = !get().debugVisible;
    set({ debugVisible: next });
    return next;
  },

  setDebugVisible: (debugVisible) => set({ debugVisible }),

  setDebugSnapshot: (debugSnapshot) => set({ debugSnapshot }),

  openBuffModal: (levelCleared, cards, onPick) =>
    set({
      buffModal: {
        open: true,
        levelCleared,
        cards,
        onPick,
      },
    }),

  pickBuffIndex: (idx) => {
    const { buffModal } = get();
    if (!buffModal.open || !buffModal.cards || !buffModal.onPick || idx < 0 || idx >= buffModal.cards.length) {
      return false;
    }
    const chosen = buffModal.cards[idx];
    const cb = buffModal.onPick;
    set({ buffModal: INITIAL_BUFF_MODAL });
    cb(chosen.id);
    return true;
  },

  closeBuffModal: () => set({ buffModal: INITIAL_BUFF_MODAL }),

  setMobileEnabled: (mobileEnabled) => set({ mobileEnabled }),

  setMobileState: (mobileState) => set({ mobileState }),

  reset: () =>
    set({
      hud: null,
      debugVisible: false,
      debugSnapshot: null,
      buffModal: INITIAL_BUFF_MODAL,
      mobileState: INITIAL_MOBILE_STATE,
    }),
}));
