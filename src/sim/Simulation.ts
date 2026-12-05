import { SeededRandom } from '../core/Random';
import { type BuffId } from '../core/RoguelikeManager';
import { triggerBarrelRoll } from '../entities/AircraftPhysics';
import { EnemyManager, type EnemyTarget } from '../entities/EnemyManager';
import { MissileSystem } from '../entities/MissileSystem';
import { CANNON_COOLDOWN, ProjectileSystem } from '../entities/ProjectileSystem';
import { WreckSystem } from '../entities/WreckSystem';
import type { Vector3 } from '../types';
import { GAME_MODES, type GameMode } from './GameMode';
import { IdAllocator, NO_ID, type EntityId, type PlayerId } from './ids';
import { intentToFlightInput, NEUTRAL_INTENT, type InputIntent } from './InputIntent';
import { findLockCandidate, type LockTarget } from './LockOn';
import { PlayerSim } from './PlayerSim';
import type { SimEvent } from './SimEvents';
import { applySnapshot, takeSnapshot, type SimSnapshot } from './Snapshot';

export interface TerrainQuery {
  getGroundHeightAt(x: number, y: number): number;
}

export interface SimulationOptions {
  seed: number;
  mode?: GameMode;
  terrain: TerrainQuery;
  enemyCount?: number;
}

const ENEMY_CANNON_HIT_RADIUS_SQ = 28 * 28;
const PLAYER_CANNON_HIT_RADIUS_SQ = 20 * 20;

/**
 * The authoritative game simulation. No canvas, no audio, no HUD, no Math.random.
 * Drive it with `step(dt, intents)` and react to the returned SimEvents.
 */
export class Simulation {
  readonly seed: number;
  readonly mode: GameMode;
  readonly rng: SeededRandom;
  readonly ids = new IdAllocator();
  readonly players = new Map<PlayerId, PlayerSim>();
  readonly enemies: EnemyManager;
  readonly projectiles = new ProjectileSystem();
  readonly missiles = new MissileSystem();
  readonly wrecks = new WreckSystem();

  tick = 0;
  time = 0;

  private readonly terrain: TerrainQuery;
  /** Enemy count follows the number of pilots unless a fixed count was requested (tests, replicas). */
  private readonly autoScaleEnemies: boolean;
  private events: SimEvent[] = [];
  private nextPlayerId = 1;

  constructor(opts: SimulationOptions) {
    this.seed = opts.seed >>> 0;
    this.mode = opts.mode ?? GAME_MODES.single;
    this.terrain = opts.terrain;
    this.rng = new SeededRandom(this.seed ^ 0x9e3779b9);
    this.autoScaleEnemies = opts.enemyCount === undefined && this.mode.enemiesEnabled;
    this.enemies = new EnemyManager(opts.enemyCount ?? this.mode.enemyScaling.base, this.rng, this.ids);
  }

  // ───────────────────────────── players ─────────────────────────────

  addPlayer(name: string, team?: number, id?: PlayerId): PlayerSim {
    if (this.players.size >= this.mode.maxPlayers) {
      throw new Error(`Match is full (${this.mode.maxPlayers} players)`);
    }
    const playerId = id ?? this.nextPlayerId;
    this.nextPlayerId = Math.max(this.nextPlayerId, playerId + 1);
    // Coop: everyone on team 0. PvP: every pilot is on their own team unless told otherwise.
    const resolvedTeam = team ?? (this.mode.kind === 'pvp' ? playerId : 0);
    const player = new PlayerSim(playerId, name, resolvedTeam);
    const leader = this.players.values().next().value as PlayerSim | undefined;
    if (leader && !this.mode.playersHostile && this.time > 0.5) {
      // Spawn joining coop wingmen behind and to the side of the leader so they immediately see the leader & enemies.
      this.placeBehind(player, leader, this.players.size);
    } else {
      player.airframe.setProceduralStart(this.seed + 17 * this.players.size);
    }
    this.players.set(playerId, player);
    if (this.players.size === 1 && this.mode.enemiesEnabled) {
      this.enemies.spawnProcedural(player.state.position, player.state.yaw);
    }
    this.rescaleEnemies();
    this.refreshEnemyLevel();
    return player;
  }

  removePlayer(id: PlayerId): void {
    this.players.delete(id);
    this.rescaleEnemies();
    this.refreshEnemyLevel();
  }

  /** Puts `player` in formation behind and beside `leader` (slot picks the side and distance). */
  private placeBehind(player: PlayerSim, leader: PlayerSim, slot: number): void {
    const side = slot % 2 === 1 ? 1 : -1;
    const backDist = 50 + Math.floor((slot - 1) / 2) * 35;
    const sideDist = 35 * side;
    const sy = Math.sin(leader.state.yaw);
    const cy = Math.cos(leader.state.yaw);
    const x = leader.state.position.x - sy * backDist + cy * sideDist;
    const y = leader.state.position.y - cy * backDist - sy * sideDist;
    const groundZ = this.terrain.getGroundHeightAt(x, y);
    const z = Math.max(leader.state.position.z, groundZ + 60);
    player.airframe.setProceduralStart(this.seed + 17 * slot);
    player.state.position = { x, y, z };
    player.state.yaw = leader.state.yaw;
    player.state.pitch = 0;
    player.state.roll = 0;
    player.state.speed = leader.state.speed;
    player.state.velocity = { x: sy * leader.state.speed, y: cy * leader.state.speed, z: 0 };
    player.state.altitudeAboveGround = z - groundZ;
  }

  /** More pilots, more enemies (coop). Fixed-count simulations are left alone. */
  private rescaleEnemies(): void {
    if (!this.autoScaleEnemies) return;
    const sc = this.mode.enemyScaling;
    const n = Math.min(sc.max, sc.base + sc.perExtraPlayer * Math.max(0, this.players.size - 1));
    const first = this.players.values().next().value as PlayerSim | undefined;
    this.enemies.setTargetCount(n, first?.state.position);
  }

  getPlayer(id: PlayerId): PlayerSim | undefined {
    return this.players.get(id);
  }

  // ───────────────────────────── stepping ─────────────────────────────

  /** Advances the world by one fixed tick and returns what happened during it. */
  step(dt: number, intents: ReadonlyMap<PlayerId, InputIntent>): SimEvent[] {
    this.events = [];

    for (const player of this.players.values()) {
      this.stepPlayer(player, intents.get(player.id) ?? NEUTRAL_INTENT, dt);
    }

    this.projectiles.update(dt);
    for (const player of this.players.values()) {
      player.weapons.cannonCooldown = Math.max(0, player.weapons.cannonCooldown - dt);
    }

    if (this.mode.enemiesEnabled) {
      const targets: EnemyTarget[] = [];
      for (const p of this.players.values()) {
        targets.push({ id: p.id, position: p.state.position, active: p.phase === 'alive' });
      }
      this.enemies.update(dt, targets, this.missiles, this.events);
      this.resolveCannonHitsOnEnemies();
    }
    this.resolveCannonHitsOnPlayers();

    this.missiles.step(dt, {
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        position: p.state.position,
        velocity: p.state.velocity,
      })),
      enemies: this.enemies.getEnemies(),
      getGroundHeight: (x, y) => this.terrain.getGroundHeightAt(x, y),
      onEnemyHit: (enemyId, pos, ownerId) => {
        this.onEnemyKilled(pos, enemyId, ownerId);
        this.enemies.destroyEnemy(enemyId);
      },
      onPlayerHit: (playerId, ownerId, pos) => {
        const target = this.players.get(playerId);
        if (!target || target.phase !== 'alive') return;
        this.damagePlayer(target, this.mode.missileDamage, ownerId, pos);
      },
    });

    this.wrecks.update(dt, (x, y) => this.terrain.getGroundHeightAt(x, y), this.events);

    for (const ev of this.missiles.drainEvents()) {
      this.events.push(
        ev.type === 'dodge'
          ? { type: 'missileDodge', position: ev.position }
          : { type: 'missileDetonate', position: ev.position }
      );
    }

    for (const player of this.players.values()) {
      const mods = player.progression.modifiers;
      player.incoming = this.missiles.getIncomingStatus(
        player.state.position,
        player.state.velocity,
        mods.evadeWindowBonus,
        player.id
      );
    }

    this.tick += 1;
    this.time += dt;
    return this.events;
  }

  // ───────────────────────────── per player ─────────────────────────────

  private stepPlayer(p: PlayerSim, intent: InputIntent, dt: number): void {
    const w = p.weapons;
    const c = p.cooldowns;
    w.missileCooldown = Math.max(0, w.missileCooldown - dt);
    w.rearMissileCooldown = Math.max(0, w.rearMissileCooldown - dt);
    c.emp = Math.max(0, c.emp - dt);
    c.repair = Math.max(0, c.repair - dt);
    c.evade = Math.max(0, c.evade - dt);

    const mods = p.progression.modifiers;

    if (p.ejection.isActive()) {
      const res = p.ejection.update(dt);
      if (res.completed) this.completeEjection(p, res);
      return;
    }

    const crashed = p.airframe.update(
      intentToFlightInput(intent),
      dt,
      (x, y) => this.terrain.getGroundHeightAt(x, y),
      mods.speedMul,
      mods.boostRegenMul
    );
    if (crashed) {
      this.crashPlayer(p, NO_ID);
      return;
    }

    const state = p.state;
    const owner = { ownerId: p.id, ownerTeam: p.team };

    if (intent.fireCannon && w.cannonCooldown <= 0) {
      w.cannonCooldown = CANNON_COOLDOWN * mods.cannonCooldownMul;
      this.projectiles.fire(state, mods.spreadShot, p.id, p.team);
      this.events.push({ type: 'cannonFired', ownerId: p.id });
    }

    // Active tactical skill: EMP Flare detonates every missile homing on this player
    if (mods.empUnlocked && intent.emp && c.emp <= 0) {
      c.emp = mods.empCooldown;
      this.missiles.clearAllIncomingEnemyMissiles(p.id);
      this.events.push({ type: 'emp', playerId: p.id, position: { ...state.position } });
    }

    // Active tactical skill: Repair Drone
    if (mods.repairUnlocked && intent.repair && c.repair <= 0 && state.health < mods.maxHealth) {
      c.repair = mods.repairCooldown;
      state.health = Math.min(mods.maxHealth, state.health + mods.repairAmount);
      this.events.push({ type: 'repair', playerId: p.id });
    }

    // Unguided rear counter-missile
    if (intent.rearMissile && w.rearMissileCooldown <= 0) {
      w.rearMissileCooldown = 1.2 * mods.missileCooldownMul;
      this.missiles.launchPlayerRearMissile(state.position, state.yaw, state.pitch, owner);
      this.events.push({
        type: 'missileLaunched',
        ownerId: p.id,
        enemy: false,
        position: { ...state.position },
      });
    }

    // Sideways 360 barrel roll evasion
    if (intent.evade && c.evade <= 0 && triggerBarrelRoll(state, intent.yaw)) {
      c.evade = 1.6 * mods.evadeCooldownMul;
      const evaded = this.missiles.triggerEvasion(
        state.position,
        state.velocity,
        mods.evadeWindowBonus + p.lagCompensation,
        p.id
      );
      const result = evaded > 0 ? 'evaded' : p.incoming.count > 0 ? 'early' : 'none';
      this.events.push({ type: 'evade', playerId: p.id, result });
    }

    this.stepLockOn(p, dt);
  }

  private stepLockOn(p: PlayerSim, dt: number): void {
    const w = p.weapons;
    const mods = p.progression.modifiers;
    if (w.missileCooldown > 0) {
      p.resetLock();
      return;
    }

    const candidate = findLockCandidate(
      p.state.position,
      p.state.yaw,
      p.state.pitch,
      this.collectLockTargets(p)
    );
    const lockDuration = 1.0 * mods.lockTimeMul;
    if (candidate && candidate.id === w.lockTargetId && candidate.kind === w.lockTargetKind) {
      w.lockTimer += dt;
      if (w.lockTimer >= lockDuration) {
        this.missiles.launchPlayerMissile(
          p.state.position,
          p.state.yaw,
          p.state.pitch,
          candidate.id,
          p.state.speed,
          { ownerId: p.id, ownerTeam: p.team, targetKind: candidate.kind }
        );
        this.events.push({
          type: 'missileLaunched',
          ownerId: p.id,
          enemy: false,
          position: { ...p.state.position },
        });
        p.resetLock();
        w.missileCooldown = 2.4 * mods.missileCooldownMul;
      }
    } else if (candidate) {
      w.lockTargetId = candidate.id;
      w.lockTargetKind = candidate.kind;
      w.lockTimer = dt;
    } else {
      p.resetLock();
    }
  }

  private collectLockTargets(p: PlayerSim): LockTarget[] {
    const out: LockTarget[] = [];
    if (this.mode.enemiesEnabled) {
      for (const e of this.enemies.getEnemies()) {
        if (e.alive) out.push({ kind: 'enemy', id: e.id, position: e.position });
      }
    }
    if (this.mode.playersHostile) {
      for (const other of this.players.values()) {
        if (other.id === p.id || other.phase !== 'alive') continue;
        if (other.team === p.team && !this.mode.friendlyFire) continue;
        out.push({ kind: 'player', id: other.id, position: other.state.position });
      }
    }
    return out;
  }

  // ───────────────────────────── combat ─────────────────────────────

  private resolveCannonHitsOnEnemies(): void {
    const bolts = this.projectiles.getActiveProjectiles();
    for (const e of this.enemies.getEnemies()) {
      if (!e.alive) continue;
      for (const b of bolts) {
        if (!b.active) continue;
        const dx = b.position.x - e.position.x;
        const dy = b.position.y - e.position.y;
        const dz = b.position.z - e.position.z;
        if (dx * dx + dy * dy + dz * dz <= ENEMY_CANNON_HIT_RADIUS_SQ) {
          b.active = false;
          this.onEnemyKilled({ ...e.position }, e.id, b.ownerId);
          this.enemies.destroyEnemy(e.id);
          break;
        }
      }
    }
  }

  private resolveCannonHitsOnPlayers(): void {
    if (this.mode.cannonDamage <= 0 || (!this.mode.playersHostile && !this.mode.friendlyFire)) return;
    const bolts = this.projectiles.getActiveProjectiles();
    for (const target of this.players.values()) {
      if (target.phase !== 'alive') continue;
      for (const b of bolts) {
        if (!b.active || b.ownerId === target.id) continue;
        if (b.ownerTeam === target.team && !this.mode.friendlyFire) continue;
        const dx = b.position.x - target.state.position.x;
        const dy = b.position.y - target.state.position.y;
        const dz = b.position.z - target.state.position.z;
        if (dx * dx + dy * dy + dz * dz <= PLAYER_CANNON_HIT_RADIUS_SQ) {
          b.active = false;
          this.damagePlayer(target, this.mode.cannonDamage, b.ownerId, { ...b.position });
          if (target.phase !== 'alive') break;
        }
      }
    }
  }

  private damagePlayer(target: PlayerSim, damage: number, attackerId: PlayerId, pos: Vector3): void {
    const fatal = target.state.health <= damage;
    this.events.push({
      type: 'playerHit',
      playerId: target.id,
      attackerId,
      damage,
      position: { ...pos },
      fatal,
    });
    if (!fatal) {
      target.state.health = Math.max(0, target.state.health - damage);
      this.events.push({ type: 'explosion', position: { ...target.state.position }, size: 18 });
      return;
    }
    const attacker = this.players.get(attackerId);
    if (attacker && attacker.id !== target.id) attacker.score += 1;
    this.crashPlayer(target, attackerId);
  }

  private onEnemyKilled(pos: Vector3, enemyId: EntityId, killerId: PlayerId): void {
    const e = this.enemies.getEnemyById(enemyId);
    if (e) {
      this.wrecks.spawn(
        e.position,
        { x: Math.sin(e.yaw) * e.speed, y: Math.cos(e.yaw) * e.speed, z: 0 },
        e.yaw,
        e.pitch,
        e.roll,
        true
      );
    }
    this.events.push({ type: 'explosion', position: { ...pos }, size: 28 });
    this.events.push({ type: 'enemyDestroyed', enemyId, position: { ...pos }, killerId });

    const killer = this.players.get(killerId);
    if (!killer) return;
    killer.score += 1;
    if (this.mode.progressionEnabled && killer.phase === 'alive' && killer.progression.recordKill()) {
      const cards = killer.progression.drawThreeBuffs(this.seed + killer.score);
      killer.pendingBuffs = cards;
      this.events.push({
        type: 'buffOffer',
        playerId: killer.id,
        level: killer.progression.level,
        cards,
      });
    }
  }

  private crashPlayer(p: PlayerSim, attackerId: PlayerId): void {
    const state = p.state;
    state.health = 0;
    p.score = 0;
    p.progression.resetRun();
    p.pendingBuffs = null;
    this.refreshEnemyLevel();
    p.cooldowns.emp = 0;
    p.cooldowns.repair = 0;

    this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
    const groundZ = this.terrain.getGroundHeightAt(state.position.x, state.position.y);
    if (state.position.z > groundZ + 4) {
      this.wrecks.spawn(state.position, state.velocity, state.yaw, state.pitch, state.roll, false);
    }
    this.events.push({
      type: 'playerCrashed',
      playerId: p.id,
      position: { ...state.position },
      yaw: state.yaw,
      byAttacker: attackerId,
    });

    p.ejection.start(state.position, state.yaw);
    this.events.push({
      type: 'ejectionStarted',
      playerId: p.id,
      position: { ...state.position },
      yaw: state.yaw,
    });
    this.events.push({
      type: 'spark',
      position: { x: state.position.x, y: state.position.y, z: state.position.z + 6 },
      count: 16,
    });
    p.resetLock();
  }

  private completeEjection(
    p: PlayerSim,
    res: { finalPos: Vector3; finalYaw: number; finalSpeed: number; finalPitch: number }
  ): void {
    const s = p.state;
    s.position = { ...res.finalPos };
    s.yaw = res.finalYaw;
    s.pitch = res.finalPitch;
    s.roll = 0;
    s.speed = res.finalSpeed;
    const cp = Math.cos(res.finalPitch);
    s.velocity = {
      x: Math.sin(res.finalYaw) * cp * res.finalSpeed,
      y: Math.cos(res.finalYaw) * cp * res.finalSpeed,
      z: Math.sin(res.finalPitch) * res.finalSpeed,
    };
    s.health = p.progression.modifiers.maxHealth;
    s.barrelRollTimer = 0;
    s.altitudeAboveGround = Math.max(
      0,
      res.finalPos.z - this.terrain.getGroundHeightAt(res.finalPos.x, res.finalPos.y)
    );
    // Coop: come back next to a living teammate instead of wherever the cutscene ended.
    if (!this.mode.playersHostile) {
      let mate: PlayerSim | undefined;
      let best = Infinity;
      for (const other of this.players.values()) {
        if (other.id === p.id || other.team !== p.team || other.phase !== 'alive') continue;
        const d = Math.hypot(
          other.state.position.x - s.position.x,
          other.state.position.y - s.position.y
        );
        if (d < best) {
          best = d;
          mate = other;
        }
      }
      if (mate) {
        this.placeBehind(p, mate, p.id);
        s.health = p.progression.modifiers.maxHealth;
        s.barrelRollTimer = 0;
      }
    }
    this.events.push({ type: 'ejectionFinished', playerId: p.id });
  }

  /** Debug/test helper: start the rescue sequence without a crash (no score or progress loss). */
  forceEjection(playerId: PlayerId): void {
    const p = this.players.get(playerId);
    if (!p || p.ejection.isActive()) return;
    p.ejection.start(p.state.position, p.state.yaw);
    this.events.push({
      type: 'ejectionStarted',
      playerId,
      position: { ...p.state.position },
      yaw: p.state.yaw,
    });
  }

  // ───────────────────────────── progression ─────────────────────────────

  /** Applies the buff the player picked from their pending cards. */
  chooseBuff(playerId: PlayerId, buffId: BuffId): boolean {
    const p = this.players.get(playerId);
    if (!p || !p.pendingBuffs || !p.pendingBuffs.some((b) => b.id === buffId)) return false;
    const heal = p.progression.applyBuff(buffId);
    if (heal > 0) {
      p.state.health = Math.min(p.progression.modifiers.maxHealth, p.state.health + heal);
    }
    p.progression.advanceLevel();
    p.pendingBuffs = null;
    this.refreshEnemyLevel();
    return true;
  }

  private refreshEnemyLevel(): void {
    if (this.players.size === 0) return;
    let max = 1;
    let sum = 0;
    for (const p of this.players.values()) {
      max = Math.max(max, p.progression.level);
      sum += p.progression.level;
    }
    const level = this.mode.enemyLevelRule === 'average' ? Math.max(1, Math.round(sum / this.players.size)) : max;
    this.enemies.setLevelScale(level);
  }

  // ───────────────────────────── snapshots ─────────────────────────────

  getSnapshot(): SimSnapshot {
    return takeSnapshot(this);
  }

  applySnapshot(snapshot: SimSnapshot): void {
    applySnapshot(this, snapshot);
    this.nextPlayerId = Math.max(this.nextPlayerId, ...[...this.players.keys()].map((k) => k + 1));
  }
}
