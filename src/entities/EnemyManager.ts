import type { Vector3 } from '../types';
import { clamp, expLerp, shortestAngleDelta, wrapAngle } from '../utils/MathUtils';
import type { MissileSystem } from './MissileSystem';
import type { ProjectileSystem } from './ProjectileSystem';
import { SeededRandom } from '../core/Random';
import type { BossDef, BossId } from '../sim/boss/BossDefs';
import { ENEMY_KINDS, type EnemyKindId } from '../sim/enemies/EnemyKinds';
import {
  applyAffixMutations,
  pickAffix,
  type EnemyAffixId,
} from '../sim/enemies/EnemyAffixes';
import type { LaserSystem } from '../sim/enemies/LaserSystem';
import { IdAllocator, NO_ID, type EntityId, type PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';

type EnemyFlightMode = 'approach' | 'attack_run' | 'extend' | 'reposition';

interface EnemyFlightProfile {
  commitRange: number;
  attackRunTime: number;
  extendTime: number;
  repositionTime: number;
  repositionBack: number;
  repositionSide: number;
}

function flightProfile(enemy: EnemyAircraft): EnemyFlightProfile {
  if (enemy.isBoss) {
    if (enemy.bossId === 'carrier') {
      return {
        commitRange: 1050,
        attackRunTime: 6,
        extendTime: 4.2,
        repositionTime: 5,
        repositionBack: 850,
        repositionSide: 320,
      };
    }
    if (enemy.bossId === 'bulwark') {
      return {
        commitRange: 900,
        attackRunTime: 4.8,
        extendTime: 3.8,
        repositionTime: 4.2,
        repositionBack: 720,
        repositionSide: 260,
      };
    }
    if (enemy.bossId === 'specter') {
      return {
        commitRange: 760,
        attackRunTime: 3.4,
        extendTime: 2.3,
        repositionTime: 2.8,
        repositionBack: 520,
        repositionSide: 320,
      };
    }
    return {
      commitRange: 820,
      attackRunTime: 4.4,
      extendTime: 3.2,
      repositionTime: 3.8,
      repositionBack: 640,
      repositionSide: 300,
    };
  }
  // Exhaustive per kind (Fase 2): each kind flies its own pass shape.
  switch (enemy.kind ?? 'interceptor') {
    case 'striker':
      // Side strafer: wide reposition offset, short passes.
      return {
        commitRange: 640,
        attackRunTime: 3,
        extendTime: 1.8,
        repositionTime: 2.6,
        repositionBack: 420,
        repositionSide: 340,
      };
    case 'warder':
      // Heavy steady pass, stays nearer the player's front hemisphere.
      return {
        commitRange: 700,
        attackRunTime: 3.4,
        extendTime: 2.2,
        repositionTime: 3,
        repositionBack: 480,
        repositionSide: 200,
      };
    case 'drone':
      // Short commits; the swarm orbit in approach does most of the flying.
      return {
        commitRange: 520,
        attackRunTime: 2.2,
        extendTime: 1.2,
        repositionTime: 2,
        repositionBack: 320,
        repositionSide: 200,
      };
    case 'laser_gunner':
      return {
        commitRange: 900,
        attackRunTime: 3.2,
        extendTime: 2.6,
        repositionTime: 3.6,
        repositionBack: 620,
        repositionSide: 360,
      };
    case 'lancer':
      // Long-range artillery: rarely commits, long reposition loops.
      return {
        commitRange: 980,
        attackRunTime: 2.6,
        extendTime: 3,
        repositionTime: 4,
        repositionBack: 700,
        repositionSide: 300,
      };
    case 'aegis':
      return {
        commitRange: 760,
        attackRunTime: 3.6,
        extendTime: 2.8,
        repositionTime: 3.4,
        repositionBack: 540,
        repositionSide: 260,
      };
    case 'gunship':
      // Heavy straight passes: long committed runs, slow wide loops back.
      return {
        commitRange: 800,
        attackRunTime: 5,
        extendTime: 3.5,
        repositionTime: 4.5,
        repositionBack: 700,
        repositionSide: 240,
      };
    case 'weaver':
      return {
        commitRange: 700,
        attackRunTime: 3,
        extendTime: 2,
        repositionTime: 2.8,
        repositionBack: 480,
        repositionSide: 320,
      };
    case 'interceptor':
      return {
        commitRange: 720,
        attackRunTime: 3.8,
        extendTime: 2.8,
        repositionTime: 3.2,
        repositionBack: 520,
        repositionSide: 280,
      };
  }
}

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
  kind?: EnemyKindId;
  maxHealth?: number;
  shield?: number;
  maxShield?: number;
  weaponCooldown?: number;
  burstRemaining?: number;
  burstTimer?: number;
  /** Staggered salvo queue (lancer): missiles left to launch and countdown to the next. */
  salvoRemaining?: number;
  salvoTimer?: number;
  /** Next salvo lateral side (-1/+1), toggled per launch. */
  salvoSide?: number;
  telegraphTimer?: number;
  /** Elite affix (director only); undefined for normal enemies. */
  affix?: EnemyAffixId;
  /** Level-modifier cooldown multiplier (barrage); 1/undefined = normal. */
  cooldownMul?: number;
  /** Level-modifier weave amplitude factor (weave_field); 0/undefined = no weave. */
  jinkAmp?: number;
  /** Seconds since last hull damage (regenerating affix). */
  regenDelayTimer?: number;
  /** Aegis support cycle countdown (Fase 5). */
  supportTimer?: number;
  flightMode?: EnemyFlightMode;
  flightTimer?: number;
  flightPoint?: Vector3;
  flightYaw?: number;
  collisionEvadeTimer?: number;
  attackWindowOpen?: boolean;
  isBoss?: boolean;
  bossId?: BossId;
  /** Boss cinematic entrance progress 0..1; undefined once the entrance completes. */
  entranceT?: number;
  /** World position where the boss entrance began. */
  entranceFrom?: Vector3;
  protectedByEscort?: boolean;
  bossEscort?: boolean;
  renderScaleMul?: number;
  hitScaleMul?: number;
  bossPose?: {
    aimTimer: number;
    missilePodTimer: number;
    phase: number;
    aimPitch?: number;
    unibeamTimer?: number;
    firePulseSeq?: number;
    volleySeq?: number;
    shPitchL?: number;
    shAbductL?: number;
    elbowL?: number;
    shPitchR?: number;
    shAbductR?: number;
    elbowR?: number;
  };
}

export interface EnemyTarget {
  id: PlayerId;
  position: Vector3;
  /** World velocity, for lead prediction by aimed weapons. Optional for legacy callers. */
  velocity?: Vector3;
  /** False while the player is ejecting/dead: enemies keep moving but stop shooting. */
  active: boolean;
}

/**
 * Lead-prediction aim point for aimed bolts: `target + velocity * timeToGo * leadFactor`.
 * Returns the plain target position with no velocity or a zero factor.
 */
function leadAimPoint(
  from: Vector3,
  target: EnemyTarget,
  boltSpeed: number,
  leadFactor: number
): Vector3 {
  if (!target.velocity || leadFactor <= 0) return target.position;
  const dist = Math.hypot(
    target.position.x - from.x,
    target.position.y - from.y,
    target.position.z - from.z
  );
  const tgo = Math.min(1.2, (dist / Math.max(1, boltSpeed)) * leadFactor);
  return {
    x: target.position.x + target.velocity.x * tgo,
    y: target.position.y + target.velocity.y * tgo,
    z: target.position.z + target.velocity.z * tgo,
  };
}

function nearestTarget(from: Vector3, targets: readonly EnemyTarget[]): EnemyTarget {
  let best = targets[0];
  let bestD = Infinity;
  for (const t of targets) {
    if (!t.active) continue;
    const d = Math.hypot(t.position.x - from.x, t.position.y - from.y, t.position.z - from.z);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  if (bestD !== Infinity) return best;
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
  /** Accumulated sim time (weave phase for the weaver kind; host-authoritative). */
  private timeSec = 0;
  private level = 1;
  private levelSpeedMul = 1;
  private readonly salvoCooldown = new Map<PlayerId, number>();
  private readonly rng: SeededRandom;
  private readonly ids: IdAllocator;
  private targetCount: number;
  private respawnEnabled = true;

  setRespawnEnabled(enabled: boolean): void {
    this.respawnEnabled = enabled;
  }

  isRespawnEnabled(): boolean {
    return this.respawnEnabled;
  }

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
      e.health = e.maxHealth ?? 100;
      e.shield = e.maxShield ?? 0;
      e.id = this.ids.next();
      e.flightMode = 'approach';
      e.flightTimer = 0;
      e.flightPoint = undefined;
      e.collisionEvadeTimer = 0;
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

  /** Elite roll options for director spawns; omit for legacy/no-elite spawning. */
  spawnRoster(
    roster: readonly { kind: EnemyKindId; count: number }[],
    playerPos: Vector3,
    playerYaw: number,
    eliteOpts?: { eliteChance: number; affixSeed: number }
  ): void {
    this.clearAllEnemies();
    this.spawnAdditionalRoster(roster, playerPos, playerYaw, false, eliteOpts);
  }

  /** Appends additional typed enemies around the player without clearing existing ones. */
  spawnAdditionalRoster(
    roster: readonly { kind: EnemyKindId; count: number }[],
    playerPos: Vector3,
    playerYaw: number,
    bossEscort = false,
    eliteOpts?: { eliteChance: number; affixSeed: number }
  ): void {
    const fwdX = Math.sin(playerYaw);
    const fwdY = Math.cos(playerYaw);
    // Dedicated affix stream: elite rolls never consume the position rng.
    const affixRng =
      eliteOpts && eliteOpts.eliteChance > 0 && !bossEscort
        ? new SeededRandom(eliteOpts.affixSeed >>> 0)
        : null;
    let idx = this.enemies.length;
    for (const entry of roster) {
      const def = ENEMY_KINDS[entry.kind];
      // Formation spawn (Fase 5): one base angle/distance per roster entry, members
      // offset along the arc with small jitter, so a kind arrives as a loose group.
      let baseAngle = this.rng.next() * Math.PI * 2;
      for (let attempt = 0; attempt < 8; attempt++) {
        const ax = Math.sin(baseAngle);
        const ay = Math.cos(baseAngle);
        if (ax * fwdX + ay * fwdY < 0.55) break;
        baseAngle += Math.PI * 0.65;
      }
      const baseDist = 510 + this.rng.next() * 420;
      for (let c = 0; c < entry.count; c++) {
        const arcOffset = (c - (entry.count - 1) / 2) * 0.13;
        const angle = baseAngle + arcOffset + (this.rng.next() - 0.5) * 0.08;
        const dist = baseDist + (this.rng.next() - 0.5) * 60;
        this.enemies.push({
          id: this.ids.next(),
          position: {
            x: playerPos.x + Math.sin(angle) * dist,
            y: playerPos.y + Math.cos(angle) * dist,
            z: 95 + this.rng.next() * 75,
          },
          yaw: wrapAngle(angle + Math.PI * 0.5 + (this.rng.next() - 0.5) * 0.6),
          pitch: 0,
          roll: 0,
          speed: def.speed + (idx % 3) * 6,
          turnRate: def.turnRate + (idx % 2) * 0.08,
          missileCooldown: 7.5 + idx * 2.2 + this.rng.next() * 2.0,
          respawnTimer: 0,
          alive: true,
          health: def.maxHealth,
          maxHealth: def.maxHealth,
          shield: def.maxShield,
          maxShield: def.maxShield,
          kind: entry.kind,
          renderScaleMul: def.scale,
          hitScaleMul: def.scale,
          bossEscort,
          weaponCooldown: 2.8 + idx * 0.9,
          burstRemaining: 0,
          burstTimer: 0,
          telegraphTimer: 0,
        });
        if (affixRng && eliteOpts && affixRng.next() < eliteOpts.eliteChance) {
          const spawned = this.enemies[this.enemies.length - 1];
          spawned.affix = pickAffix(affixRng, entry.kind);
          applyAffixMutations(spawned);
        }
        idx++;
      }
    }
    this.targetCount = this.enemies.length;
  }

  /** Spawns a boss aircraft ~750m ahead of the player, entering cinematically. */
  spawnBoss(def: BossDef, playerPos: Vector3, playerYaw: number): EnemyAircraft {
    const dist = 750;
    // Iron Man descends from high in the sky; other bosses arrive near player altitude.
    const spawnZ =
      def.id === 'final'
        ? Math.max(playerPos.z + 120, Math.min(440, playerPos.z + 260))
        : Math.max(120, playerPos.z + 30);
    const spawnPos = {
      x: playerPos.x + Math.sin(playerYaw) * dist,
      y: playerPos.y + Math.cos(playerYaw) * dist,
      z: spawnZ,
    };
    const boss: EnemyAircraft = {
      id: this.ids.next(),
      position: { ...spawnPos },
      entranceT: 0,
      entranceFrom: { ...spawnPos },
      yaw: wrapAngle(playerYaw + Math.PI),
      pitch: 0,
      roll: 0,
      speed: def.speed,
      turnRate: def.turnRate,
      missileCooldown: 99,
      respawnTimer: 0,
      alive: true,
      health: def.maxHealth,
      maxHealth: def.maxHealth,
      shield: 0,
      maxShield: 0,
      kind: 'interceptor',
      isBoss: true,
      bossId: def.id,
      renderScaleMul: def.scale,
      hitScaleMul: def.hitScale,
    };
    this.enemies.push(boss);
    this.targetCount = this.enemies.length;
    return boss;
  }

  /** Spawns a fresh wave of `count` enemies around the player. */
  spawnWave(count: number, playerPos: Vector3, playerYaw: number): void {
    this.spawnRoster([{ kind: 'interceptor', count: Math.max(0, count) }], playerPos, playerYaw);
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
      enemies: this.enemies.map((e) => ({
        ...e,
        position: { ...e.position },
        flightPoint: e.flightPoint ? { ...e.flightPoint } : undefined,
      })),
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
      this.enemies[i].flightPoint = src.flightPoint ? { ...src.flightPoint } : undefined;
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
    const deathPos = { ...e.position };
    const affix = e.affix;
    e.alive = false;
    e.health = 0;
    e.respawnTimer = 4.0;
    // Splitter elite bursts into two fresh drones (funnel for every kill path).
    if (affix === 'splitter' && !e.isBoss) {
      this.spawnSplitterDrones(deathPos);
    }
  }

  private spawnSplitterDrones(pos: Vector3): void {
    const def = ENEMY_KINDS.drone;
    for (const off of [
      { x: 24, y: 10 },
      { x: -24, y: -10 },
    ]) {
      if (this.enemies.length >= 48) return;
      this.enemies.push({
        id: this.ids.next(),
        position: { x: pos.x + off.x, y: pos.y + off.y, z: pos.z },
        yaw: wrapAngle(this.rng.next() * Math.PI * 2),
        pitch: 0,
        roll: 0,
        speed: def.speed,
        turnRate: def.turnRate,
        missileCooldown: 7.5 + this.rng.next() * 2.0,
        respawnTimer: 0,
        alive: true,
        health: def.maxHealth,
        maxHealth: def.maxHealth,
        shield: 0,
        maxShield: 0,
        kind: 'drone',
        renderScaleMul: def.scale,
        hitScaleMul: def.scale,
        weaponCooldown: 1.2 + this.rng.next() * 0.8,
        flightMode: 'approach',
      });
    }
    this.targetCount = this.enemies.length;
  }

  /** Applies damage to an enemy (respecting Aegis shields) and returns true if destroyed. */
  damageEnemy(id: EntityId, amount: number, source: 'cannon' | 'missile' = 'cannon'): boolean {
    const e = this.getEnemyById(id);
    if (!e || !e.alive) return false;
    // A boss in its cinematic entrance cannot be damaged (spark-only feedback).
    if (e.isBoss && e.entranceT !== undefined && e.entranceT < 1) return false;
    let hpDamage = amount;
    if ((e.shield ?? 0) > 0) {
      if (e.kind === 'warder' && source !== 'missile') return false;
      const mul = e.kind === 'warder' ? 1 : source === 'cannon' ? 1.5 : 0.5;
      const effective = amount * mul;
      const remainingShield = (e.shield ?? 0) - effective;
      if (remainingShield >= 0) {
        e.shield = remainingShield;
        return false;
      }
      e.shield = 0;
      if (e.kind === 'warder') return false;
      hpDamage = -remainingShield / mul;
    }
    const next = (e.health ?? 100) - hpDamage;
    e.health = next;
    if (next > 0) e.regenDelayTimer = 0; // regenerating affix: hull damage restarts the delay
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
    enemy.flightMode = 'approach';
    enemy.flightTimer = 0;
    enemy.flightPoint = undefined;
    enemy.collisionEvadeTimer = 0;
    enemy.entranceT = undefined;
    enemy.entranceFrom = undefined;
  }

  /**
   * Advances enemy AI. `targets` are the players in the match; enemies chase the nearest one
   * and only fire at it while it is active (not ejecting).
   */
  update(
    dt: number,
    targets: readonly EnemyTarget[],
    missiles: MissileSystem,
    events: SimEvent[],
    projectiles?: ProjectileSystem,
    lasers?: LaserSystem
  ): void {
    if (targets.length === 0) return;
    this.timeSec += dt;

    // Per-target salvo gap: it only counts down while nothing is already inbound for that player.
    for (const t of targets) {
      const cd = this.salvoCooldown.get(t.id) ?? 5.5;
      if (missiles.getActiveEnemyMissileCount(t.id) === 0 && cd > 0) {
        this.salvoCooldown.set(t.id, Math.max(0, cd - dt));
      } else if (!this.salvoCooldown.has(t.id)) {
        this.salvoCooldown.set(t.id, cd);
      }
    }

    const turnScale = 0.72 + Math.min(0.28, (this.level - 1) * 0.05);
    const salvoGap = Math.max(2.5, 6.5 - (this.level - 1) * 0.7);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const target = nearestTarget(e.position, targets);
      const playerPos = target.position;

      if (!e.alive) {
        if (this.respawnEnabled) {
          e.respawnTimer -= dt;
          if (e.respawnTimer <= 0) {
            this.respawnNear(e, playerPos);
          }
        }
        continue;
      }

      // Boss cinematic entrance is driven by BossController, not flight AI.
      if (e.isBoss && e.entranceT !== undefined && e.entranceT < 1) continue;

      // Regenerating elite: hull ticks back after 4s without hull damage.
      if (e.affix === 'regenerating' && e.maxHealth) {
        e.regenDelayTimer = (e.regenDelayTimer ?? 0) + dt;
        if (e.regenDelayTimer >= 4 && (e.health ?? 0) < e.maxHealth) {
          e.health = Math.min(e.maxHealth, (e.health ?? 0) + 2 * dt);
        }
      }

      const dxp = playerPos.x - e.position.x;
      const dyp = playerPos.y - e.position.y;
      const dzp = playerPos.z - e.position.z;
      const distToPlayer = Math.hypot(dxp, dyp, dzp);
      const playerYaw = Math.atan2(dxp, dyp);
      const playerYawErr = shortestAngleDelta(e.yaw, playerYaw);
      const profile = flightProfile(e);
      e.flightMode ??= 'approach';
      e.flightTimer = Math.max(0, (e.flightTimer ?? 0) - dt);
      e.collisionEvadeTimer = Math.max(0, (e.collisionEvadeTimer ?? 0) - dt);
      if (distToPlayer < 145) e.collisionEvadeTimer = 1.25;

      if (e.flightMode === 'approach') {
        // Standoff kinds hold approach (and retreat, below) inside their band instead of committing.
        const approachKindNow = e.kind ?? 'interceptor';
        const standoffHold =
          (approachKindNow === 'laser_gunner' && distToPlayer < 650) ||
          (approachKindNow === 'lancer' && distToPlayer < 800);
        if (!standoffHold && distToPlayer < profile.commitRange && Math.abs(playerYawErr) < 0.62) {
          const invDist = 1 / Math.max(1, distToPlayer);
          e.flightMode = 'attack_run';
          e.flightTimer = profile.attackRunTime;
          e.flightPoint = {
            x: playerPos.x + dxp * invDist * 380,
            y: playerPos.y + dyp * invDist * 380,
            z: playerPos.z,
          };
        }
      } else if (e.flightMode === 'attack_run') {
        const forwardX = Math.sin(e.yaw);
        const forwardY = Math.cos(e.yaw);
        const playerBehind = dxp * forwardX + dyp * forwardY < -60;
        if ((playerBehind && distToPlayer < 650) || e.flightTimer <= 0) {
          e.flightMode = 'extend';
          e.flightTimer = profile.extendTime;
          e.flightYaw = e.yaw;
          e.flightPoint = undefined;
        }
      } else if (e.flightMode === 'extend' && e.flightTimer <= 0) {
        const forwardX = Math.sin(e.flightYaw ?? e.yaw);
        const forwardY = Math.cos(e.flightYaw ?? e.yaw);
        const side = e.id % 2 === 0 ? 1 : -1;
        e.flightMode = 'reposition';
        e.flightTimer = profile.repositionTime;
        e.flightPoint = {
          x: playerPos.x - forwardX * profile.repositionBack - forwardY * profile.repositionSide * side,
          y: playerPos.y - forwardY * profile.repositionBack + forwardX * profile.repositionSide * side,
          z: playerPos.z + 35,
        };
      } else if (e.flightMode === 'reposition') {
        const point = e.flightPoint ?? playerPos;
        if (
          e.flightTimer <= 0 ||
          Math.hypot(point.x - e.position.x, point.y - e.position.y, point.z - e.position.z) < 180
        ) {
          e.flightMode = 'approach';
          e.flightPoint = undefined;
        }
      }

      const collisionEvading = (e.collisionEvadeTimer ?? 0) > 0;
      let desiredYaw = playerYaw;
      let desiredTargetZ = playerPos.z;
      if (e.flightMode === 'attack_run' && e.flightPoint) {
        desiredYaw = Math.atan2(e.flightPoint.x - e.position.x, e.flightPoint.y - e.position.y);
        desiredTargetZ = e.flightPoint.z;
      } else if (e.flightMode === 'extend') {
        desiredYaw = e.flightYaw ?? e.yaw;
      } else if (e.flightMode === 'reposition' && e.flightPoint) {
        desiredYaw = Math.atan2(e.flightPoint.x - e.position.x, e.flightPoint.y - e.position.y);
        desiredTargetZ = e.flightPoint.z;
      }

      // Per-kind approach behavior (Fase 2). Collision evasion below overrides all of it.
      if (!collisionEvading && e.flightMode === 'approach') {
        const approachKind = e.kind ?? 'interceptor';
        if (
          (approachKind === 'laser_gunner' && distToPlayer < 650) ||
          (approachKind === 'lancer' && distToPlayer < 800)
        ) {
          // Standoff kinds retreat instead of closing on the player.
          desiredYaw = Math.atan2(-dxp, -dyp);
          desiredTargetZ = e.position.z;
        } else if (approachKind === 'drone') {
          // Swarm orbit: chase a point ahead on a 320-unit ring around the player.
          const orbitDir = e.id % 2 === 0 ? 1 : -1;
          const theta = Math.atan2(e.position.y - playerPos.y, e.position.x - playerPos.x);
          const ahead = theta + orbitDir * 0.9;
          const orbitX = playerPos.x + Math.cos(ahead) * 320;
          const orbitY = playerPos.y + Math.sin(ahead) * 320;
          desiredYaw = Math.atan2(orbitX - e.position.x, orbitY - e.position.y);
          desiredTargetZ = playerPos.z + ((e.id % 3) - 1) * 18;
        } else {
          // Irregular weave (weaver kind, or weave_field modifier): sinusoidal
          // heading offset, phase from sim time and id.
          const weaveAmp = approachKind === 'weaver' ? 0.38 : (e.jinkAmp ?? 0) * 0.38;
          if (weaveAmp > 0) {
            desiredYaw += Math.sin(this.timeSec * 2.3 + e.id * 1.7) * weaveAmp;
          }
        }
      }

      if (collisionEvading) {
        desiredYaw = Math.atan2(-dxp, -dyp);
        desiredTargetZ = e.position.z - dzp;
      }
      const turnErr = shortestAngleDelta(e.yaw, desiredYaw);
      const turnCmd = clamp(turnErr * (collisionEvading ? 2.4 : 1.45), -1, 1);
      e.yaw = wrapAngle(e.yaw + turnCmd * e.turnRate * turnScale * dt);
      e.roll = expLerp(e.roll, turnCmd * 0.55, 4.5, dt);

      const desiredPitch = collisionEvading
        ? clamp(-dzp / Math.max(70, distToPlayer), -0.5, 0.5)
        : clamp((desiredTargetZ - e.position.z) / Math.max(120, distToPlayer), -0.35, 0.35);
      e.pitch = expLerp(e.pitch, desiredPitch, 2.5, dt);
      e.attackWindowOpen =
        !collisionEvading &&
        distToPlayer > 165 &&
        (e.flightMode === 'approach' || e.flightMode === 'attack_run');

      const cosP = Math.cos(e.pitch);
      const spd = e.speed * this.levelSpeedMul;
      e.position.x += Math.sin(e.yaw) * cosP * spd * dt;
      e.position.y += Math.cos(e.yaw) * cosP * spd * dt;
      e.position.z = clamp(e.position.z + Math.sin(e.pitch) * spd * dt, 45, 320);

      let awayX = e.position.x - playerPos.x;
      let awayY = e.position.y - playerPos.y;
      let awayZ = e.position.z - playerPos.z;
      const separation = Math.hypot(awayX, awayY, awayZ);
      if (separation < 76) {
        if (separation < 1) {
          awayX = Math.sin(e.yaw);
          awayY = Math.cos(e.yaw);
          awayZ = 0;
        }
        const invSeparation = 1 / Math.max(1, Math.hypot(awayX, awayY, awayZ));
        e.position.x = playerPos.x + awayX * invSeparation * 76;
        e.position.y = playerPos.y + awayY * invSeparation * 76;
        e.position.z = clamp(playerPos.z + awayZ * invSeparation * 76, 45, 320);
      }

      // Re-center if drifted too far from player
      if (distToPlayer > 2200) {
        if (e.isBoss) {
          const angle = this.rng.next() * Math.PI * 2;
          const dist = 1000;
          e.position.x = playerPos.x + Math.cos(angle) * dist;
          e.position.y = playerPos.y + Math.sin(angle) * dist;
          e.position.z = Math.max(120, Math.min(220, playerPos.z + 20));
          e.yaw = wrapAngle(Math.atan2(playerPos.x - e.position.x, playerPos.y - e.position.y));
        } else {
          this.respawnNear(e, playerPos);
        }
        continue;
      }

      const kind = e.kind ?? 'interceptor';
      const wp = ENEMY_KINDS[kind].weaponParams;
      const cdMul = e.cooldownMul ?? 1;
      const cooldownRoll = (): number =>
        (wp.cooldownSec[0] + this.rng.next() * (wp.cooldownSec[1] - wp.cooldownSec[0])) * cdMul;
      const inBand =
        distToPlayer > wp.rangeMin &&
        distToPlayer < wp.rangeMax &&
        Math.abs(playerYawErr) < wp.maxYawErrRad;
      const turnMul = e.affix === 'jamming' ? 1.4 : 1;
      const launchTwinSalvo = (): void => {
        for (const side of [-1, 1]) {
          missiles.launchEnemyMissile(e.position, playerPos, target.id, {
            lateralOffset: side * 16,
            turnRate: wp.missileTurnRate * turnMul,
            cruiseSpeed: wp.missileCruiseSpeed,
          });
        }
      };
      // Aegis support (Fase 5): periodically tops up the nearest shielded ally's shield.
      if (kind === 'aegis' && !e.isBoss) {
        e.supportTimer = (e.supportTimer ?? 3) - dt;
        if (e.supportTimer <= 0) {
          e.supportTimer = 6;
          let best: EnemyAircraft | undefined;
          let bestDist = 420;
          for (const ally of this.enemies) {
            if (ally === e || !ally.alive || (ally.maxShield ?? 0) <= 0) continue;
            if ((ally.shield ?? 0) >= (ally.maxShield ?? 0)) continue;
            const d = Math.hypot(
              ally.position.x - e.position.x,
              ally.position.y - e.position.y,
              ally.position.z - e.position.z
            );
            if (d < bestDist) {
              bestDist = d;
              best = ally;
            }
          }
          if (best) {
            best.shield = Math.min(best.maxShield ?? 0, (best.shield ?? 0) + 25);
          }
        }
      }
      if (e.isBoss) {
        // BossController drives boss weapons & phase patterns
      } else if (kind === 'striker') {
        if ((e.telegraphTimer ?? 0) > 0) {
          e.telegraphTimer = Math.max(0, (e.telegraphTimer ?? 0) - dt);
          if (e.telegraphTimer === 0) {
            e.burstRemaining = wp.burstCount;
            e.burstTimer = 0;
          }
        } else if ((e.burstRemaining ?? 0) > 0) {
          e.burstTimer = Math.max(0, (e.burstTimer ?? 0) - dt);
          if (e.attackWindowOpen && e.burstTimer === 0 && projectiles) {
            projectiles.fireEnemyBolt(e.position, playerPos, wp.boltSpeed, {
              aimPoint: leadAimPoint(e.position, target, wp.boltSpeed, wp.leadFactor),
            });
            e.burstRemaining = (e.burstRemaining ?? 1) - 1;
            e.burstTimer = wp.burstIntervalSec;
          }
        } else {
          e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 2.5) - dt);
          if (e.attackWindowOpen && target.active && e.weaponCooldown === 0 && inBand) {
            e.telegraphTimer = wp.telegraphSec;
            e.weaponCooldown = cooldownRoll();
          }
        }
      } else if (kind === 'warder') {
        // Single fan volley per telegraph cycle: three bolts spread around a low-lead aim.
        if ((e.telegraphTimer ?? 0) > 0) {
          e.telegraphTimer = Math.max(0, (e.telegraphTimer ?? 0) - dt);
          if (e.telegraphTimer === 0 && projectiles) {
            const fanYawOffsetsRad = Array.from(
              { length: wp.fanCount },
              (_, i) => (i - (wp.fanCount - 1) / 2) * wp.fanGapRad
            );
            projectiles.fireEnemyBolt(e.position, playerPos, wp.boltSpeed, {
              aimPoint: leadAimPoint(e.position, target, wp.boltSpeed, wp.leadFactor),
              fanYawOffsetsRad,
            });
          }
        } else {
          e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 2.5) - dt);
          if (e.attackWindowOpen && target.active && e.weaponCooldown === 0 && inBand) {
            e.telegraphTimer = wp.telegraphSec;
            e.weaponCooldown = cooldownRoll();
          }
        }
      } else if (kind === 'lancer') {
        // Trigger queues a staggered salvo; launches proceed one per staggerSec.
        if ((e.salvoRemaining ?? 0) === 0) {
          e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 4.0) - dt);
          if (
            target.active &&
            e.attackWindowOpen &&
            e.weaponCooldown === 0 &&
            inBand &&
            missiles.getActiveEnemyMissileCount(target.id) === 0
          ) {
            e.weaponCooldown = cooldownRoll();
            e.salvoRemaining = wp.salvoCount;
            e.salvoTimer = 0;
            e.salvoSide = -1;
            events.push({
              type: 'missileLaunched',
              ownerId: NO_ID,
              enemy: true,
              position: { ...e.position },
            });
          }
        }
        if ((e.salvoRemaining ?? 0) > 0) {
          e.salvoTimer = (e.salvoTimer ?? 0) - dt;
          if (e.salvoTimer <= 0) {
            const side = e.salvoSide ?? -1;
            missiles.launchEnemyMissile(e.position, playerPos, target.id, {
              lateralOffset: side * 16,
              turnRate: wp.missileTurnRate * turnMul,
              cruiseSpeed: wp.missileCruiseSpeed,
            });
            e.salvoSide = side === -1 ? 1 : -1;
            e.salvoRemaining = (e.salvoRemaining ?? 1) - 1;
            e.salvoTimer = wp.staggerSec;
          }
        }
      } else if (kind === 'drone') {
        e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 1.8) - dt);
        if (e.attackWindowOpen && target.active && projectiles && e.weaponCooldown === 0 && inBand) {
          projectiles.fireEnemyBolt(e.position, playerPos, wp.boltSpeed, {
            aimPoint: leadAimPoint(e.position, target, wp.boltSpeed, wp.leadFactor),
            jitterRad: (this.rng.next() * 2 - 1) * wp.jitterRad,
          });
          e.weaponCooldown = cooldownRoll();
        }
      } else if (kind === 'laser_gunner') {
        e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 3.5) - dt);
        if (target.active && e.attackWindowOpen && lasers && e.weaponCooldown === 0 && inBand) {
          if (
            lasers.startCharge(e.id, target.id, e.position, playerPos, {
              trackFraction: wp.laserTrackFraction,
            })
          ) {
            e.weaponCooldown = cooldownRoll();
          }
        }
      } else if (kind === 'gunship') {
        // Primary dorsal fan cannon on its own telegraph cycle.
        if ((e.telegraphTimer ?? 0) > 0) {
          e.telegraphTimer = Math.max(0, (e.telegraphTimer ?? 0) - dt);
          if (e.telegraphTimer === 0 && projectiles) {
            const fanYawOffsetsRad = Array.from(
              { length: wp.fanCount },
              (_, i) => (i - (wp.fanCount - 1) / 2) * wp.fanGapRad
            );
            projectiles.fireEnemyBolt(e.position, playerPos, wp.boltSpeed, {
              aimPoint: leadAimPoint(e.position, target, wp.boltSpeed, wp.leadFactor),
              fanYawOffsetsRad,
            });
          }
        } else {
          e.weaponCooldown = Math.max(0, (e.weaponCooldown ?? 5) - dt);
          if (e.attackWindowOpen && target.active && e.weaponCooldown === 0 && inBand) {
            e.telegraphTimer = wp.telegraphSec;
            e.weaponCooldown = cooldownRoll();
          }
        }
        // Secondary twin missile on the shared salvo cycle, like the interceptor.
        e.missileCooldown -= dt;
        if (
          target.active &&
          e.attackWindowOpen &&
          e.missileCooldown <= 0 &&
          (this.salvoCooldown.get(target.id) ?? 0) <= 0 &&
          distToPlayer > 280 &&
          distToPlayer < 1100 &&
          Math.abs(playerYawErr) < 0.48 &&
          missiles.getActiveEnemyMissileCount(target.id) === 0
        ) {
          e.missileCooldown = (11 + this.rng.next() * 3) * cdMul;
          this.salvoCooldown.set(target.id, salvoGap);
          launchTwinSalvo();
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...e.position },
          });
        }
      } else if (kind === 'weaver') {
        // One curvy missile per cycle, no shared salvo gate: frequency is the pressure.
        e.missileCooldown -= dt;
        if (
          target.active &&
          e.attackWindowOpen &&
          e.missileCooldown <= 0 &&
          inBand &&
          missiles.getActiveEnemyMissileCount(target.id) === 0
        ) {
          e.missileCooldown = cooldownRoll();
          const side = e.id % 2 === 0 ? 1 : -1;
          missiles.launchEnemyMissile(e.position, playerPos, target.id, {
            lateralOffset: side * 16,
            turnRate: wp.missileTurnRate * turnMul,
            cruiseSpeed: wp.missileCruiseSpeed,
          });
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...e.position },
          });
        }
      } else {
        // Interceptor/aegis: twin homing missiles when aligned, in range, salvo gap elapsed.
        e.missileCooldown -= dt;
        if (
          target.active &&
          e.attackWindowOpen &&
          e.missileCooldown <= 0 &&
          (this.salvoCooldown.get(target.id) ?? 0) <= 0 &&
          inBand &&
          missiles.getActiveEnemyMissileCount(target.id) === 0
        ) {
          e.missileCooldown = cooldownRoll();
          this.salvoCooldown.set(target.id, salvoGap);
          launchTwinSalvo();
          events.push({
            type: 'missileLaunched',
            ownerId: NO_ID,
            enemy: true,
            position: { ...e.position },
          });
        }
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
