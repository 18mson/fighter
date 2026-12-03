import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraMode, CameraState } from '../types';
import { expLerp, expLerpAngle, expLerpVec3 } from '../utils/MathUtils';
import type { CameraRig } from './Camera';
import { ChaseCamera } from './ChaseCamera';
import { CockpitCamera } from './CockpitCamera';
import { OverheadCamera } from './OverheadCamera';

const MODE_ORDER: CameraMode[] = ['chase', 'overhead', 'cockpit'];

export class CameraController {
  private mode: CameraMode = 'chase';
  private transitionSpeed = 7.5;

  private readonly rigs: Record<CameraMode, CameraRig> = {
    chase: new ChaseCamera(),
    overhead: new OverheadCamera(),
    cockpit: new CockpitCamera(),
  };

  private state: CameraState = {
    position: { x: 0, y: -92, z: 140 },
    yaw: 0,
    pitch: -0.24,
    roll: 0,
    focalLength: GAME_CONFIG.DEFAULT_FOCAL_LENGTH,
  };

  getMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  cycleMode(): CameraMode {
    const idx = MODE_ORDER.indexOf(this.mode);
    this.mode = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    return this.mode;
  }

  setTransitionSpeed(speed: number): void {
    this.transitionSpeed = Math.max(1, speed);
  }

  snapToTarget(aircraft: AircraftState): void {
    const target = this.rigs[this.mode].computeTarget(aircraft);
    this.state = {
      position: { ...target.position },
      yaw: target.yaw,
      pitch: target.pitch,
      roll: target.roll,
      focalLength: target.focalLength,
    };
  }

  update(aircraft: AircraftState, dt: number): void {
    const target = this.rigs[this.mode].computeTarget(aircraft);
    // Cockpit mode tracks tightly so the nose/canopy feel anchored
    const posSpeed = this.mode === 'cockpit' ? this.transitionSpeed * 2.4 : this.transitionSpeed;
    const rotSpeed = this.mode === 'cockpit' ? this.transitionSpeed * 2.2 : this.transitionSpeed * 1.15;

    this.state.position = expLerpVec3(this.state.position, target.position, posSpeed, dt);
    this.state.yaw = expLerpAngle(this.state.yaw, target.yaw, rotSpeed, dt);
    this.state.pitch = expLerpAngle(this.state.pitch, target.pitch, rotSpeed, dt);
    this.state.roll = expLerpAngle(this.state.roll, target.roll, rotSpeed, dt);
    this.state.focalLength = expLerp(this.state.focalLength, target.focalLength, this.transitionSpeed, dt);
  }

  getState(): CameraState {
    return this.state;
  }
}
