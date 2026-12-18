import { create } from 'zustand';
import type { BuffOfferCard } from '../core/RoguelikeManager';
import type { RunSummary } from '../sim/RunSummary';
import type { DebugSnapshot } from '../ui/DebugPanel';
import type { HudState } from '../ui/HUD';
import type { MobileControlsState } from '../ui/MobileControls';

export interface BuffModalState {
  open: boolean;
  levelCleared: number;
  cards: readonly BuffOfferCard[] | null;
  onPick: ((card: BuffOfferCard) => void) | null;
}

export interface GameOverState {
  open: boolean;
  level: number;
  kills: number;
  elapsedSec: number;
  victory?: boolean;
  deaths?: number;
  /** True when this victory newly unlocked the Mech Trooper (flawless eligible run only). */
  characterUnlocked?: boolean;
  /** Director-mode run recap (absent for coop/pvp endings). */
  summary?: RunSummary;
}

const INITIAL_GAME_OVER: GameOverState = {
  open: false,
  level: 1,
  kills: 0,
  elapsedSec: 0,
  victory: false,
  deaths: 0,
};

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

export interface RerollConfirmState {
  open: boolean;
  onConfirm: (() => void) | null;
}

const INITIAL_REROLL_CONFIRM: RerollConfirmState = { open: false, onConfirm: null };

interface GameStoreState {
  hud: HudState | null;
  debugVisible: boolean;
  debugSnapshot: DebugSnapshot | null;
  buffModal: BuffModalState;
  rerollConfirm: RerollConfirmState;
  counterWindow: { id: number; duration: number } | null;
  gameOver: GameOverState;
  mobileEnabled: boolean;
  mobileState: MobileControlsState;
  setHud: (hud: HudState) => void;
  toggleDebug: () => boolean;
  setDebugVisible: (visible: boolean) => void;
  setDebugSnapshot: (snap: DebugSnapshot) => void;
  openBuffModal: (
    levelCleared: number,
    cards: readonly BuffOfferCard[],
    onPick: (card: BuffOfferCard) => void
  ) => void;
  pickBuffIndex: (idx: number) => boolean;
  closeBuffModal: () => void;
  openRerollConfirm: (onConfirm: () => void) => void;
  closeRerollConfirm: () => void;
  confirmReroll: () => void;
  openGameOver: (
    level: number,
    kills: number,
    elapsedSec: number,
    victory?: boolean,
    deaths?: number,
    summary?: RunSummary
  ) => void;
  closeGameOver: () => void;
  setMobileEnabled: (enabled: boolean) => void;
  setMobileState: (mobileState: MobileControlsState) => void;
  reset: () => void;
  triggerCounterWindow: (duration: number) => void;
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  hud: null,
  debugVisible: false,
  debugSnapshot: null,
  buffModal: INITIAL_BUFF_MODAL,
  rerollConfirm: INITIAL_REROLL_CONFIRM,
  counterWindow: null,
  gameOver: INITIAL_GAME_OVER,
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
    cb(chosen);
    return true;
  },

  closeBuffModal: () => set({ buffModal: INITIAL_BUFF_MODAL }),

  openRerollConfirm: (onConfirm) => set({ rerollConfirm: { open: true, onConfirm } }),

  closeRerollConfirm: () => set({ rerollConfirm: INITIAL_REROLL_CONFIRM }),

  confirmReroll: () => {
    const cb = get().rerollConfirm.onConfirm;
    set({ rerollConfirm: INITIAL_REROLL_CONFIRM });
    cb?.();
  },

  openGameOver: (level, kills, elapsedSec, victory = false, deaths = 0, summary) =>
    set({ gameOver: { open: true, level, kills, elapsedSec, victory, deaths, summary } }),

  closeGameOver: () => set({ gameOver: INITIAL_GAME_OVER }),

  setMobileEnabled: (mobileEnabled) => set({ mobileEnabled }),

  setMobileState: (mobileState) => set({ mobileState }),

  triggerCounterWindow: (duration) =>
    set((s) => ({ counterWindow: { id: (s.counterWindow?.id ?? 0) + 1, duration } })),
  reset: () =>
    set({
      hud: null,
      debugVisible: false,
      debugSnapshot: null,
      buffModal: INITIAL_BUFF_MODAL,
      rerollConfirm: INITIAL_REROLL_CONFIRM,
      counterWindow: null,
      gameOver: INITIAL_GAME_OVER,
      mobileState: INITIAL_MOBILE_STATE,
    }),
}));
