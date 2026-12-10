import type { AircraftState, CameraState, Vector3 } from '../types';
import type { CameraRig } from './Camera';
import { clamp } from '../utils/MathUtils';

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function lerpVec3(a: Vector3, b: Vector3, t: number): Vector3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/**
 * Cinematic boss-entrance rig driven by entrance progress (0..1):
 * starts low in front of the incoming boss, dollies to its flank as it
 * closes, then pulls back behind the player for the handoff to normal play.
 * All anchors are computed from the live boss/player positions each frame,
 * so the framing survives the player turning during the entrance.
 */
export class BossCinematicCamera implements CameraRig {
  /** Faster than the rescue rig: the boss covers ground quickly during entrance. */
  readonly trackingSpeed = 9;
  private bossPos: Vector3 = { x: 0, y: 0, z: 0 };
  private leadPos: Vector3 = { x: 0, y: 0, z: 0 };
  private prevBossPos: Vector3 = { x: 0, y: 0, z: 0 };
  private prevProgress = 0;
  private hasPrev = false;
  private playerPos: Vector3 = { x: 0, y: 0, z: 0 };
  private playerYaw = 0;
  private progress = 0;

  updateTimeline(progress: number, bossPos: Vector3, playerPos: Vector3, playerYaw: number): void {
    this.progress = clamp(progress, 0, 1);
    // Lead only the look direction by ~0.3s so the smoothed controller camera
    // (which lags a moving target) keeps the boss framed; anchors stay on the
    // actual boss position so the rig does not overshoot when it turns.
    this.bossPos = { ...bossPos };
    this.leadPos = { ...bossPos };
    const dProgress = this.progress - this.prevProgress;
    if (this.hasPrev && dProgress > 1e-5) {
      const secondsPerProgress = 5; // all boss entrances last 5s
      const dtApprox = dProgress * secondsPerProgress;
      const lead = 0.22 / dtApprox;
      const lx = (bossPos.x - this.prevBossPos.x) * lead;
      const ly = (bossPos.y - this.prevBossPos.y) * lead;
      const lz = (bossPos.z - this.prevBossPos.z) * lead;
      const llen = Math.hypot(lx, ly, lz);
      const capped = llen > 50 ? 50 / llen : 1;
      this.leadPos = { x: bossPos.x + lx * capped, y: bossPos.y + ly * capped, z: bossPos.z + lz * capped };
    }
    this.prevBossPos = { ...bossPos };
    this.prevProgress = this.progress;
    this.hasPrev = true;
    this.playerPos = { ...playerPos };
    this.playerYaw = playerYaw;
  }

  computeTarget(_aircraft: AircraftState): CameraState {
    const boss = this.bossPos;
    const player = this.playerPos;
    const p = this.progress;

    // Approach axis (boss -> player), and its right vector.
    let ax = player.x - boss.x;
    let ay = player.y - boss.y;
    const alen = Math.hypot(ax, ay);
    if (alen < 1) {
      ax = Math.sin(this.playerYaw);
      ay = Math.cos(this.playerYaw);
    } else {
      ax /= alen;
      ay /= alen;
    }
    const axisYaw = Math.atan2(ax, ay);
    const right = { x: Math.cos(axisYaw), y: -Math.sin(axisYaw) };
    const fwd = { x: Math.sin(this.playerYaw), y: Math.cos(this.playerYaw) };

    const approach: Vector3 = {
      x: boss.x + ax * 72 + right.x * 46,
      y: boss.y + ay * 72 + right.y * 46,
      z: boss.z - 14,
    };
    const flank: Vector3 = {
      x: boss.x + ax * 6 + right.x * 96,
      y: boss.y + ay * 6 + right.y * 96,
      z: boss.z + 8,
    };
    const chase: Vector3 = {
      x: player.x - fwd.x * 72,
      y: player.y - fwd.y * 72,
      z: player.z + 18,
    };

    const pos =
      p < 0.55
        ? lerpVec3(approach, flank, smoothstep01(p / 0.55))
        : lerpVec3(flank, chase, smoothstep01((p - 0.55) / 0.45));
    pos.z = Math.max(16, pos.z);

    const dx = this.leadPos.x - pos.x;
    const dy = this.leadPos.y - pos.y;
    const dz = this.leadPos.z - 3 - pos.z;
    const horiz = Math.max(1e-3, Math.hypot(dx, dy));

    return {
      position: pos,
      yaw: Math.atan2(dx, dy),
      pitch: Math.atan2(dz, horiz),
      roll: 0,
      focalLength: 250 - 30 * smoothstep01(p),
    };
  }
}
