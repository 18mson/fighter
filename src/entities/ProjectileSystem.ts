import { projectPoint } from '../engine/Projection';
import { bodyVecToWorld, SHOULDER_POS } from './IronManKinematics';
import { NO_ID, type PlayerId } from '../sim/ids';
import type { AircraftState, CameraState, RenderableItem, Vector3 } from '../types';

export interface Projectile {
  active: boolean;
  position: Vector3;
  velocity: Vector3;
  life: number;
  ownerId: PlayerId;
  ownerTeam: number;
  /** Extra enemies this bolt may pass through (Piercing Rounds). */
  pierceRemaining: number;
  piercedIds: number[];
}

export const CANNON_COOLDOWN = 0.14;

export interface ProjectileState {
  position: Vector3;
  velocity: Vector3;
  life: number;
  ownerId: PlayerId;
  ownerTeam: number;
  pierceRemaining?: number;
  piercedIds?: number[];
}

const MAX_PROJECTILES = 48;

export class ProjectileSystem {
  private readonly pool: Projectile[] = [];

  constructor() {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.pool.push({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        life: 0,
        ownerId: NO_ID,
        ownerTeam: 0,
        pierceRemaining: 0,
        piercedIds: [],
      });
    }
  }

  /**
   * Spawns the cannon bolts. Cooldown is owned by the firing player's weapon state.
   * The jet fires twin wing guns; the Mech Trooper's bolts leave its shoulders
   * beside the head instead (mechShoulders), via the same body-frame transform
   * the sim uses for its missile hands.
   */
  fire(
    aircraft: AircraftState,
    spreadShot: boolean,
    ownerId: PlayerId = NO_ID,
    ownerTeam = 0,
    opts: { mechShoulders?: boolean; pierce?: number } = {}
  ): void {

    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);
    const cosPitch = Math.cos(aircraft.pitch);
    const sinPitch = Math.sin(aircraft.pitch);
    const speed = aircraft.speed + 520;

    // Right vector for twin wing-mounted cannons (+ optional center bolt).
    // Wing guns sit at the wing leading edge (~±12 lateral, ~+1 forward in
    // world units — the wingtips are swept well aft of the nose), so bolts
    // visibly leave the wings in every view, overhead included. The optional
    // center bolt (spreadShot) instead sits at the nose tip (~+13 forward).
    const rightX = cosYaw;
    const rightY = -sinYaw;
    const sides = spreadShot ? [-1, 0, 1] : [-1, 1];

    for (const side of sides) {
      const fwd = side === 0 ? 13 : 1;
      const lat = side * 12;
      let origin: Vector3;
      if (opts.mechShoulders) {
        // Shoulder guns beside the head, placed forward of the shoulder joint
        // at the pauldron's front edge: from overhead/top-down cameras a bolt
        // spawned at the joint itself is buried in the torso silhouette and
        // looks like it leaves from the body/thighs. The optional center bolt
        // leaves from the head crest.
        const local =
          side === 0
            ? { x: 0, f: 14, z: 1 }
            : { x: side * (SHOULDER_POS.x + 1.5), f: SHOULDER_POS.f + 6, z: SHOULDER_POS.z + 2 };
        const off = bodyVecToWorld(local, aircraft.yaw, aircraft.pitch, aircraft.roll);
        // Mech FK is in voxels; the hull runs 0.5 world units per voxel.
        const VOX = 0.5;
        origin = {
          x: aircraft.position.x + off.x * VOX,
          y: aircraft.position.y + off.y * VOX,
          z: aircraft.position.z + off.z * VOX,
        };
      } else {
        origin = {
          x: aircraft.position.x + sinYaw * fwd + rightX * lat,
          y: aircraft.position.y + cosYaw * fwd + rightY * lat,
          z: aircraft.position.z + (side === 0 ? 2 : 1),
        };
      }
      this.spawn(
        origin,
        {
          x: sinYaw * cosPitch * speed,
          y: cosYaw * cosPitch * speed,
          z: sinPitch * speed,
        },
        ownerId,
        ownerTeam,
        opts.pierce ?? 0
      );
    }
  }

  /**
   * Spawns enemy cannon bolt(s) aimed toward `targetPos` (marked with ownerTeam = -1).
   * Options (all optional, defaults reproduce the legacy single aimed bolt):
   * - `aimPoint`: aim here instead of `targetPos` (caller applies lead prediction).
   * - `fanYawOffsetsRad`: one bolt per yaw offset around the aim direction (fan shot).
   * - `jitterRad`: caller-supplied deterministic yaw jitter, so aim randomness stays
   *   in the sim's seeded rng instead of `Math.random()` inside this system.
   */
  fireEnemyBolt(
    origin: Vector3,
    targetPos: Vector3,
    speed = 460,
    opts: { aimPoint?: Vector3; fanYawOffsetsRad?: readonly number[]; jitterRad?: number } = {}
  ): void {
    const aim = opts.aimPoint ?? targetPos;
    const baseDx = aim.x - origin.x;
    const baseDy = aim.y - origin.y;
    const dz = aim.z - origin.z;
    const dist = Math.hypot(baseDx, baseDy, dz);
    if (dist <= 1e-4) return;
    const jitter = opts.jitterRad ?? 0;
    const fan = opts.fanYawOffsetsRad && opts.fanYawOffsetsRad.length > 0 ? opts.fanYawOffsetsRad : [0];
    for (const fanOffset of fan) {
      const yaw = jitter + fanOffset;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const dx = baseDx * cosY - baseDy * sinY;
      const dy = baseDx * sinY + baseDy * cosY;
      const inv = speed / dist;
      this.spawn(
        { x: origin.x, y: origin.y, z: origin.z },
        { x: dx * inv, y: dy * inv, z: dz * inv },
        NO_ID,
        -1
      );
    }
  }

  private spawn(position: Vector3, velocity: Vector3, ownerId: PlayerId, ownerTeam: number, pierce = 0): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) {
        p.active = true;
        p.position = position;
        p.velocity = velocity;
        p.life = 1.35;
        p.ownerId = ownerId;
        p.ownerTeam = ownerTeam;
        p.pierceRemaining = pierce;
        p.piercedIds.length = 0;
        return;
      }
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.position.x += p.velocity.x * dt;
      p.position.y += p.velocity.y * dt;
      p.position.z += p.velocity.z * dt;
    }
  }

  exportState(): ProjectileState[] {
    return this.pool
      .filter((p) => p.active)
      .map((p) => ({
        position: { ...p.position },
        velocity: { ...p.velocity },
        life: p.life,
        ownerId: p.ownerId,
        ownerTeam: p.ownerTeam,
        pierceRemaining: p.pierceRemaining,
        piercedIds: [...p.piercedIds],
      }));
  }

  importState(list: readonly ProjectileState[]): void {
    for (const p of this.pool) p.active = false;
    list.slice(0, this.pool.length).forEach((st, i) => {
      const p = this.pool[i];
      p.active = true;
      p.position = { ...st.position };
      p.velocity = { ...st.velocity };
      p.life = st.life;
      p.ownerId = st.ownerId;
      p.ownerTeam = st.ownerTeam;
      p.pierceRemaining = st.pierceRemaining ?? 0;
      p.piercedIds = st.piercedIds ? [...st.piercedIds] : [];
    });
  }

  getActiveProjectiles(): readonly Projectile[] {
    return this.pool;
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      const proj = projectPoint(p.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 10) continue;
      }

      const size = Math.max(2, Math.round(3.5 * proj.scale));
      // Tracer streak behind the bolt: bolts move ~12 units/frame, so a bare
      // dot teleports; the streak connects it back to its wing gun so the
      // shots visibly stream out of the wings (right and left).
      const tail = {
        x: p.position.x - p.velocity.x * 0.035,
        y: p.position.y - p.velocity.y * 0.035,
        z: p.position.z - p.velocity.z * 0.035,
      };
      const tailProj = projectPoint(tail, camera, { width, height });
      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          if (tailProj.visible) {
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#f97316';
            ctx.lineWidth = Math.max(1, size * 0.55);
            ctx.beginPath();
            ctx.moveTo(tailProj.screenX, tailProj.screenY);
            ctx.lineTo(proj.screenX, proj.screenY);
            ctx.stroke();
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = Math.max(1, size * 0.28);
            ctx.beginPath();
            ctx.moveTo(tailProj.screenX, tailProj.screenY);
            ctx.lineTo(proj.screenX, proj.screenY);
            ctx.stroke();
          }
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(
            Math.round(proj.screenX - size * 0.5),
            Math.round(proj.screenY - size * 0.5),
            size,
            size
          );
          ctx.fillStyle = '#f97316';
          ctx.fillRect(
            Math.round(proj.screenX - size * 0.25),
            Math.round(proj.screenY - size * 0.25),
            Math.max(1, Math.floor(size * 0.5)),
            Math.max(1, Math.floor(size * 0.5))
          );
        },
      });
    }
  }
}
