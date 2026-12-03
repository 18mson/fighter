import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraMode, CameraState } from '../types';
import { expLerp, expLerpAngle, expLerpVec3 } from '../utils/MathUtils';
import type { CameraRig } from './Camera';
import { ChaseCamera } from './ChaseCamera';
import { CockpitCamera } from './CockpitCamera';
import { OverheadCamera } from './OverheadCamera';

const MODE_ORDER: CameraMode[] = ['chase', 'overhead', 'cockpit'];
const DEFAULT_TRANSITION_SPEED = 7.5;

export class CameraController {
  private mode: CameraMode = 'chase';
  private transitionSpeed = DEFAULT_TRANSITION_SPEED;
  private cinematicRig: CameraRig | null = null;
  private returnBlendTimer = 0;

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

  beginCinematic(rig: CameraRig): void {
    this.cinematicRig = rig;
    this.returnBlendTimer = 0;
  }

  endCinematic(): void {
    this.cinematicRig = null;
    this.returnBlendTimer = 1.15;
  }

  isCinematic(): boolean {
    return this.cinematicRig !== null;
  }

  snapToTarget(aircraft: AircraftState): void {
    const activeRig = this.cinematicRig ?? this.rigs[this.mode];
    const target = activeRig.computeTarget(aircraft);
    this.state = {
      position: { ...target.position },
      yaw: target.yaw,
      pitch: target.pitch,
      roll: target.roll,
      focalLength: target.focalLength,
    };
  }

  update(aircraft: AircraftState, dt: number): void {
    const activeRig = this.cinematicRig ?? this.rigs[this.mode];
    const target = activeRig.computeTarget(aircraft);

    let baseSpeed = this.transitionSpeed;
    if (this.cinematicRig) {
      baseSpeed = 4.5;
    } else if (this.returnBlendTimer > 0) {
      this.returnBlendTimer = Math.max(0, this.returnBlendTimer - dt);
      const t = 1 - this.returnBlendTimer / 1.15;
      baseSpeed = 2.6 + t * (this.transitionSpeed - 2.6);
    }

    const isCockpitActive = !this.cinematicRig && this.mode === 'cockpit' && this.returnBlendTimer <= 0;
    const posSpeed = isCockpitActive ? baseSpeed * 2.4 : baseSpeed;
    const rotSpeed = isCockpitActive ? baseSpeed * 2.2 : baseSpeed * 1.15;

    this.state.position = expLerpVec3(this.state.position, target.position, posSpeed, dt);
    this.state.yaw = expLerpAngle(this.state.yaw, target.yaw, rotSpeed, dt);
    this.state.pitch = expLerpAngle(this.state.pitch, target.pitch, rotSpeed, dt);
    this.state.roll = expLerpAngle(this.state.roll, target.roll, rotSpeed, dt);
    this.state.focalLength = expLerp(this.state.focalLength, target.focalLength, baseSpeed, dt);
  }

  getState(): CameraState {
    return this.state;
  }
}
