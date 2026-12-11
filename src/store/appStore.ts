import { create } from 'zustand';
import type { LobbyService } from '../net/lobby/LobbyService';

export type AppScreen = 'menu' | 'playing' | 'test' | 'characters' | 'mech';

export interface BannerState {
  kind: 'info' | 'error';
  text: string;
  roomCode?: string;
}

interface AppStoreState {
  screen: AppScreen;
  banner: BannerState | null;
  menuError: string;
  lobby: LobbyService | undefined;
  lobbyNote: string;
  setScreen: (screen: AppScreen) => void;
  showBanner: (kind: 'info' | 'error', text: string, roomCode?: string) => void;
  hideBanner: () => void;
  setMenuError: (error: string) => void;
  setLobby: (lobby: LobbyService | undefined, lobbyNote: string) => void;
}

export const useAppStore = create<AppStoreState>((set) => ({
  screen: 'menu',
  banner: null,
  menuError: '',
  lobby: undefined,
  lobbyNote: '',
  setScreen: (screen) => set({ screen }),
  showBanner: (kind, text, roomCode) => set({ banner: { kind, text, roomCode } }),
  hideBanner: () => set({ banner: null }),
  setMenuError: (menuError) => set({ menuError }),
  setLobby: (lobby, lobbyNote) => set({ lobby, lobbyNote }),
}));
