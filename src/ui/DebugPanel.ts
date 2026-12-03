import type { LoopStats } from '../core/GameLoop';
import type { AircraftState, CameraMode } from '../types';

export interface DebugSnapshot {
  loop: LoopStats;
  cameraMode: CameraMode;
  aircraft: AircraftState;
  visibleObjects: number;
  activeChunks: number;
  enemiesAlive: number;
  seed: number;
  showGrid: boolean;
  showSliceDebug: boolean;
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
      cameraMode,
      aircraft,
      visibleObjects,
      activeChunks,
      enemiesAlive,
      seed,
      showGrid,
      showSliceDebug,
    } = snap;
    this.element.textContent =
      `FPS: ${loop.fps} (${loop.frameTimeMs.toFixed(1)}ms | upd ${loop.updateTimeMs.toFixed(2)}ms | rnd ${loop.renderTimeMs.toFixed(2)}ms)\n` +
      `CAM: ${cameraMode} | POS: (${aircraft.position.x.toFixed(0)}, ${aircraft.position.y.toFixed(0)}, ${aircraft.position.z.toFixed(0)})\n` +
      `SPD: ${aircraft.speed.toFixed(1)} | AGL: ${aircraft.altitudeAboveGround.toFixed(1)} | OBJ: ${visibleObjects} | CHUNKS: ${activeChunks} | ENM: ${enemiesAlive} | SEED: ${seed}\n` +
      `[G] Grid: ${showGrid ? 'ON' : 'OFF'} | [V] Slice Debug: ${showSliceDebug ? 'ON' : 'OFF'}`;
  }
}
