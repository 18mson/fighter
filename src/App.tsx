import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BuffModal } from './components/BuffModal';
import { CharacterSelect } from './components/CharacterSelect';
import { MechPreview } from './components/MechPreview';
import { DebugPanel } from './components/DebugPanel';
import { GameOverModal } from './components/GameOverModal';
import { HudOverlay, type HudAction } from './components/HudOverlay';
import { MobileControls } from './components/MobileControls';
import { OnlineMenu, type OnlineMenuHandlers } from './components/OnlineMenu';
import { PracticeOverlay } from './components/PracticeOverlay';
import { TestPage } from './components/TestPage';
import { RoomBanner } from './components/ui';
import { Game } from './core/Game';
import type { InputManager } from './core/InputManager';
import { buildIceServers, type IceEnv } from './net/iceConfig';
import type { LobbyService } from './net/lobby/LobbyService';
import { createSupabaseLobby } from './net/lobby/SupabaseLobby';
import { readSupabaseEnv, SUPABASE_ENV_HELP } from './net/lobby/supabaseEnv';
import { OnlineClientDriver, modeFromWelcome } from './net/OnlineClientDriver';
import { OnlineHostDriver } from './net/OnlineHostDriver';
import { joinRoom } from './net/PeerRoom';
import { GAME_MODES, type PvpRules } from './sim/GameMode';
import { useAppStore } from './store/appStore';
import { useCharacterStore } from './store/characterStore';
import { usePracticeStore } from './store/practiceStore';
import { MENU_CSS } from './ui/menu/menuStyle';
import { loadSettings, saveSettings } from './ui/SettingsPanel';
import type { AllBindings } from './core/KeyBindings';
import { dailySeedForDate } from './core/runSeed';

export const App: React.FC = () => {
  const screen = useAppStore((s) => s.screen);
  const banner = useAppStore((s) => s.banner);
  const menuError = useAppStore((s) => s.menuError);
  const lobby = useAppStore((s) => s.lobby);
  const lobbyNote = useAppStore((s) => s.lobbyNote);
  const setScreen = useAppStore((s) => s.setScreen);
  const showBanner = useAppStore((s) => s.showBanner);
  const hideBanner = useAppStore((s) => s.hideBanner);
  const setMenuError = useAppStore((s) => s.setMenuError);
  const setLobby = useAppStore((s) => s.setLobby);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [activeInput, setActiveInput] = useState<InputManager | null>(null);
  const [bindings, setBindings] = useState<AllBindings>(() => {
    const s = loadSettings();
    return { keyboard: s.keyBindings, gamepad: s.gamepadBindings };
  });

  const updateBindings = useCallback((next: AllBindings): void => {
    setBindings(next);
    const s = loadSettings();
    s.keyBindings = next.keyboard;
    s.gamepadBindings = next.gamepad;
    saveSettings(s);
    gameRef.current?.setKeyBindings(next.keyboard, next.gamepad);
  }, []);

  const handleControlsPanelChange = useCallback((open: boolean): void => {
    gameRef.current?.setControlsPanelOpen(open);
  }, []);
  const iceServers = useMemo(() => buildIceServers(import.meta.env as IceEnv), []);

  useEffect(() => {
    if (document.getElementById('fm-style')) return;
    const s = document.createElement('style');
    s.id = 'fm-style';
    s.textContent = MENU_CSS;
    document.head.appendChild(s);
  }, []);

  const initLobby = useCallback(async (): Promise<{ service?: LobbyService; note: string }> => {
    const env = readSupabaseEnv(import.meta.env as Record<string, unknown>);
    if (!env) {
      setLobby(undefined, SUPABASE_ENV_HELP);
      return { service: undefined, note: SUPABASE_ENV_HELP };
    }
    try {
      const created = await createSupabaseLobby(env.url, env.key);
      setLobby(created, '');
      return { service: created, note: '' };
    } catch (e) {
      console.warn('Lobby disabled:', e);
      const note = `Room list is off: ${e instanceof Error ? e.message : String(e)}`;
      setLobby(undefined, note);
      return { service: undefined, note };
    }
  }, [setLobby]);

  const startOffline = useCallback((seedOverride?: unknown): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    usePracticeStore.getState().stopPractice();
    gameRef.current?.destroy();
    const runSeed = typeof seedOverride === 'number' ? seedOverride >>> 0 : undefined;
    // [ HARDCORE (DAILY RUN) ] / seeded offline: eligible to unlock the Mech Trooper on a flawless finish (Iron Man down, 0 deaths).
    const game = new Game(canvas, undefined, undefined, undefined, {
      seed: runSeed,
      character: useCharacterStore.getState().character,
      mechUnlockEligible: true,
      onRerollSeed: (newSeed) => startOffline(newSeed),
    });
    gameRef.current = game;
    setActiveInput(game.getInput());
    setScreen('playing');
    game.start();
  }, [setScreen]);

  const startTraining = useCallback((): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    usePracticeStore.getState().stopPractice();
    gameRef.current?.destroy();
    // [ CAMPAIGN ]: death respawns and the run continues, but any death forfeits the Mech unlock for that run (0 deaths required).
    const game = new Game(canvas, undefined, undefined, undefined, {
      mode: { ...GAME_MODES.single, noGameOver: true },
      character: useCharacterStore.getState().character,
      mechUnlockEligible: true,
    });
    gameRef.current = game;
    setActiveInput(game.getInput());
    setScreen('playing');
    game.start();
  }, [setScreen]);

  const startPractice = useCallback((): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    gameRef.current?.destroy();
    usePracticeStore.getState().startPractice();
    const game = new Game(canvas, undefined, undefined, undefined, {
      practice: true,
      character: useCharacterStore.getState().character,
    });
    gameRef.current = game;
    setActiveInput(game.getInput());
    setScreen('playing');
    game.start();
  }, [setScreen]);

  const returnToMenu = useCallback((): void => {
    gameRef.current?.destroy();
    gameRef.current = null;
    usePracticeStore.getState().stopPractice();
    setActiveInput(null);
    hideBanner();
    setScreen('menu');
  }, [hideBanner, setScreen]);

  const startHost = useCallback(
    (kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules, lobbyOverride?: LobbyService): void => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const seed = Math.floor(Math.random() * 900000) + 100000;
      const mode =
        kind === 'pvp'
          ? { ...GAME_MODES.pvp, pvpRules: pvpRules ?? GAME_MODES.pvp.pvpRules! }
          : GAME_MODES.coop;
      const activeLobby = lobbyOverride ?? useAppStore.getState().lobby;
      showBanner('info', 'Opening room…');
      gameRef.current?.destroy();
      const game = new Game(canvas, undefined, undefined, undefined, {
        seed,
        mode,
        localPlayerName: name,
        character: useCharacterStore.getState().character,
        driverFactory: (terrain) =>
          new OnlineHostDriver({
            seed,
            mode,
            terrain,
            name,
            character: useCharacterStore.getState().character,
            iceServers,
            onRoomReady: (code) => showBanner('info', `Room code: ${code}`, code),
            lobby: activeLobby,
            onError: (msg) => showBanner('error', `Network error: ${msg}`),
          }),
      });
      gameRef.current = game;
      setActiveInput(game.getInput());
      setScreen('playing');
      game.start();
    },
    [iceServers, setScreen, showBanner]
  );

  const startJoin = useCallback(
    async (code: string, name: string): Promise<void> => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      showBanner('info', `Connecting to ${code.toUpperCase()}…`);
      try {
        const character = useCharacterStore.getState().character;
        const joined = await joinRoom({ code, name, iceServers, character });
        const mode = modeFromWelcome(joined.welcome.mode);
        hideBanner();
        gameRef.current?.destroy();
        const game = new Game(canvas, undefined, undefined, undefined, {
          seed: joined.welcome.seed,
          mode,
          localPlayerName: name,
          character,
          driverFactory: (terrain) =>
            new OnlineClientDriver(joined, {
              name,
              terrain,
              character,
              onDisconnect: (reason) => showBanner('error', `${reason} Reload the page to play again.`),
            }),
        });
        gameRef.current = game;
        setActiveInput(game.getInput());
        setScreen('playing');
        game.start();
      } catch (e) {
        hideBanner();
        setMenuError(e instanceof Error ? e.message : String(e));
        setScreen('menu');
      }
    },
    [hideBanner, iceServers, setMenuError, setScreen, showBanner]
  );

  useEffect(() => {
    const onPageHide = (): void => {
      gameRef.current?.destroy();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      gameRef.current?.destroy();
    };
  }, []);

  useEffect(() => {
    const path = window.location.pathname.replace(/\/+$/, '') || '/';
    if (path === '/test') {
      setScreen('test');
      return;
    }
    if (path === '/mech') {
      setScreen('mech');
      return;
    }
    if (path === '/characters') {
      setScreen('characters');
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const hostParam = params.get('host');
    const joinParam = params.get('join');

    void (async () => {
      if (hostParam === 'coop' || hostParam === 'pvp') {
        const res = await initLobby();
        startHost(hostParam, 'Host', undefined, res.service);
      } else if (joinParam) {
        void startJoin(joinParam, 'Pilot');
      } else {
        await initLobby();
        setScreen('menu');
      }
    })();
  }, [initLobby, setScreen, startHost, startJoin]);

  const menuHandlers = useMemo<OnlineMenuHandlers>(
    () => ({
      offline: startOffline,
      offlineWithSeed: (seed: number) => startOffline(seed),
      daily: () => startOffline(dailySeedForDate()),
      training: startTraining,
      practice: startPractice,
      host: (kind, name, pvpRules) => startHost(kind, name, pvpRules),
      join: (code, name) => void startJoin(code, name),
      character: () => setScreen('characters'),
    }),
    [startHost, startJoin, startOffline, startPractice, startTraining]
  );

  const handleHudAction = useCallback((action: HudAction) => {
    gameRef.current?.handleHudAction(action);
  }, []);

  return (
    <div id="app" className="w-full h-full flex items-center justify-center">
      <div id="viewport" className="relative flex items-center justify-center w-full h-full overflow-hidden touch-none">
        <canvas ref={canvasRef} id="game-canvas" />
        <HudOverlay
          onAction={handleHudAction}
          bindings={bindings}
          onBindingsChange={updateBindings}
          onControlsPanelChange={handleControlsPanelChange}
        />
        <MobileControls input={activeInput} />
        <DebugPanel onSkipLevel={() => gameRef.current?.debugSkipLevel()} />
        <BuffModal />
        <GameOverModal
          onRetry={() => (gameRef.current ? gameRef.current.retryRun() : startOffline())}
          onRetryWithSeed={(seed) => startOffline(seed ?? undefined)}
          onMenu={returnToMenu}
        />
        <PracticeOverlay onExitMenu={returnToMenu} onStartFreeFlight={startOffline} />
      </div>

      {screen === 'menu' && (
        <OnlineMenu
          handlers={menuHandlers}
          error={menuError}
          lobby={lobby}
          lobbyNote={lobbyNote}
          bindings={bindings}
          onBindingsChange={updateBindings}
        />
      )}

      {screen === 'test' && <TestPage />}
      {screen === 'characters' && <CharacterSelect onBack={() => setScreen('menu')} />}
      {screen === 'mech' && <MechPreview />}

      {banner && <RoomBanner banner={banner} />}
    </div>
  );
};
