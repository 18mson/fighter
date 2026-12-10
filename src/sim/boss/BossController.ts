import type { EnemyAircraft } from '../../entities/EnemyManager';
import type { MissileSystem } from '../../entities/MissileSystem';
import type { ProjectileSystem } from '../../entities/ProjectileSystem';
import type { Vector3 } from '../../types';
import type { LaserSystem } from '../enemies/LaserSystem';
import { NO_ID, type EntityId, type PlayerId } from '../ids';
import type { SimEvent } from '../SimEvents';
import { BOSS_DEFS, type BossId } from './BossDefs';
import { clamp, expLerp } from '../../utils/MathUtils';
import {
  armChain,
  bodyVecToWorld,
  SHOULDER_POS,
  solveArmAim,
  worldVecToBody,
  type LimbVec,
} from '../../entities/IronManKinematics';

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
      invulnTimer: def.entranceDuration,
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

  /**
   * Solves two-link arm aim joints for the final boss and returns the world
   * hand positions from the same FK the renderer uses, so repulsor bolts
   * spawn exactly where the hands visually point.
   */
  private solveAimJoints(
    bossEnemy: EnemyAircraft,
    targetPos: Vector3
  ): { left: Vector3; right: Vector3 } {
    const pose = (bossEnemy.bossPose ??= {
      aimTimer: 0,
      missilePodTimer: 0,
      phase: this.state?.phase ?? 1,
      aimPitch: 0,
      unibeamTimer: 0,
      firePulseSeq: 0,
      volleySeq: 0,
    });
    const rel = {
      x: targetPos.x - bossEnemy.position.x,
      y: targetPos.y - bossEnemy.position.y,
      z: targetPos.z - bossEnemy.position.z,
    };
    const targetBody = worldVecToBody(rel, bossEnemy.yaw, bossEnemy.pitch, bossEnemy.roll);
    const hands = {} as { left: Vector3; right: Vector3 };
    for (const side of [-1, 1] as const) {
      const shoulder: LimbVec = {
        x: side * SHOULDER_POS.x,
        f: SHOULDER_POS.f,
        z: SHOULDER_POS.z,
      };
      const joints = solveArmAim(shoulder, targetBody, side);
      if (side < 0) {
        pose.shPitchL = joints.pitch;
        pose.shAbductL = joints.abduct;
        pose.elbowL = joints.elbow;
      } else {
        pose.shPitchR = joints.pitch;
        pose.shAbductR = joints.abduct;
        pose.elbowR = joints.elbow;
      }
      const handBody = armChain(shoulder, side, joints.pitch, joints.abduct, joints.elbow).hand;
      const handWorld = bodyVecToWorld(handBody, bossEnemy.yaw, bossEnemy.pitch, bossEnemy.roll);
      const world: Vector3 = {
        x: bossEnemy.position.x + handWorld.x,
        y: bossEnemy.position.y + handWorld.y,
        z: bossEnemy.position.z + handWorld.z,
      };
      if (side < 0) hands.left = world;
      else hands.right = world;
    }
    return hands;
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

    // Cinematic entrance: scripted flight from the spawn point to a moving
    // formation point ahead of the target. No attacks while entering.
    const def = BOSS_DEFS[st.id];
    if (bossEnemy.entranceT !== undefined && bossEnemy.entranceT < 1) {
      bossEnemy.entranceT = Math.min(1, bossEnemy.entranceT + dt / def.entranceDuration);
      const t = bossEnemy.entranceT;
      const ease = t * t * (3 - 2 * t);
      const from = bossEnemy.entranceFrom ?? bossEnemy.position;
      let ax = targetPos.x - from.x;
      let ay = targetPos.y - from.y;
      const alen = Math.hypot(ax, ay) || 1;
      ax /= alen;
      ay /= alen;
      const dest = {
        x: targetPos.x - ax * def.entranceHoldDistance,
        y: targetPos.y - ay * def.entranceHoldDistance,
        z: targetPos.z + (st.id === 'final' ? 6 : 18),
      };
      const prevX = bossEnemy.position.x;
      const prevY = bossEnemy.position.y;
      const prevZ = bossEnemy.position.z;
      bossEnemy.position = {
        x: from.x + (dest.x - from.x) * ease,
        y: from.y + (dest.y - from.y) * ease,
        z: from.z + (dest.z - from.z) * ease,
      };
      const movedH = Math.hypot(bossEnemy.position.x - prevX, bossEnemy.position.y - prevY);
      const pathPitch = clamp(
        Math.atan2(bossEnemy.position.z - prevZ, Math.max(1, movedH)),
        -0.9,
        0.9
      );
      // Iron Man descends upright: keep sim pitch neutral during the hero
      // descent so the pose's own body pitch reads fully upright, then blend
      // to the flight-path pitch as he tips into the chase.
      bossEnemy.pitch =
        st.id === 'final'
          ? pathPitch * clamp((t - 0.45) / 0.25, 0, 1)
          : pathPitch;
      bossEnemy.yaw = Math.atan2(
        targetPos.x - bossEnemy.position.x,
        targetPos.y - bossEnemy.position.y
      );
      bossEnemy.roll = expLerp(bossEnemy.roll, 0, 4, dt);
      bossEnemy.speed = dt > 0 ? clamp(movedH / dt, 0, 420) : def.speed;
      if (st.id === 'final') this.solveAimJoints(bossEnemy, targetPos);
      if (t >= 1) bossEnemy.entranceT = undefined;
      return;
    }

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
      const hands = this.solveAimJoints(bossEnemy, targetPos);

      // Phase 1+: dual-palm repulsor lasers from the actual hand positions
      if (canAttack && this.attackTimer <= 0) {
        this.attackTimer = st.phase >= 3 ? 1.5 : 2.2;
        pose.aimTimer = 0.65;
        pose.firePulseSeq = (pose.firePulseSeq ?? 0) + 1;
        projectiles.fireEnemyBolt(hands.left, targetPos, 520);
        projectiles.fireEnemyBolt(hands.right, targetPos, 520);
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
