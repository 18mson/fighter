import { GAME_CONFIG } from './GameConfig';

const MAX_CATCH_UP_STEPS = 4;

export interface LoopStats {
  fps: number;
  frameTimeMs: number;
  updateTimeMs: number;
  renderTimeMs: number;
}

export class GameLoop {
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private running = false;

  private fpsCounter = 0;
  private fpsTimer = 0;
  private currentFps = 60;
  private lastFrameTimeMs = 16.67;
  private lastUpdateTimeMs = 0;
  private lastRenderTimeMs = 0;

  private readonly fixedDt: number;
  private readonly maxDelta: number;
  private readonly onUpdate: (dt: number) => void;
  private readonly onRender: () => void;
  /** Optional presentation slow-mo: scales both elapsed time and the sim step size. */
  private timeScaleProvider: (() => number) | null = null;

  setTimeScaleProvider(provider: (() => number) | null): void {
    this.timeScaleProvider = provider;
  }

  constructor(
    onUpdate: (dt: number) => void,
    onRender: () => void,
    fixedDt = GAME_CONFIG.FIXED_DT,
    maxDelta = GAME_CONFIG.MAX_FRAME_DELTA
  ) {
    this.onUpdate = onUpdate;
    this.onRender = onRender;
    this.fixedDt = fixedDt;
    this.maxDelta = maxDelta;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTimestamp = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  getStats(): LoopStats {
    return {
      fps: this.currentFps,
      frameTimeMs: this.lastFrameTimeMs,
      updateTimeMs: this.lastUpdateTimeMs,
      renderTimeMs: this.lastRenderTimeMs,
    };
  }

  private readonly tick = (timestamp: number): void => {
    if (!this.running) return;

    const rawDeltaSec = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    this.lastFrameTimeMs = rawDeltaSec * 1000;

    let clampedDelta = Math.min(Math.max(rawDeltaSec, 0), this.maxDelta);
    // Snap near-exact 60Hz / 120Hz frame intervals to prevent accumulator beat jitter
    if (Math.abs(clampedDelta - this.fixedDt) < 0.0015) {
      clampedDelta = this.fixedDt;
    } else if (Math.abs(clampedDelta - this.fixedDt * 0.5) < 0.001) {
      clampedDelta = this.fixedDt * 0.5;
    }
    // Slow-mo shrinks the step itself instead of starving the sim of steps:
    // at 0.25x the sim advances in 1/240s sub-steps every rendered frame, so
    // motion stays at display rate while sim-time flows slower. Feeding fewer
    // full steps looked like lag (world updated ~15x/s). At scale 1 this is
    // exactly the classic fixed step.
    const timeScale = this.timeScaleProvider
      ? Math.max(0.05, Math.min(1, this.timeScaleProvider()))
      : 1;
    const stepDt = this.fixedDt * timeScale;
    this.accumulator += clampedDelta * timeScale;

    const updateStart = performance.now();
    let steps = 0;
    while (this.accumulator >= stepDt && steps < MAX_CATCH_UP_STEPS) {
      this.onUpdate(stepDt);
      this.accumulator -= stepDt;
      steps++;
    }
    if (steps === MAX_CATCH_UP_STEPS && this.accumulator >= stepDt) {
      this.accumulator %= stepDt;
    }
    this.lastUpdateTimeMs = performance.now() - updateStart;

    const renderStart = performance.now();
    this.onRender();
    this.lastRenderTimeMs = performance.now() - renderStart;

    this.fpsCounter++;
    this.fpsTimer += rawDeltaSec;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.fpsCounter / this.fpsTimer);
      this.fpsCounter = 0;
      this.fpsTimer = 0;
    }

    this.rafId = requestAnimationFrame(this.tick);
  };
}
