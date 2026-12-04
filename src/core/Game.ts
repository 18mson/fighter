import { GAME_MODES, type GameMode } from '../sim/GameMode';
import type { InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import { Simulation } from '../sim/Simulation';
import { loadSettings } from '../ui/SettingsPanel';
import { Presenter } from '../view/Presenter';
import { World } from '../world/World';
import { GameLoop } from './GameLoop';
import { InputManager } from './InputManager';
import { readLocalIntent } from './LocalInputSource';
import { parseQueryHarness, type QueryHarnessParams } from './QueryHarness';

export interface GameOptions {
  mode?: GameMode;
  /** World/match seed. Online, the host chooses this and everyone else receives it. */
  seed?: number;
  localPlayerName?: string;
}

/**
 * Thin orchestrator: owns the loop and wires input -> Simulation -> Presenter.
 * All gameplay lives in `Simulation`; everything visible/audible lives in `Presenter`.
 */
export class Game {
  readonly sim: Simulation;
  readonly localPlayerId: PlayerId;

  private readonly input = new InputManager();
  private readonly loop: GameLoop;
  private readonly presenter: Presenter;
  private readonly world: World;
  private readonly frozen: boolean;

  constructor(
    canvas: HTMLCanvasElement,
    hudContainer: HTMLElement,
    debugContainer: HTMLElement,
    buffContainer: HTMLElement,
    options: GameOptions = {}
  ) {
    const harness = parseQueryHarness();
    const settings = loadSettings();
    const seed = options.seed ?? harness.seed ?? Math.floor(Math.random() * 900000) + 100000;

    this.world = new World(seed);
    this.world.weather = harness.weather ?? settings.weather;
    if (harness.time !== undefined) this.world.time = harness.time;
    this.world.setCloudCount(settings.cloudCount);
    this.frozen = harness.freeze;

    this.sim = new Simulation({
      seed,
      mode: options.mode ?? GAME_MODES.single,
      terrain: this.world,
    });
    const local = this.sim.addPlayer(options.localPlayerName ?? 'Pilot');
    this.localPlayerId = local.id;
    applyHarnessPose(harness, local.state);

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
    });

    this.world.update(harness.time ?? 0, local.state.position);
    if (harness.time !== undefined) this.world.time = harness.time;
    if (harness.cam) this.presenter.camera.setMode(harness.cam);
    this.presenter.snapCamera();

    if (harness.eject) this.replayEjection(harness);

    this.input.attach(canvas);
  }

  start(): void {
    this.loop.start();
  }

  destroy(): void {
    this.loop.stop();
    this.presenter.destroy();
  }

  /** One fixed simulation tick. */
  private update(dt: number): void {
    if (this.presenter.isBuffModalOpen()) {
      if (this.input.wasJustPressed('Digit1')) this.presenter.pickBuffIndex(0);
      else if (this.input.wasJustPressed('Digit2')) this.presenter.pickBuffIndex(1);
      else if (this.input.wasJustPressed('Digit3')) this.presenter.pickBuffIndex(2);
      // Offline the world holds still while you choose; online it never pauses.
      if (this.sim.mode.pauseOnBuffPick) {
        this.input.endFrame();
        return;
      }
    }

    this.presenter.handleUiKeys(this.input);

    if (!this.frozen) {
      const intents = new Map<PlayerId, InputIntent>([[this.localPlayerId, readLocalIntent(this.input)]]);
      const events = this.sim.step(dt, intents);
      this.presenter.onSimStep(dt, events);
    }

    this.input.endFrame();
  }

  private render(): void {
    this.presenter.render();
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
  }
}
