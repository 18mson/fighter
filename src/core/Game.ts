import type { HudAction } from '../components/HudOverlay';
import { LoopbackDemoDriver, parseNetHarness } from '../net/LoopbackDemoDriver';
import { deriveWorldSeed, randomRunSeed } from './runSeed';
import { GAME_MODES, type GameMode } from '../sim/GameMode';
import type { PlayerId } from '../sim/ids';
import { Simulation } from '../sim/Simulation';
import { loadSettings } from '../ui/SettingsPanel';
import { Presenter } from '../view/Presenter';
import { World } from '../world/World';
import { GameLoop } from './GameLoop';
import { InputManager } from './InputManager';
import { OfflineDriver, type MatchDriver } from './MatchDriver';
import { PracticeDirector } from './PracticeDirector';
import { readLocalIntent } from './LocalInputSource';
import type { GamepadBindingsMap, KeyBindingsMap } from './KeyBindings';
import { BOSS_INTRO_DURATION, BRIEFING_DURATION } from '../sim/LevelDirector';
import { LEVEL_DEFS } from '../sim/levels/LevelDefs';
import type { BossId } from '../sim/boss/BossDefs';
import { pollGamepadPausePressed, readGamepadIntent } from './GamepadSource';
import { parseQueryHarness, type QueryHarnessParams } from './QueryHarness';
import { shouldUnlockMechTrooper, useCharacterStore } from '../store/characterStore';
import type { CharacterId } from '../sim/PlayerSim';
import { useGameStore } from '../store/gameStore';
import { usePracticeStore } from '../store/practiceStore';

export interface GameOptions {
  mode?: GameMode;
  /** World/match seed. Online, the host chooses this and everyone else receives it. */
  seed?: number;
  localPlayerName?: string;
  /** Builds the match driver once the world exists (used for online play). */
  driverFactory?: (terrain: World) => MatchDriver;
  /** Runs guided step-by-step Practice tutorial mode. */
  practice?: boolean;
  /** Character hull for the local player (defaults to the jet pilot). */
  character?: CharacterId;
  /** Eligible runs only (Hardcore/seeded offline, Campaign): a flawless completion (Iron Man down, 0 deaths) unlocks the Mech Trooper. */
  mechUnlockEligible?: boolean;
  /** Offline director single: in-app handler to restart with a fresh run seed (reroll key). */
  onRerollSeed?: (newSeed: number) => void;
}

/**
 * Thin orchestrator: owns the loop and wires input -> Simulation -> Presenter.
 * All gameplay lives in `Simulation`; everything visible/audible lives in `Presenter`.
 */
export class Game {
  readonly sim: Simulation;
  readonly localPlayerId: PlayerId;
  readonly driver: MatchDriver;

  private readonly input = new InputManager();
  private readonly loop: GameLoop;
  private readonly presenter: Presenter;
  private readonly world: World;
  private readonly frozen: boolean;
  private readonly practiceDirector: PracticeDirector | null = null;
  private readonly mechUnlockEligible: boolean;
  /** Canonical run seed; for offline director runs the sim seed IS the run seed. */
  private readonly runSeed: number;
  /** Offline structured single: island seed derives from runSeed + slot, regenerated per briefing. */
  private readonly offlineDirector: boolean;
  private keyBindings: KeyBindingsMap;
  private gamepadBindings: GamepadBindingsMap;

  constructor(
    canvas: HTMLCanvasElement,
    hudContainer?: HTMLElement,
    debugContainer?: HTMLElement,
    buffContainer?: HTMLElement,
    options: GameOptions = {}
  ) {
    const harness = parseQueryHarness();
    const settings = loadSettings();
    this.keyBindings = settings.keyBindings;
    this.gamepadBindings = settings.gamepadBindings;
    const runSeed = (options.seed ?? harness.seed ?? randomRunSeed()) >>> 0;
    this.runSeed = runSeed;
    this.mechUnlockEligible = options.mechUnlockEligible ?? false;
    const localCharacter = options.character ?? harness.character ?? 'pilot';

    const net = options.driverFactory ? null : parseNetHarness();
    const resolvedOfflineMode = options.practice ? null : (options.mode ?? GAME_MODES.single);
    this.offlineDirector =
      !options.driverFactory && !net && resolvedOfflineMode?.levelMode === 'director';
    const worldSeed = this.offlineDirector ? deriveWorldSeed(runSeed, 1) : runSeed;

    this.world = new World(worldSeed);
    this.world.weather = harness.weather ?? settings.weather;
    if (harness.time !== undefined) this.world.time = harness.time;
    this.world.setCloudCount(settings.cloudCount);
    this.frozen = harness.freeze;
    if (options.driverFactory) {
      this.driver = options.driverFactory(this.world);
    } else if (net) {
      // Online-style play inside one tab: you are a client of a hidden host over a fake bad network.
      this.driver = new LoopbackDemoDriver({
        seed: runSeed,
        mode: net.mode,
        terrain: this.world,
        conditions: net.conditions,
      });
    } else {
      const mode = options.practice
        ? {
            ...GAME_MODES.single,
            progressionEnabled: false,
            levelMode: 'legacy' as const,
            enemyScaling: { base: 0, perExtraPlayer: 0, max: 0 },
          }
        : options.mode ?? GAME_MODES.single;
      const sim = new Simulation({
        seed: runSeed,
        mode,
        terrain: this.world,
        enemyCount: options.practice ? 0 : undefined,
      });
      const offlineLocal = sim.addPlayer(options.localPlayerName ?? 'Pilot', undefined, undefined, localCharacter);
      applyHarnessPose(harness, offlineLocal.state);
      this.driver = new OfflineDriver(sim, offlineLocal.id);
    }
    this.sim = this.driver.sim;
    this.localPlayerId = this.driver.localPlayerId;
    const local = this.sim.getPlayer(this.localPlayerId)!;
    // Online drivers also receive the character (host metadata / client replica);
    // setting it here keeps the local hull right regardless of driver.
    local.character = localCharacter;

    this.loop = new GameLoop(
      (dt) => this.update(dt),
      () => this.render()
    );

    this.presenter = new Presenter({
      canvas,
      hudContainer,
      debugContainer,
      buffContainer,
      sim: this.sim,
      world: this.world,
      localPlayerId: local.id,
      input: this.input,
      settings,
      initialQuality: harness.quality ?? settings.quality,
      getLoopStats: () => this.loop.getStats(),
      onChooseOfferCard: (card) => {
        // Buff cards go through the driver (networked hosts own the pick);
        // repair cards only exist in offline director runs for now.
        if (card.kind === 'buff') this.driver.chooseBuff(card.id);
        else this.sim.chooseBuff(this.localPlayerId, card.id);
      },
      onRerollSeed: this.offlineDirector && options.onRerollSeed
        ? () => options.onRerollSeed!(randomRunSeed())
        : undefined,
      getNetStatus: () => this.driver.netStatus(),
      getNetworkQuality: () => this.driver.getNetworkQuality?.() ?? null,
      debugEnabled: import.meta.env.DEV,
      slowMoEnabled: settings.perfectEvadeSlowMo,
      allowPause: this.driver.kind === 'offline',
      keyBindings: this.keyBindings,
    });

    // Sim-rate slow-mo is offline-only: online the host owns the tick rate, so
    // the dilation envelope drives cosmetics there but never the loop scale.
    this.loop.setTimeScaleProvider(() =>
      this.driver.kind === 'offline' && settings.perfectEvadeSlowMo
        ? this.presenter.getDilationScale()
        : 1
    );

    this.world.update(harness.time ?? 0, local.state.position);
    if (harness.time !== undefined) this.world.time = harness.time;
    if (harness.cam) this.presenter.camera.setMode(harness.cam);
    this.presenter.snapCamera();

    if (harness.eject && this.driver.kind === 'offline') this.replayEjection(harness);
    if (harness.boss && this.driver.kind === 'offline') this.replayBossEntrance(harness.boss);

    if (options.practice) {
      this.practiceDirector = new PracticeDirector(this.sim, this.localPlayerId);
    }

    this.input.attach(canvas);
  }

  start(): void {
    this.loop.start();
  }

  getInput(): InputManager {
    return this.input;
  }

  handleHudAction(action: HudAction): void {
    this.presenter.handleHudAction(action);
  }

  /** Applies remapped controls live (from Home or the pause menu). */
  setKeyBindings(keyBindings: KeyBindingsMap, gamepadBindings: GamepadBindingsMap): void {
    this.keyBindings = keyBindings;
    this.gamepadBindings = gamepadBindings;
    this.presenter.setKeyBindings(keyBindings);
  }

  setControlsPanelOpen(open: boolean): void {
    this.presenter.setControlsPanelOpen(open);
  }

  retryRun(): void {
    this.sim.retryRun(this.localPlayerId);
    if (this.offlineDirector) this.regenerateWorldForSlot(1);
    this.presenter.attachLocalCinematic();
  }

  /** Offline director: island seed derives from runSeed + slot; regenerated at each briefing. */
  private regenerateWorldForSlot(slot: number): void {
    const worldSeed = deriveWorldSeed(this.runSeed, slot);
    const player = this.sim.getPlayer(this.localPlayerId);
    if (!player) return;
    if (worldSeed !== this.world.seed) {
      this.world.regenerate(worldSeed, player.state.position);
    }
    const ground = this.world.getGroundHeightAt(player.state.position.x, player.state.position.y);
    if (player.state.position.z < ground + 140) {
      player.state.position.z = ground + 140;
      player.state.altitudeAboveGround = player.state.position.z - ground;
    }
  }

  debugSkipLevel(): void {
    const offer = this.sim.debugSkipLevel(this.localPlayerId);
    if (offer) {
      useGameStore.getState().openBuffModal(offer.level, offer.cards, (chosenCard) => {
        if (chosenCard.kind === 'buff') this.driver.chooseBuff(chosenCard.id);
        else this.sim.chooseBuff(this.localPlayerId, chosenCard.id);
      });
    }
  }

  destroy(): void {
    this.loop.stop();
    this.presenter.destroy();
    this.driver.dispose?.();
    if (this.practiceDirector) {
      usePracticeStore.getState().stopPractice();
    }
  }

  /**
   * Handles modal/pause states that freeze simulation ticks, keeping audio silenced
   * and input edges flushed. Returns true when the tick should stop early.
   */
  private handleFrozenState(): boolean {
    if (this.practiceDirector) {
      const practice = usePracticeStore.getState();
      if (practice.active) {
        this.practiceDirector.syncForCurrentStep(this.presenter.camera.getMode());
        if (practice.phase === 'intro') {
          this.presenter.silenceAudio();
          if (this.input.wasJustPressed('Enter')) practice.beginStep();
          else if (this.input.wasJustPressed('Tab')) practice.skipStep();
          this.input.endFrame();
          return true;
        }
        if (practice.phase === 'finished') {
          this.presenter.silenceAudio();
          this.input.endFrame();
          return true;
        }
        if (this.input.wasJustPressed('Tab')) {
          practice.skipStep();
          this.practiceDirector.syncForCurrentStep(this.presenter.camera.getMode());
          this.input.endFrame();
          return true;
        }
        if (practice.stepCompleted && this.input.wasJustPressed('Enter')) {
          practice.nextStep();
          this.practiceDirector.syncForCurrentStep(this.presenter.camera.getMode());
          this.input.endFrame();
          return true;
        }
      }
    }

    if (useGameStore.getState().rerollConfirm.open) {
      this.presenter.silenceAudio();
      if (this.input.wasJustPressed('Escape')) {
        useGameStore.getState().closeRerollConfirm();
        this.input.endFrame();
      } else if (this.input.wasJustPressed('Enter')) {
        // Confirming destroys/rebuilds this Game via the app handler; do not touch input after.
        useGameStore.getState().confirmReroll();
      } else {
        this.input.endFrame();
      }
      return true;
    }

    if (this.presenter.isBuffModalOpen()) {
      if (this.input.wasJustPressed('Digit1')) this.presenter.pickBuffIndex(0);
      else if (this.input.wasJustPressed('Digit2')) this.presenter.pickBuffIndex(1);
      else if (this.input.wasJustPressed('Digit3')) this.presenter.pickBuffIndex(2);
      else if (this.input.wasJustPressed('Digit4')) this.presenter.pickBuffIndex(3);
      // Offline the world holds still while you choose; online it never pauses.
      if (this.sim.mode.pauseOnBuffPick && this.driver.kind === 'offline') {
        this.presenter.silenceAudio();
        this.input.endFrame();
        return true;
      }
    }

    this.presenter.handleUiKeys(this.input);
    if (pollGamepadPausePressed()) this.presenter.togglePause();

    // Offline pause (ESC / controller Start / HUD button): world and
    // presentation timers freeze, render continues.
    if (this.presenter.isPaused()) {
      this.presenter.silenceAudio();
      readGamepadIntent(); // keep just-pressed edge tracking fresh while paused
      this.input.endFrame();
      return true;
    }

    return false;
  }

  /** One fixed simulation tick. */
  private update(dt: number): void {
    if (this.handleFrozenState()) return;

    if (!this.frozen) {
      const intent = readLocalIntent(this.input, this.keyBindings, this.gamepadBindings);
      // Edge inputs (evade / fire missile) skip the boss entrance camera.
      if (this.presenter.isBossCinematic() && (intent.evade || intent.fireMissile)) {
        this.presenter.endBossCinematic();
      }
      const events = this.driver.step(dt, intent);
      if (this.offlineDirector) {
        for (const ev of events) {
          if (ev.type === 'levelPhase' && ev.phase === 'briefing') this.regenerateWorldForSlot(ev.level);
        }
      }
      this.presenter.onSimStep(dt, events);
      if (shouldUnlockMechTrooper(events, this.mechUnlockEligible) && useCharacterStore.getState().unlockMechTrooper()) {
        useGameStore.setState((s) => ({ gameOver: { ...s.gameOver, characterUnlocked: true } }));
      }
      this.practiceDirector?.onTick(dt, intent, events, this.presenter.camera.getMode());
    }

    this.input.endFrame();
  }

  private render(): void {
    this.presenter.render();
  }

  /** Debug harness (?boss=final): fast-forward briefing/intro so the boss entrance plays live. */
  private replayBossEntrance(bossId: BossId): void {
    const dir = this.sim.levelDirector;
    if (!dir) return;
    const def = LEVEL_DEFS.find((d) => d.mission.type === 'boss' && d.mission.boss === bossId);
    if (!def) return;
    dir.startLevel(def.id);
    const steps = Math.ceil((BRIEFING_DURATION + BOSS_INTRO_DURATION) * 60);
    for (let i = 0; i < steps; i++) {
      const events = this.sim.step(1 / 60, new Map());
      this.presenter.onSimStep(1 / 60, events);
    }
  }

  /** Debug harness (?eject=1&et=3): jump straight into the rescue cutscene at time `et`. */
  private replayEjection(harness: QueryHarnessParams): void {
    this.sim.forceEjection(this.localPlayerId);
    this.presenter.attachLocalCinematic();
    const steps = Math.round((harness.et ?? 0) * 60);
    for (let i = 0; i < steps; i++) {
      const events = this.sim.step(1 / 60, new Map());
      this.presenter.onSimStep(1 / 60, events);
    }
  }
}

function applyHarnessPose(
  harness: QueryHarnessParams,
  state: { position: { z: number }; pitch: number; roll: number }
): void {
  if (harness.pose === 'low') {
    state.position.z = 54;
    state.pitch = 0.02;
  } else if (harness.pose === 'dive') {
    state.position.z = 165;
    state.pitch = -0.38;
  } else if (harness.pose === 'bank') {
    state.roll = 0.72;
    state.pitch = 0.08;
  } else if (harness.pose === 'knife') {
    state.roll = Math.PI / 2;
    state.pitch = 0.04;
  }
}
