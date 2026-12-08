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
  private podCooldown = 5.5;

  spawn(bossId: BossId, enemyId: EntityId): BossState {
    const def = BOSS_DEFS[bossId];
    this.attackTimer = 2.0;
    this.secondaryTimer = 5.0;
    this.cloakCooldown = 9.0;
    this.droneTimer = 18.0;
    this.podCooldown = 5.5;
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
    events: SimEvent[],
    canAttack = true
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
      if (canAttack && this.attackTimer <= 0) {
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
      if (canAttack && st.phase >= 2 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 6.0;
        }
      }
    } else if (st.id === 'carrier') {
      if (canAttack && this.attackTimer <= 0) {
        this.attackTimer = st.phase >= 3 ? 6.0 : 10.0;
        spawnDrones(st.phase >= 3 ? 3 : 2);
      }
      if (canAttack && st.phase >= 2 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 5.5;
        }
      }
    } else if (st.id === 'specter') {
      if (canAttack && this.attackTimer <= 0) {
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
      if (canAttack && st.phase >= 3 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = 5.0;
        }
      }
    } else if (st.id === 'final') {
      const pose = bossEnemy.bossPose ?? {
        aimTimer: 0,
        missilePodTimer: 0,
        phase: st.phase,
        aimPitch: 0,
        unibeamTimer: 0,
        firePulseSeq: 0,
        volleySeq: 0,
      };
      pose.aimTimer = Math.max(0, pose.aimTimer - dt);
      pose.missilePodTimer = Math.max(0, pose.missilePodTimer - dt);
      pose.unibeamTimer = Math.max(0, (pose.unibeamTimer ?? 0) - dt);
      pose.phase = st.phase;
      const dx = targetPos.x - bossEnemy.position.x;
      const dy = targetPos.y - bossEnemy.position.y;
      const dz = targetPos.z - bossEnemy.position.z;
      pose.aimPitch = Math.atan2(dz, Math.max(1, Math.hypot(dx, dy))) - bossEnemy.pitch;
      bossEnemy.bossPose = pose;

      // Phase 1+: dual-palm repulsor lasers (arms aim forward)
      if (canAttack && this.attackTimer <= 0) {
        this.attackTimer = st.phase >= 3 ? 1.5 : 2.2;
        pose.aimTimer = 0.65;
        pose.firePulseSeq = (pose.firePulseSeq ?? 0) + 1;
        const rightX = Math.cos(bossEnemy.yaw);
        const rightY = -Math.sin(bossEnemy.yaw);
        projectiles.fireEnemyBolt(
          {
            x: bossEnemy.position.x - rightX * 14,
            y: bossEnemy.position.y - rightY * 14,
            z: bossEnemy.position.z + 2,
          },
          targetPos,
          520
        );
        projectiles.fireEnemyBolt(
          {
            x: bossEnemy.position.x + rightX * 14,
            y: bossEnemy.position.y + rightY * 14,
            z: bossEnemy.position.z + 2,
          },
          targetPos,
          520
        );
      }

      // Back-mounted heat-seeking missile pods (all phases, faster in P2/P3)
      this.podCooldown = Math.max(0, this.podCooldown - dt);
      if (canAttack && this.podCooldown <= 0 && missiles.getActiveEnemyMissileCount(targetId) < 2) {
        this.podCooldown = st.phase >= 2 ? 5.0 : 7.0;
        pose.missilePodTimer = 0.9;
        pose.volleySeq = (pose.volleySeq ?? 0) + 1;
        const rightX = Math.cos(bossEnemy.yaw);
        const rightY = -Math.sin(bossEnemy.yaw);
        missiles.launchEnemyTwinSalvo(
          {
            x: bossEnemy.position.x - rightX * 10,
            y: bossEnemy.position.y - rightY * 10,
            z: bossEnemy.position.z + 14,
          },
          targetPos,
          targetId
        );
        if (st.phase >= 2) {
          missiles.launchEnemyTwinSalvo(
            {
              x: bossEnemy.position.x + rightX * 10,
              y: bossEnemy.position.y + rightY * 10,
              z: bossEnemy.position.z + 14,
            },
            targetPos,
            targetId
          );
        }
        events.push({
          type: 'missileLaunched',
          ownerId: NO_ID,
          enemy: true,
          position: { ...bossEnemy.position },
        });
      }

      // Phase 2+: Unibeam laser (arms extend outward)
      if (canAttack && st.phase >= 2 && this.secondaryTimer <= 0) {
        if (lasers.startCharge(bossEnemy.id, targetId, bossEnemy.position, targetPos)) {
          this.secondaryTimer = st.phase >= 3 ? 4.8 : 6.5;
          pose.aimTimer = 1.4;
          pose.unibeamTimer = 1.4;
        }
      }

      // Phase 3: enrage drone wave every 20s
      if (st.phase >= 3) {
        this.droneTimer = Math.max(0, this.droneTimer - dt);
        if (canAttack && this.droneTimer <= 0) {
          this.droneTimer = 20.0;
          spawnDrones(4);
        }
      }
    }
  }
}
