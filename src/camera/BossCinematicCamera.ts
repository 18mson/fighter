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
  private bossPos: Vector3 = { x: 0, y: 0, z: 0 };
  private playerPos: Vector3 = { x: 0, y: 0, z: 0 };
  private playerYaw = 0;
  private progress = 0;

  updateTimeline(progress: number, bossPos: Vector3, playerPos: Vector3, playerYaw: number): void {
    this.progress = clamp(progress, 0, 1);
    this.bossPos = { ...bossPos };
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
      x: boss.x + ax * 46 + right.x * 36,
      y: boss.y + ay * 46 + right.y * 36,
      z: boss.z - 10,
    };
    const flank: Vector3 = {
      x: boss.x + ax * 6 + right.x * 74,
      y: boss.y + ay * 6 + right.y * 74,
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

    const dx = boss.x - pos.x;
    const dy = boss.y - pos.y;
    const dz = boss.z - 3 - pos.z;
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
