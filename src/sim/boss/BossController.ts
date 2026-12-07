import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { MissileSystem } from '../../entities/MissileSystem';
import type { ProjectileSystem } from '../../entities/ProjectileSystem';
import type { Vector3 } from '../../types';
import type { LaserSystem } from '../enemies/LaserSystem';
import { NO_ID, type EntityId, type PlayerId } from '../ids';
import type { SimEvent } from '../SimEvents';
import { BOSS_DEFS, type BossId } from './BossDefs';

export interface BossState {
  id: BossId;
  enemyId: EntityId;
  displayName: string;
  health: number;
  maxHealth: number;
  phase: number;
  maxPhases: number;
  invulnTimer: number;
  cloakTimer: number;
  alive: boolean;
}

export class BossController {
  private state: BossState | null = null;
  private attackTimer = 2.0;
  private secondaryTimer = 5.0;
  private cloakCooldown = 9.0;
  private droneTimer = 18.0;

  spawn(bossId: BossId, enemyId: EntityId): BossState {
    const def = BOSS_DEFS[bossId];
    this.attackTimer = 2.0;
    this.secondaryTimer = 5.0;
    this.cloakCooldown = 9.0;
    this.droneTimer = 18.0;
    this.state = {
      id: bossId,
      enemyId,
      displayName: def.displayName,
      health: def.maxHealth,
      maxHealth: def.maxHealth,
      phase: 1,
      maxPhases: def.phaseThresholds.length + 1,
      invulnTimer: 0,
      cloakTimer: 0,
      alive: true,
    };
    return this.state;
  }

  clear(): void {
    this.state = null;
  }

  getState(): BossState | null {
    return this.state;
  }

  isInvulnerable(): boolean {
    return (this.state?.invulnTimer ?? 0) > 0;
  }

  isCloaked(): boolean {
    return (this.state?.cloakTimer ?? 0) > 0;
  }

  onDamaged(newHealth: number): { phaseChanged: boolean; phase: number } {
    if (!this.state) return { phaseChanged: false, phase: 1 };
    this.state.health = Math.max(0, newHealth);
    if (this.state.health <= 0) {
      this.state.alive = false;
      return { phaseChanged: false, phase: this.state.phase };
    }
    const ratio = this.state.health / Math.max(1, this.state.maxHealth);
    const thresholds = BOSS_DEFS[this.state.id].phaseThresholds;
    let expectedPhase = 1;
    for (const th of thresholds) {
      if (ratio <= th) expectedPhase += 1;
    }
    if (expectedPhase > this.state.phase) {
      this.state.phase = Math.min(this.state.maxPhases, this.state.phase + 1);
      this.state.invulnTimer = 1.2;
      return { phaseChanged: true, phase: this.state.phase };
    }
    return { phaseChanged: false, phase: this.state.phase };
  }

  update(
    dt: number,
    bossEnemy: EnemyAircraft,
    targetPos: Vector3,
    targetId: PlayerId,
    missiles: MissileSystem,
    projectiles: ProjectileSystem,
    lasers: LaserSystem,
    spawnDrones: (count: number) => void,
    events: SimEvent[]
  ): void {
    const st = this.state;
    if (!st || !st.alive || !bossEnemy.alive) return;

    st.health = bossEnemy.health ?? st.health;
    st.invulnTimer = Math.max(0, st.invulnTimer - dt);
    st.cloakTimer = Math.max(0, st.cloakTimer - dt);
    this.attackTimer = Math.max(0, this.attackTimer - dt);
    this.secondaryTimer = Math.max(0, this.secondaryTimer - dt);
    this.cloakCooldown = Math.max(0, this.cloakCooldown - dt);

    if (st.id === 'bulwark') {
      if (this.attackTimer <= 0) {
        this.attackTimer = 3.2;
        projectiles.fireEnemyBolt(bossEnemy.position, targetPos, 460);
        projectiles.fireEnemyBolt(
          { x: bossEnemy.position.x + 14, y: bossEnemy.position.y - 10, z: bossEnemy.position.z },
          targetPos,
          460
        );
        projectiles.fireEnemyBolt(
          { x: bossEnemy.position.x - 14, y: bossEnemy.position.y + 10, z: bossEnemy.position.z },
          targetPos,
          460
        );
        if (missiles.getActiveEnemyMissileCount(targetId) < 2) {
          missiles.launchEnemyTwinSalvo(bossEnemy.position, targetPos, targetId);
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...bossEnemy.position },
          });
        }
      }
      if (st.phase >= 2 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 6.0;
        }
      }
    } else if (st.id === 'carrier') {
      if (this.attackTimer <= 0) {
        this.attackTimer = st.phase >= 3 ? 6.0 : 10.0;
        spawnDrones(st.phase >= 3 ? 3 : 2);
      }
      if (st.phase >= 2 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 5.5;
        }
      }
    } else if (st.id === 'specter') {
      if (this.attackTimer <= 0) {
        this.attackTimer = 3.5;
        if (missiles.getActiveEnemyMissileCount(targetId) < 2) {
          missiles.launchEnemyTwinSalvo(bossEnemy.position, targetPos, targetId);
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...bossEnemy.position },
          });
        }
      }
      if (st.phase >= 2 && this.cloakCooldown <= 0) {
        st.cloakTimer = 3.0;
        this.cloakCooldown = 11.0;
      }
      if (st.phase >= 3 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 5.0;
        }
      }
    } else if (st.id === 'final') {
      // Phase 1+: repulsor rapid bolts
      if (this.attackTimer <= 0) {
        this.attackTimer = st.phase >= 3 ? 1.5 : 2.2;
        projectiles.fireEnemyBolt(bossEnemy.position, targetPos, 520);
        projectiles.fireEnemyBolt(
          { x: bossEnemy.position.x + 12, y: bossEnemy.position.y - 12, z: bossEnemy.position.z + 4 },
          targetPos,
          520
        );
      }
      // Phase 2+: micro-missile swarm + unibeam
      if (st.phase >= 2) {
        if (missiles.getActiveEnemyMissileCount(targetId) < 2) {
          missiles.launchEnemyTwinSalvo(bossEnemy.position, targetPos, targetId);
          missiles.launchEnemyTwinSalvo(
            { x: bossEnemy.position.x - 16, y: bossEnemy.position.y + 16, z: bossEnemy.position.z + 6 },
            targetPos,
            targetId
          );
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...bossEnemy.position },
          });
        }
        if (this.secondaryTimer <= 0) {
          if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
            this.secondaryTimer = st.phase >= 3 ? 4.8 : 6.5;
          }
        }
      }
      // Phase 3: enrage drone wave every 20s
      if (st.phase >= 3) {
        this.droneTimer = Math.max(0, this.droneTimer - dt);
        if (this.droneTimer <= 0) {
          this.droneTimer = 20.0;
          spawnDrones(4);
        }
      }
    }
  }
}
