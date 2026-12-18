import { GAME_CONFIG } from '../core/GameConfig';
import type { AircraftState, CameraMode, CameraState } from '../types';
import { expLerp, expLerpAngle, expLerpVec3, lerpAngle } from '../utils/MathUtils';
import type { CameraRig } from './Camera';
import type { CharacterId } from '../sim/PlayerSim';
import { ChaseCamera, type ChaseCameraEffects } from './ChaseCamera';
import { CockpitCamera } from './CockpitCamera';
import { MechCockpitCamera } from './MechCockpitCamera';
import { OverheadCamera } from './OverheadCamera';

const MODE_ORDER: CameraMode[] = ['chase', 'overhead', 'cockpit'];
const DEFAULT_TRANSITION_SPEED = 7.5;
/** Seconds the camera swoops from its previous POV into a cinematic rig's angle. */
export const CINEMATIC_BLEND_SECONDS = 0.9;
/** Seconds the camera arcs forward over the spine into the cockpit. */
export const COCKPIT_BLEND_SECONDS = 1.05;

function smootherstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

export class CameraController {
  private mode: CameraMode = 'chase';
  private transitionSpeed = DEFAULT_TRANSITION_SPEED;
  private cinematicRig: CameraRig | null = null;
  private blendFrom: CameraState | null = null;
  private blendT = 1;
  private blendDuration = CINEMATIC_BLEND_SECONDS;
  private globalFocalOffset = 0;
  private globalRollOffset = 0;

  private readonly rigs: Record<CameraMode, CameraRig> = {
    chase: new ChaseCamera(),
    overhead: new OverheadCamera(),
    cockpit: new CockpitCamera(),
  };

  private character: CharacterId = 'pilot';

  /** Swaps the cockpit rig for the character being flown (jet seat vs mech head). */
  setCharacter(character: CharacterId): void {
    if (character === this.character) return;
    this.character = character;
    this.rigs.cockpit = character === 'mech-trooper' ? new MechCockpitCamera() : new CockpitCamera();
  }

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
    if (mode === this.mode) return;
    this.mode = mode;
    // Animated entry into the cockpit: swoop forward along a lifted arc over
    // the spine and settle into the seat, instead of an exp-lerp dash through
    // the fuselage. Applies however the mode was selected (key, HUD, harness).
    if (mode === 'cockpit' && !this.cinematicRig) {
      this.captureBlendFrom(COCKPIT_BLEND_SECONDS);
    }
  }

  cycleMode(): CameraMode {
    const idx = MODE_ORDER.indexOf(this.mode);
    this.setMode(MODE_ORDER[(idx + 1) % MODE_ORDER.length]);
    return this.mode;
  }

  setTransitionSpeed(speed: number): void {
    this.transitionSpeed = Math.max(1, speed);
  }

  /** Presentation effects for the chase rig (e.g. perfect-evade slow-mo framing). */
  setChaseEffects(effects: ChaseCameraEffects): void {
    (this.rigs.chase as ChaseCamera).effects = { ...effects };
  }

  /** Additive post-rig offsets applied across all camera modes (chase, overhead, cockpit). */
  setGlobalEffects(effects: { focalOffset?: number; rollOffset?: number }): void {
    this.globalFocalOffset = effects.focalOffset ?? 0;
    this.globalRollOffset = effects.rollOffset ?? 0;
  }

  private captureBlendFrom(duration: number = CINEMATIC_BLEND_SECONDS): void {
    this.blendFrom = {
      position: { ...this.state.position },
      yaw: this.state.yaw,
      pitch: this.state.pitch,
      roll: this.state.roll,
      focalLength: this.state.focalLength,
    };
    this.blendT = 0;
    this.blendDuration = duration;
  }

  beginCinematic(rig: CameraRig): void {
    this.cinematicRig = rig;
    // Remember the current POV so update() can swoop from it into the rig's
    // angle instead of cutting (or drifting) there.
    this.captureBlendFrom();
  }

  endCinematic(): void {
    this.cinematicRig = null;
    // Swoop back to the player's own rig the same way: a lifted arc from the
    // cinematic angle to behind-the-plane, never an instant snap.
    this.captureBlendFrom(this.mode === 'cockpit' ? COCKPIT_BLEND_SECONDS : CINEMATIC_BLEND_SECONDS);
  }

  isCinematic(): boolean {
    return this.cinematicRig !== null;
  }

  /** True while a swoop blend (cinematic or cockpit entry) is still travelling. */
  isTransitioning(): boolean {
    return this.blendFrom !== null && this.blendT < 1;
  }

  /** Cockpit camera fully arrived: in cockpit mode, not cinematic, blend done. */
  isCockpitSettled(): boolean {
    return this.mode === 'cockpit' && !this.cinematicRig && !this.isTransitioning();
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
    this.blendFrom = null;
    this.blendT = 1;
  }

  update(aircraft: AircraftState, dt: number): void {
    const activeRig = this.cinematicRig ?? this.rigs[this.mode];
    const target = activeRig.computeTarget(aircraft);

    // Swoop: for the first moments after entering (or leaving) a cinematic,
    // travel from the captured previous POV to the rig's (moving) angle along
    // a lifted arc, with smootherstep easing — rushing in, settling onto the
    // rig as the blend ends. Never an instant snap.
    if (this.blendFrom && this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendDuration);
      const s = smootherstep01(this.blendT);
      const from = this.blendFrom;
      const dist = Math.hypot(
        target.position.x - from.position.x,
        target.position.y - from.position.y,
        target.position.z - from.position.z
      );
      const lift = Math.max(6, Math.min(36, dist * 0.18));
      const cx = (from.position.x + target.position.x) / 2;
      const cy = (from.position.y + target.position.y) / 2;
      const cz = (from.position.z + target.position.z) / 2 + lift;
      const a = (1 - s) * (1 - s);
      const b = 2 * (1 - s) * s;
      const c = s * s;
      this.state = {
        position: {
          x: a * from.position.x + b * cx + c * target.position.x,
          y: a * from.position.y + b * cy + c * target.position.y,
          z: a * from.position.z + b * cz + c * target.position.z,
        },
        yaw: lerpAngle(from.yaw, target.yaw, s),
        pitch: from.pitch + (target.pitch - from.pitch) * s,
        roll: from.roll + (target.roll - from.roll) * s,
        focalLength: from.focalLength + (target.focalLength - from.focalLength) * s,
      };
      if (this.blendT >= 1) this.blendFrom = null;
      return;
    }

    let baseSpeed = this.transitionSpeed;
    if (this.cinematicRig) {
      baseSpeed = this.cinematicRig.trackingSpeed ?? 4.5;
    }

    const isCockpitActive = !this.cinematicRig && this.mode === 'cockpit' && this.blendT >= 1;
    const posSpeed = isCockpitActive ? baseSpeed * 2.4 : baseSpeed;
    const rotSpeed = isCockpitActive ? baseSpeed * 2.2 : baseSpeed * 1.15;

    this.state.position = expLerpVec3(this.state.position, target.position, posSpeed, dt);
    this.state.yaw = expLerpAngle(this.state.yaw, target.yaw, rotSpeed, dt);
    this.state.pitch = expLerpAngle(this.state.pitch, target.pitch, rotSpeed, dt);
    this.state.roll = expLerpAngle(this.state.roll, target.roll, rotSpeed, dt);
    this.state.focalLength = expLerp(this.state.focalLength, target.focalLength, baseSpeed, dt);
  }

  getState(): CameraState {
    if (this.globalFocalOffset === 0 && this.globalRollOffset === 0) {
      return this.state;
    }
    return {
      ...this.state,
      roll: this.state.roll + this.globalRollOffset,
      focalLength: Math.max(80, this.state.focalLength + this.globalFocalOffset),
    };
  }
}
