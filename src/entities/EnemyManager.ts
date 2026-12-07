import type { Vector3 } from '../types';
import { clamp, expLerp, shortestAngleDelta, wrapAngle } from '../utils/MathUtils';
import type { MissileSystem } from './MissileSystem';
import { SeededRandom } from '../core/Random';
import { IdAllocator, NO_ID, type EntityId, type PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';

export interface EnemyAircraft {
  id: EntityId;
  position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  turnRate: number;
  missileCooldown: number;
  respawnTimer: number;
  alive: boolean;
  health?: number;
}

export interface EnemyTarget {
  id: PlayerId;
  position: Vector3;
  /** False while the player is ejecting/dead: enemies keep circling but stop shooting. */
  active: boolean;
}

function nearestTarget(from: Vector3, targets: readonly EnemyTarget[]): EnemyTarget {
  let best = targets[0];
  let bestD = Infinity;
  for (const t of targets) {
    const d = Math.hypot(t.position.x - from.x, t.position.y - from.y, t.position.z - from.z);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

export class EnemyManager {
  private readonly enemies: EnemyAircraft[] = [];
  private level = 1;
  private levelSpeedMul = 1;
  private readonly salvoCooldown = new Map<PlayerId, number>();
  private readonly rng: SeededRandom;
  private readonly ids: IdAllocator;
  private targetCount: number;

  getLevelScale(): number {
    return this.level;
  }

  setLevelScale(level: number): void {
    this.level = Math.max(1, level);
    this.levelSpeedMul = Math.min(1.45, 1 + (this.level - 1) * 0.06);
  }

  constructor(count = 5, rng: SeededRandom = new SeededRandom(1), ids: IdAllocator = new IdAllocator()) {
    this.rng = rng;
    this.ids = ids;
    this.targetCount = count;
    for (let i = 0; i < count; i++) {
      this.enemies.push({
        id: this.ids.next(),
        position: { x: 0, y: 0, z: 100 },
        yaw: 0,
        pitch: 0,
        roll: 0,
        speed: 112 + (i % 3) * 14,
        turnRate: 0.72 + (i % 3) * 0.16,
        missileCooldown: 3.5 + i * 1.4,
        respawnTimer: 0,
        alive: true,
        health: 100,
      });
    }
    this.spawnProcedural({ x: 0, y: 0, z: 150 }, 0);
  }

  /**
   * Procedurally places all enemies around the player while keeping them
   * outside the immediate forward lock-on cone at spawn.
   */
  spawnProcedural(playerPos: Vector3, playerYaw: number): void {
    const fwdX = Math.sin(playerYaw);
    const fwdY = Math.cos(playerYaw);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      let angle = this.rng.next() * Math.PI * 2;
      // Ensure not directly in front of player nose (dot < 0.55)
      for (let attempt = 0; attempt < 8; attempt++) {
        const ax = Math.sin(angle);
        const ay = Math.cos(angle);
        if (ax * fwdX + ay * fwdY < 0.55) break;
        angle += Math.PI * 0.65;
      }

      const dist = 480 + this.rng.next() * 480;
      e.position = {
        x: playerPos.x + Math.sin(angle) * dist,
        y: playerPos.y + Math.cos(angle) * dist,
        z: 95 + this.rng.next() * 75,
      };
      e.yaw = wrapAngle(angle + Math.PI * 0.5 + (this.rng.next() - 0.5) * 0.6);
      e.pitch = 0;
      e.roll = 0;
      e.missileCooldown = 7.5 + i * 2.2 + this.rng.next() * 2.0;
      e.respawnTimer = 0;
      e.alive = true;
      e.health = 100;
      e.id = this.ids.next();
    }
  }

  /**
   * Changes how many enemies should fly. New ones appear around `near`; when shrinking, enemies that are
   * already dead are removed at once and living ones are retired as soon as they are destroyed.
   */
  setTargetCount(count: number, near: Vector3 = { x: 0, y: 0, z: 150 }): void {
    this.targetCount = Math.max(0, count);
    while (this.enemies.length < this.targetCount) {
      const i = this.enemies.length;
      const e: EnemyAircraft = {
        id: this.ids.next(),
        position: { x: 0, y: 0, z: 100 },
        yaw: 0,
        pitch: 0,
        roll: 0,
        speed: 112 + (i % 3) * 14,
        turnRate: 0.72 + (i % 3) * 0.16,
        missileCooldown: 3.5 + i * 1.4,
        respawnTimer: 0,
        alive: true,
        health: 100,
      };
      this.respawnNear(e, near);
      this.enemies.push(e);
    }
    this.trimDeadSurplus();
  }

  getTargetCount(): number {
    return this.targetCount;
  }

  /** Removes all active enemies immediately (used during non-combat Practice steps). */
  clearAllEnemies(): void {
    this.targetCount = 0;
    this.enemies.length = 0;
    this.salvoCooldown.clear();
  }

  private trimDeadSurplus(): void {
    for (let i = this.enemies.length - 1; i >= 0 && this.enemies.length > this.targetCount; i--) {
      if (!this.enemies[i].alive) this.enemies.splice(i, 1);
    }
  }

  exportState(): { enemies: EnemyAircraft[]; level: number; salvo: [number, number][] } {
    return {
      enemies: this.enemies.map((e) => ({ ...e, position: { ...e.position } })),
      level: this.level,
      salvo: [...this.salvoCooldown.entries()],
    };
  }

  importState(st: { enemies: EnemyAircraft[]; level: number; salvo: [number, number][] }): void {
    // The host may have scaled the number of enemies with the player count: follow it.
    while (this.enemies.length < st.enemies.length) {
      const src = st.enemies[this.enemies.length];
      this.enemies.push({ ...src, position: { ...src.position } });
    }
    this.enemies.length = st.enemies.length;
    this.targetCount = st.enemies.length;
    st.enemies.forEach((src, i) => {
      Object.assign(this.enemies[i], src);
      this.enemies[i].position = { ...src.position };
    });
    this.setLevelScale(st.level);
    this.salvoCooldown.clear();
    for (const [k, v] of st.salvo) this.salvoCooldown.set(k, v);
  }

  getEnemies(): readonly EnemyAircraft[] {
    return this.enemies;
  }

  getEnemyById(id: EntityId): EnemyAircraft | undefined {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].id === id) return this.enemies[i];
    }
    return undefined;
  }

  destroyEnemy(id: EntityId): void {
    const e = this.getEnemyById(id);
    if (!e || !e.alive) return;
    e.alive = false;
    e.health = 0;
    e.respawnTimer = 4.0;
  }

  /** Applies damage to an enemy and returns true if this hit destroyed it. */
  damageEnemy(id: EntityId, amount: number): boolean {
    const e = this.getEnemyById(id);
    if (!e || !e.alive) return false;
    const next = (e.health ?? 100) - amount;
    e.health = next;
    if (next <= 0) {
      this.destroyEnemy(id);
      return true;
    }
    return false;
  }

  private respawnNear(enemy: EnemyAircraft, playerPos: Vector3): void {
    const angle = this.rng.next() * Math.PI * 2;
    const dist = 500 + this.rng.next() * 440;
    enemy.position.x = playerPos.x + Math.cos(angle) * dist;
    enemy.position.y = playerPos.y + Math.sin(angle) * dist;
    enemy.position.z = 80 + this.rng.next() * 85;
    enemy.yaw = wrapAngle(Math.atan2(playerPos.x - enemy.position.x, playerPos.y - enemy.position.y));
    enemy.missileCooldown = 3.5 + this.rng.next() * 3.0;
    enemy.alive = true;
    enemy.health = 100;
    enemy.respawnTimer = 0;
    enemy.id = this.ids.next();
  }

  /**
   * Advances enemy AI. `targets` are the players in the match; enemies chase the nearest one
   * and only fire at it while it is active (not ejecting).
   */
  update(
    dt: number,
    targets: readonly EnemyTarget[],
    missiles: MissileSystem,
    events: SimEvent[]
  ): void {
    if (targets.length === 0) return;

    // Per-target salvo gap: it only counts down while nothing is already inbound for that player.
    for (const t of targets) {
      const cd = this.salvoCooldown.get(t.id) ?? 5.5;
      if (missiles.getActiveEnemyMissileCount(t.id) === 0 && cd > 0) {
        this.salvoCooldown.set(t.id, Math.max(0, cd - dt));
      } else if (!this.salvoCooldown.has(t.id)) {
        this.salvoCooldown.set(t.id, cd);
      }
    }

    // Scale pursuit & turn aggression gently with roguelike level
    const pursuitWeight = clamp(0.35 + (this.level - 1) * 0.14, 0.35, 1.0);
    const turnScale = 0.55 + Math.min(0.65, (this.level - 1) * 0.12);
    const salvoGap = Math.max(2.5, 6.5 - (this.level - 1) * 0.7);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const target = nearestTarget(e.position, targets);
      const playerPos = target.position;

      if (!e.alive) {
        e.respawnTimer -= dt;
        if (e.respawnTimer <= 0) {
          this.respawnNear(e, playerPos);
        }
        continue;
      }

      // Blend gentle patrol orbit with pursuit steering based on level
      const dxp = playerPos.x - e.position.x;
      const dyp = playerPos.y - e.position.y;
      const dzp = playerPos.z - e.position.z;
      const distToPlayer = Math.hypot(dxp, dyp, dzp);

      const desiredYaw = Math.atan2(dxp, dyp);
      const yawErr = shortestAngleDelta(e.yaw, desiredYaw);
      const orbitBias = (i % 2 === 0 ? 0.38 : -0.38) * (1 - pursuitWeight);
      const turnCmd = clamp(yawErr * 1.25 * pursuitWeight + orbitBias, -1, 1);

      e.yaw = wrapAngle(e.yaw + turnCmd * e.turnRate * turnScale * dt);
      e.roll = expLerp(e.roll, turnCmd * 0.65, 4.5, dt);

      const desiredPitch = clamp(dzp / Math.max(120, distToPlayer), -0.35, 0.35);
      e.pitch = expLerp(e.pitch, desiredPitch, 2.5, dt);

      const cosP = Math.cos(e.pitch);
      const spd = e.speed * this.levelSpeedMul;
      e.position.x += Math.sin(e.yaw) * cosP * spd * dt;
      e.position.y += Math.cos(e.yaw) * cosP * spd * dt;
      e.position.z = clamp(e.position.z + Math.sin(e.pitch) * spd * dt, 45, 320);

      // Re-center if drifted too far from player
      if (distToPlayer > 2200) {
        this.respawnNear(e, playerPos);
        continue;
      }

      // Fire twin homing missiles when aligned, in range, and the salvo gap has elapsed
      e.missileCooldown -= dt;
      if (
        target.active &&
        e.missileCooldown <= 0 &&
        (this.salvoCooldown.get(target.id) ?? 0) <= 0 &&
        distToPlayer > 280 &&
        distToPlayer < 1000 &&
        Math.abs(yawErr) < 0.48 &&
        missiles.getActiveEnemyMissileCount(target.id) === 0
      ) {
        e.missileCooldown = 9.0 + this.rng.next() * 4.0;
        this.salvoCooldown.set(target.id, salvoGap);
        missiles.launchEnemyTwinSalvo(e.position, playerPos, target.id);
        events.push({
          type: 'missileLaunched',
          ownerId: NO_ID,
          enemy: true,
          position: { ...e.position },
        });
      }
    }
    this.afterUpdate();
  }

  /** Called after the AI step so retired (dead, surplus) enemies disappear. */
  private afterUpdate(): void {
    this.trimDeadSurplus();
  }

  getAliveCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].alive) count++;
    }
    return count;
  }
}
