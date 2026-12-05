import type { QualityPreset } from '../core/GameConfig';
import type { LoopStats } from '../core/GameLoop';
import type { ProfilerSnapshot } from '../rendering/RenderProfiler';
import type { AircraftState, CameraMode } from '../types';

export interface DebugSnapshot {
  loop: LoopStats;
  profiler: ProfilerSnapshot;
  cameraMode: CameraMode;
  quality: QualityPreset;
  internalWidth: number;
  internalHeight: number;
  aircraft: AircraftState;
  visibleObjects: number;
  activeChunks: number;
  enemiesAlive: number;
  seed: number;
  showGrid: boolean;
  showSliceDebug: boolean;
  /** One-line network status (RTT, corrections...) when playing online. */
  net?: string;
}

export class DebugPanel {
  private readonly element: HTMLElement;
  private visible = false;

  constructor(element: HTMLElement) {
    this.element = element;
  }

  toggle(): boolean {
    this.visible = !this.visible;
    this.element.classList.toggle('hidden', !this.visible);
    return this.visible;
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(snap: DebugSnapshot): void {
    if (!this.visible) return;
    const {
      loop,
      profiler,
      cameraMode,
      quality,
      internalWidth,
      internalHeight,
      aircraft,
      visibleObjects,
      activeChunks,
      enemiesAlive,
      seed,
      showGrid,
      showSliceDebug,
      net,
    } = snap;
    this.element.textContent =
      `FPS: ${loop.fps} (${loop.frameTimeMs.toFixed(1)}ms | upd ${loop.updateTimeMs.toFixed(2)}ms | rnd ${profiler.avgFrameMs.toFixed(2)}ms p95 ${profiler.p95FrameMs.toFixed(2)}ms)\n` +
      `STAGES: ter ${profiler.terrainMs.toFixed(2)}ms | spr ${profiler.spritesMs.toFixed(2)}ms | sort ${profiler.sortTimeMs.toFixed(2)}ms | pst ${profiler.postMs.toFixed(2)}ms | hud ${profiler.hudMs.toFixed(2)}ms\n` +
      `CAM: ${cameraMode} | QUAL: ${quality} (${internalWidth}x${internalHeight}) | POS: (${aircraft.position.x.toFixed(0)}, ${aircraft.position.y.toFixed(0)}, ${aircraft.position.z.toFixed(0)})\n` +
      `SPD: ${aircraft.speed.toFixed(1)} | AGL: ${aircraft.altitudeAboveGround.toFixed(1)} | OBJ: ${visibleObjects} | CHUNKS: ${activeChunks} | ENM: ${enemiesAlive} | SEED: ${seed}\n` +
      `[G] Grid: ${showGrid ? 'ON' : 'OFF'} | [V] Slice: ${showSliceDebug ? 'ON' : 'OFF'} | [P] Quality` +
      (net ? `\nNET: ${net}` : '');
  }
}
