import { SeededRandom } from '../core/Random';
import { type BuffDefinition, type BuffId } from '../core/RoguelikeManager';
import { triggerBarrelRoll } from '../entities/AircraftPhysics';
import { EnemyManager, type EnemyTarget } from '../entities/EnemyManager';
import { isPerfectTti, MissileSystem } from '../entities/MissileSystem';
import { CANNON_COOLDOWN, ProjectileSystem } from '../entities/ProjectileSystem';
import { WreckSystem } from '../entities/WreckSystem';
import type { Vector3 } from '../types';
import { GAME_MODES, type GameMode, type MatchResult } from './GameMode';
import { IdAllocator, NO_ID, type EntityId, type PlayerId } from './ids';
import { intentToFlightInput, NEUTRAL_INTENT, type InputIntent } from './InputIntent';
import { BossController } from './boss/BossController';
import { BOSS_DEFS } from './boss/BossDefs';
import { LaserSystem } from './enemies/LaserSystem';
import type { EnemyKindId } from './enemies/EnemyKinds';
import { LevelDirector } from './LevelDirector';
import { findLockCandidate, findLockCandidates, type LockTarget, type LockTargetKind } from './LockOn';
import {
  SHOULDER_POS,
  armChain,
  bodyVecToWorld,
  solveArmAim,
  worldVecToBody,
  type LimbVec,
} from '../entities/IronManKinematics';
import {
  assignMechArmTargets,
  MECH_AIM_TIME,
  MECH_BOOST_AIM_SLOWDOWN,
  MECH_HAND_COOLDOWN,
  mechTargetKey,
  type MechArmSide,
} from './MechArms';
import { PlayerSim, type CharacterId } from './PlayerSim';
import {
  stepWingmanDrone,
  syncWingmen,
  WINGMAN_DAMAGE,
  WINGMAN_INTERCEPT_COOLDOWN,
  WINGMAN_INTERCEPT_RANGE,
  WINGMAN_SHOT_COOLDOWN,
  WINGMAN_WEAPON_RANGE,
} from './WingmanDrone';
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

const ENEMY_CANNON_HIT_RADIUS = 28;
const ENEMY_CANNON_DAMAGE = 20;
const PLAYER_CANNON_HIT_RADIUS_SQ = 20 * 20;
const CANNON_ENERGY_COST = 0.085;
const CANNON_RECHARGE_RATE = 0.34;
const CANNON_OVERHEAT_RECHARGE_RATE = 0.28;
/** HP awarded for a perfect evade, charged into the hull at a fast rate. */
export const PERFECT_HEAL_AMOUNT = 50;
export const PERFECT_HEAL_RATE = 250; // HP per second, so the bonus lands in ~0.2s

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
  readonly lasers = new LaserSystem();
  readonly boss = new BossController();
  readonly levelDirector: LevelDirector | null;

  tick = 0;
  time = 0;
  matchElapsed = 0;
  matchResult: MatchResult | null = null;
  coopGameOver = false;

  private readonly terrain: TerrainQuery;
  /** Enemy count follows the number of pilots unless a fixed count was requested (tests, replicas). */
  private readonly autoScaleEnemies: boolean;
  private events: SimEvent[] = [];
  /** Escorts held back until the boss entrance reveal beat. */
  private pendingEntranceEscorts: {
    roster: readonly { kind: EnemyKindId; count: number }[];
    bossEnemyId: EntityId;
  } | null = null;
  private nextPlayerId = 1;
  private matchStarted = false;
  enemiesCanFire = true;

  constructor(opts: SimulationOptions) {
    this.seed = opts.seed >>> 0;
    this.mode = opts.mode ?? GAME_MODES.single;
    this.terrain = opts.terrain;
    this.rng = new SeededRandom(this.seed ^ 0x9e3779b9);
    const useDirector = this.mode.levelMode === 'director';
    this.autoScaleEnemies = opts.enemyCount === undefined && this.mode.enemiesEnabled && !useDirector;
    this.enemies = new EnemyManager(
      useDirector ? 0 : (opts.enemyCount ?? this.mode.enemyScaling.base),
      this.rng,
      this.ids
    );
    if (useDirector) {
      this.levelDirector = new LevelDirector();
      this.enemies.setRespawnEnabled(false);
      this.coopGameOver = false;
    this.enemies.clearAllEnemies();
    } else {
      this.levelDirector = null;
    }
  }

  // ───────────────────────────── players ─────────────────────────────

  addPlayer(name: string, team?: number, id?: PlayerId, character: CharacterId = 'pilot'): PlayerSim {
    if (this.players.size >= this.mode.maxPlayers) {
      throw new Error(`Match is full (${this.mode.maxPlayers} players)`);
    }
    const playerId = id ?? this.nextPlayerId;
    this.nextPlayerId = Math.max(this.nextPlayerId, playerId + 1);
    // Coop: everyone on team 0. PvP: every pilot is on their own team unless told otherwise.
    const pvpRules = this.mode.pvpRules ?? GAME_MODES.pvp.pvpRules!;
    const resolvedTeam = team ?? (this.mode.kind === 'pvp' ? (pvpRules.teams ? ((playerId - 1) % 2) + 1 : playerId) : 0);
    const player = new PlayerSim(playerId, name, resolvedTeam, character);
    this.players.set(playerId, player);
    if (this.mode.kind === 'pvp') {
      this.placePvpSpawn(player);
      player.invulnerabilityTimer = 2;
    } else {
      const leader = this.players.values().next().value as PlayerSim | undefined;
      const slot = this.players.size - 1;
      if (leader && leader.id !== player.id && !this.mode.playersHostile && this.time > 0.5) {
        // Spawn joining coop wingmen behind and to the side of the leader so they immediately see the leader & enemies.
        this.placeBehind(player, leader, slot);
      } else {
        player.airframe.setProceduralStart(this.seed + 17 * slot);
      }
    }
    if (this.players.size === 1 && this.mode.enemiesEnabled) {
      if (this.levelDirector) {
        this.events.push({
          type: 'levelPhase',
          phase: this.levelDirector.phase,
          level: this.levelDirector.level,
          levelName: this.levelDirector.levelDef.name,
          missionLabel: this.levelDirector.getMissionProgress().label,
        });
      } else {
        this.enemies.spawnProcedural(player.state.position, player.state.yaw);
      }
    }
    this.rescaleEnemies();
    this.refreshEnemyLevel();
    return player;
  }

  removePlayer(id: PlayerId): void {
    this.players.delete(id);
    this.rescaleEnemies();
    this.refreshEnemyLevel();
    if (this.mode.kind === 'pvp' && this.matchStarted && !this.matchResult) this.checkForfeit();
  }

  private placePvpSpawn(player: PlayerSim): void {
    const slots = this.mode.maxPlayers;
    let spawn = { x: 0, y: 0, z: 120, yaw: 0 };
    for (let attempt = 0; attempt < slots * 3; attempt++) {
      const angle = (Math.PI * 2 * (((player.id - 1 + attempt) % slots) / slots)) + (this.seed % 360) * Math.PI / 180;
      const radius = 900 + Math.floor(attempt / slots) * 180;
      const x = Math.sin(angle) * radius;
      const y = Math.cos(angle) * radius;
      const ground = this.terrain.getGroundHeightAt(x, y);
      const z = Math.max(120, ground + 100);
      const clear = [...this.players.values()].every((other) => {
        if (other.id === player.id || other.phase !== 'alive') return true;
        return Math.hypot(other.state.position.x - x, other.state.position.y - y, other.state.position.z - z) >= 450;
      });
      spawn = { x, y, z, yaw: angle + Math.PI / 2 };
      if (clear) break;
    }
    player.airframe.setProceduralStart(this.seed + player.id * 97 + this.tick);
    player.state.position = { x: spawn.x, y: spawn.y, z: spawn.z };
    player.state.yaw = spawn.yaw;
    player.state.pitch = 0;
    player.state.roll = 0;
    player.state.velocity = { x: Math.sin(spawn.yaw) * player.state.speed, y: Math.cos(spawn.yaw) * player.state.speed, z: 0 };
    player.state.altitudeAboveGround = spawn.z - this.terrain.getGroundHeightAt(spawn.x, spawn.y);
  }

  private respawnPvpPlayer(player: PlayerSim): void {
    this.placePvpSpawn(player);
    player.state.health = player.progression.modifiers.maxHealth;
    player.respawnTimer = 0;
    player.invulnerabilityTimer = 2.5;
    player.cooldowns.evade = 0;
    player.cooldowns.emp = 0;
    player.cooldowns.repair = 0;
    player.weapons.cannonCooldown = 0.5;
    player.weapons.cannonEnergy = 1;
    player.weapons.cannonOverheated = false;
    player.weapons.missileCooldown = 1.5;
    player.weapons.rearMissileCooldown = 0.5;
    player.resetLock();
    this.events.push({ type: 'playerRespawned', playerId: player.id, position: { ...player.state.position } });
  }

  private checkForfeit(): void {
    const players = [...this.players.values()];
    const teams = this.mode.pvpRules?.teams ?? false;
    const groups = new Map<number, PlayerSim[]>();
    for (const player of players) {
      const key = teams ? player.team : player.id;
      groups.set(key, [...(groups.get(key) ?? []), player]);
    }
    if (groups.size <= 1) {
      const [team, winners] = groups.entries().next().value ?? [null, []];
      this.finishMatch(winners.map((p) => p.id), teams ? team : null, 'forfeit');
    }
  }

  private finishMatch(winnerIds: PlayerId[], winnerTeam: number | null, reason: MatchResult['reason']): void {
    if (this.matchResult) return;
    this.matchResult = { winnerIds, winnerTeam, reason };
    this.events.push({ type: 'matchEnded', ...this.matchResult });
  }

  private checkMatchEnd(): void {
    if (this.mode.kind !== 'pvp' || !this.matchStarted || this.matchResult) return;
    const rules = this.mode.pvpRules ?? GAME_MODES.pvp.pvpRules!;
    const players = [...this.players.values()];
    const groups = new Map<number, PlayerSim[]>();
    for (const player of players) {
      const key = rules.teams ? player.team : player.id;
      groups.set(key, [...(groups.get(key) ?? []), player]);
    }
    const scores = [...groups.entries()].map(([key, members]) => ({
      key,
      members,
      kills: members.reduce((sum, player) => sum + player.score, 0),
    }));
    const highest = Math.max(0, ...scores.map((entry) => entry.kills));
    if (rules.limit === 'kills' && highest >= rules.killLimit) {
      const winners = scores.filter((entry) => entry.kills === highest);
      this.finishMatch(winners.flatMap((entry) => entry.members.map((player) => player.id)), rules.teams && winners.length === 1 ? winners[0].key : null, 'killLimit');
    } else if (rules.limit === 'time' && this.matchElapsed >= rules.timeLimitSeconds) {
      const winners = scores.filter((entry) => entry.kills === highest);
      this.finishMatch(winners.flatMap((entry) => entry.members.map((player) => player.id)), rules.teams && winners.length === 1 ? winners[0].key : null, 'time');
    }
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

    if (
      this.matchResult ||
      this.coopGameOver ||
      this.levelDirector?.phase === 'game_over' ||
      this.levelDirector?.phase === 'run_complete'
    ) {
      this.tick += 1;
      this.time += dt;
      return this.events;
    }
    if (this.levelDirector) {
      const anyEjecting = [...this.players.values()].some((p) => p.ejection.isActive());
      if (!anyEjecting) {
        const dirRes = this.levelDirector.update(dt, this.enemies.getAliveCount());
        const firstPlayer = this.players.values().next().value as PlayerSim | undefined;
        if (dirRes.spawnWave && firstPlayer) {
          this.enemies.spawnRoster(dirRes.spawnWave.roster, firstPlayer.state.position, firstPlayer.state.yaw);
          this.events.push({
            type: 'levelPhase',
            phase: this.levelDirector.phase,
            level: this.levelDirector.level,
            levelName: this.levelDirector.levelDef.name,
            missionLabel: this.levelDirector.getMissionProgress().label,
          });
        }
        if (dirRes.spawnBoss && firstPlayer) {
          this.coopGameOver = false;
    this.enemies.clearAllEnemies();
          const def = BOSS_DEFS[dirRes.spawnBoss.bossId];
          const bossEnemy = this.enemies.spawnBoss(def, firstPlayer.state.position, firstPlayer.state.yaw);
          this.boss.spawn(dirRes.spawnBoss.bossId, bossEnemy.id);
          this.pendingEntranceEscorts =
            dirRes.spawnBoss.escortRoster.length > 0
              ? { roster: dirRes.spawnBoss.escortRoster, bossEnemyId: bossEnemy.id }
              : null;
          this.refreshBossEscortShield();
          this.events.push({
            type: 'levelPhase',
            phase: this.levelDirector.phase,
            level: this.levelDirector.level,
            levelName: this.levelDirector.levelDef.name,
            missionLabel: this.levelDirector.getMissionProgress().label,
          });
        }
        if (dirRes.phaseChanged) {
          this.events.push({
            type: 'levelPhase',
            phase: this.levelDirector.phase,
            level: this.levelDirector.level,
            levelName: this.levelDirector.levelDef.name,
            missionLabel: this.levelDirector.getMissionProgress().label,
          });
        }
        if (dirRes.appendWave && firstPlayer) {
          this.enemies.spawnAdditionalRoster(dirRes.appendWave, firstPlayer.state.position, firstPlayer.state.yaw);
        }
        if (dirRes.cleared && firstPlayer) {
          this.missiles.clearAllIncomingEnemyMissiles(firstPlayer.id);
          this.lasers.clearAll();
          this.events.push({
            type: 'levelPhase',
            phase: this.levelDirector.phase,
            level: this.levelDirector.level,
            levelName: this.levelDirector.levelDef.name,
            missionLabel: this.levelDirector.getMissionProgress().label,
          });
        }
        if (dirRes.openBuffPick && firstPlayer) {
          const cards = firstPlayer.progression.drawThreeBuffs(
            this.seed + firstPlayer.score + this.levelDirector.level * 31
          );
          firstPlayer.pendingBuffs = cards;
          this.events.push({
            type: 'buffOffer',
            playerId: firstPlayer.id,
            level: this.levelDirector.level,
            cards,
          });
          this.events.push({
            type: 'levelPhase',
            phase: this.levelDirector.phase,
            level: this.levelDirector.level,
            levelName: this.levelDirector.levelDef.name,
            missionLabel: this.levelDirector.getMissionProgress().label,
          });
        }
      }
    }
    if (this.mode.kind === 'pvp' && this.players.size >= 2 && !this.matchStarted) {
      this.matchStarted = true;
      for (const player of this.players.values()) player.invulnerabilityTimer = Math.max(player.invulnerabilityTimer, 2);
    }
    if (this.mode.kind === 'pvp' && this.matchStarted) this.matchElapsed += dt;

    for (const player of this.players.values()) {
      this.stepPlayer(player, intents.get(player.id) ?? NEUTRAL_INTENT, dt);
    }

    this.stepWingmen(dt);

    this.projectiles.update(dt);
    for (const player of this.players.values()) {
      player.weapons.cannonCooldown = Math.max(0, player.weapons.cannonCooldown - dt);
    }

    if (
      this.mode.enemiesEnabled &&
      (!this.levelDirector || this.levelDirector.phase === 'combat' || this.levelDirector.phase === 'boss')
    ) {
      const bossStateForGate = this.boss.getState();
      const bossEnemyForGate = bossStateForGate?.alive
        ? this.enemies.getEnemyById(bossStateForGate.enemyId)
        : undefined;
      const bossEntering =
        bossEnemyForGate?.entranceT !== undefined && bossEnemyForGate.entranceT < 1;
      const targets: EnemyTarget[] = [];
      for (const p of this.players.values()) {
        targets.push({
          id: p.id,
          position: p.state.position,
          active: p.phase === 'alive' && this.enemiesCanFire && !bossEntering,
        });
      }
      this.enemies.update(dt, targets, this.missiles, this.events, this.projectiles, this.lasers);
      const bossSt = this.boss.getState();
      if (this.levelDirector?.phase === 'boss' && bossSt?.alive) {
        const bossEnemy = this.enemies.getEnemyById(bossSt.enemyId);
        const firstPlayer = this.players.values().next().value as PlayerSim | undefined;
        if (bossEnemy && bossEnemy.alive && firstPlayer && firstPlayer.phase === 'alive' && this.enemiesCanFire) {
          this.boss.update(
            dt,
            bossEnemy,
            firstPlayer.state.position,
            firstPlayer.id,
            this.missiles,
            this.projectiles,
            this.lasers,
            (count) => {
              const aliveDrones = this.enemies.getEnemies().filter((e) => e.alive && e.kind === 'drone').length;
              const toSpawn = Math.max(0, Math.min(count, 6 - aliveDrones));
              if (toSpawn > 0) {
                this.enemies.spawnAdditionalRoster(
                  [{ kind: 'drone', count: toSpawn }],
                  bossEnemy.position,
                  bossEnemy.yaw
                );
              }
            },
            this.events,
            !bossEntering && (bossEnemy.attackWindowOpen ?? true)
          );
        }
      }
      // Escorts warp in at the entrance reveal beat, not at spawn.
      if (this.pendingEntranceEscorts) {
        const pending = this.pendingEntranceEscorts;
        const bossEnemy = this.enemies.getEnemyById(pending.bossEnemyId);
        const progress = bossEnemy?.entranceT;
        if (bossEnemy?.alive && (progress === undefined || progress >= 0.55)) {
          this.enemies.spawnAdditionalRoster(
            pending.roster,
            bossEnemy.position,
            bossEnemy.yaw,
            true
          );
          this.pendingEntranceEscorts = null;
          this.refreshBossEscortShield();
        } else if (!bossEnemy?.alive) {
          this.pendingEntranceEscorts = null;
        }
      }
      this.lasers.update(
        dt,
        this.enemies.getEnemies(),
        [...this.players.values()].map((p) => ({
          id: p.id,
          position: p.state.position,
          alive: p.phase === 'alive',
          invulnerable: p.invulnerabilityTimer > 0 || p.state.barrelRollTimer > 0,
        })),
        (playerId, dmg, pos) => {
          const target = this.players.get(playerId);
          if (target) this.damagePlayer(target, dmg, NO_ID, pos, 'cannon');
        }
      );
      this.resolveCannonHitsOnEnemies();
    }
    this.resolveCannonHitsOnPlayers();

    this.missiles.step(dt, {
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        position: p.state.position,
        velocity: p.state.velocity,
        roll: p.state.roll,
      })),
      enemies: this.enemies.getEnemies(),
      getGroundHeight: (x, y) => this.terrain.getGroundHeightAt(x, y),
      onEnemyHit: (enemyId, pos, ownerId) => {
        const hitEnemy = this.enemies.getEnemyById(enemyId);
        if (hitEnemy?.isBoss && this.isBossShielded()) {
          this.events.push({ type: 'spark', position: { ...pos }, count: 6 });
          return;
        }
        if (this.enemies.damageEnemy(enemyId, 100, 'missile')) {
          this.onEnemyKilled(pos, enemyId, ownerId);
        } else {
          if (hitEnemy?.isBoss) this.boss.onDamaged(hitEnemy.health ?? 0);
          this.events.push({ type: 'spark', position: { ...pos }, count: 10 });
        }
      },
      onPlayerHit: (playerId, ownerId, pos) => {
        const target = this.players.get(playerId);
        if (!target || target.phase !== 'alive') return;
        this.damagePlayer(target, this.mode.missileDamage, ownerId, pos, 'missile');
      },
    });

    this.wrecks.update(dt, (x, y) => this.terrain.getGroundHeightAt(x, y), this.events);

    for (const ev of this.missiles.drainEvents()) {
      if (ev.type === 'dodge') {
        this.events.push({ type: 'missileDodge', position: ev.position });
      } else if (ev.type === 'pass') {
        this.events.push({
          type: 'missilePass',
          playerId: ev.playerId ?? NO_ID,
          position: ev.position,
          side: ev.side ?? 1,
          clearance: ev.clearance ?? 0,
          roll: ev.roll ?? 0,
        });
      } else if (ev.type === 'graze') {
        this.events.push({
          type: 'missileGraze',
          playerId: ev.playerId ?? NO_ID,
          position: ev.position,
          clearance: ev.clearance ?? 0,
        });
      } else {
        this.events.push({ type: 'missileDetonate', position: ev.position, intercept: ev.intercept });
      }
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
    this.checkMatchEnd();
    return this.events;
  }

  // ───────────────────────────── per player ─────────────────────────────

  private stepPlayer(p: PlayerSim, intent: InputIntent, dt: number): void {
    const w = p.weapons;
    const c = p.cooldowns;
    if (p.respawnTimer > 0) {
      p.respawnTimer = p.respawnTimer <= dt + 1e-6 ? 0 : p.respawnTimer - dt;
      if (p.respawnTimer === 0 && this.mode.kind === 'pvp') this.respawnPvpPlayer(p);
      return;
    }
    p.invulnerabilityTimer = Math.max(0, p.invulnerabilityTimer - dt);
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
    if (!this.mode.playersHostile) {
      state.health = p.regen.update(
        dt,
        state.health,
        mods.maxHealth,
        p.phase === 'alive',
        mods.regenRate,
        mods.regenCapRatio
      );
    }
    if (p.perfectHealPending > 0) {
      const drained = Math.min(p.perfectHealPending, PERFECT_HEAL_RATE * dt);
      state.health = Math.min(mods.maxHealth, state.health + drained);
      p.perfectHealPending -= drained;
    }
    const owner = { ownerId: p.id, ownerTeam: p.team };

    // Laser / cannon firing with energy pool + 100% overheat lockout
    if (w.cannonOverheated) {
      w.cannonEnergy = Math.min(1, w.cannonEnergy + CANNON_OVERHEAT_RECHARGE_RATE * dt);
      if (w.cannonEnergy >= 1) {
        w.cannonEnergy = 1;
        w.cannonOverheated = false;
      }
    } else if (intent.fireCannon && w.cannonCooldown <= 0 && w.cannonEnergy > 0) {
      w.cannonCooldown = CANNON_COOLDOWN * mods.cannonCooldownMul;
      w.cannonEnergy = Math.max(0, w.cannonEnergy - CANNON_ENERGY_COST);
      if (w.cannonEnergy <= 0.001) {
        w.cannonEnergy = 0;
        w.cannonOverheated = true;
      }
      this.projectiles.fire(state, mods.spreadShot, p.id, p.team, {
        mechShoulders: p.character === 'mech-trooper',
      });
      this.events.push({ type: 'cannonFired', ownerId: p.id });
    } else if (!intent.fireCannon) {
      w.cannonEnergy = Math.min(1, w.cannonEnergy + CANNON_RECHARGE_RATE * dt);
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
      w.rearMissileCooldown = 1.2;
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
      const outcome = this.missiles.triggerEvasionDetailed(
        state.position,
        state.velocity,
        mods.evadeWindowBonus + p.lagCompensation,
        p.id
      );
      const result =
        outcome.count > 0
          ? isPerfectTti(outcome.minTti)
            ? 'perfect'
            : 'evaded'
          : p.incoming.count > 0
            ? 'early'
            : 'none';
      this.events.push({ type: 'evade', playerId: p.id, result, count: outcome.count });
      if (result === 'perfect') {
        const room = Math.max(0, mods.maxHealth - state.health - p.perfectHealPending);
        const amount = Math.min(PERFECT_HEAL_AMOUNT, room);
        if (amount > 0) {
          p.perfectHealPending += amount;
          this.events.push({
            type: 'perfectHeal',
            playerId: p.id,
            amount,
            position: { ...state.position },
          });
        }
      }
    }

    this.stepLockOn(p, intent, dt);
  }

  private stepWingmen(dt: number): void {
    for (const player of this.players.values()) {
      syncWingmen(player.wingmen, player.progression.modifiers.wingmanCount, player.state.position, player.state.yaw, this.time);
      if (player.wingmen.length === 0 || player.phase !== 'alive') continue;

      const combatActive =
        !this.levelDirector ||
        this.levelDirector.phase === 'combat' ||
        this.levelDirector.phase === 'boss';
      const enemies = this.mode.enemiesEnabled ? this.enemies.getEnemies() : [];
      const preferredTargetId =
        player.weapons.lockTargetKind === 'enemy' ? player.weapons.lockTargetId : NO_ID;

      for (let index = 0; index < player.wingmen.length; index++) {
        const drone = player.wingmen[index];
        const target = stepWingmanDrone(
          drone,
          index,
          {
            ownerPosition: player.state.position,
            ownerYaw: player.state.yaw,
            time: this.time,
            enemies,
            preferredTargetId,
            groundHeightAt: (x, y) => this.terrain.getGroundHeightAt(x, y),
          },
          dt
        );

        drone.shotTimer = Math.max(0, drone.shotTimer - dt);
        drone.interceptTimer = Math.max(0, drone.interceptTimer - dt);
        if (drone.interceptTimer <= 0) {
          const pos = this.missiles.interceptNearestIncoming(player.id, drone.position, WINGMAN_INTERCEPT_RANGE);
          if (pos) this.events.push({ type: 'wingmanShot', from: { ...drone.position }, to: pos });
          drone.interceptTimer = WINGMAN_INTERCEPT_COOLDOWN;
        }

        if (!target || drone.shotTimer > 0 || !this.mode.enemiesEnabled || !combatActive) continue;
        const dx = target.position.x - drone.position.x;
        const dy = target.position.y - drone.position.y;
        const dz = target.position.z - drone.position.z;
        if (dx * dx + dy * dy + dz * dz > WINGMAN_WEAPON_RANGE ** 2) continue;

        const enemy = this.enemies.getEnemyById(target.id);
        if (!enemy?.alive) continue;
        if (enemy.isBoss && this.isBossShielded()) {
          this.events.push({ type: 'wingmanShot', from: { ...drone.position }, to: { ...enemy.position } });
          drone.shotTimer = WINGMAN_SHOT_COOLDOWN;
          continue;
        }
        const destroyed = this.enemies.damageEnemy(enemy.id, WINGMAN_DAMAGE, 'cannon');
        this.events.push({ type: 'wingmanShot', from: { ...drone.position }, to: { ...enemy.position } });
        if (destroyed) this.onEnemyKilled({ ...enemy.position }, enemy.id, player.id);
        drone.shotTimer = WINGMAN_SHOT_COOLDOWN;
      }
    }
  }

  private stepLockOn(p: PlayerSim, intent: InputIntent, dt: number): void {
    if (p.character === 'mech-trooper') {
      this.stepMechLockOn(p, dt);
      this.stepMechArms(p, intent, dt);
      return;
    }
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
      w.lockTimer = Math.min(lockDuration, w.lockTimer + dt);
      if (w.lockTimer >= lockDuration && intent.fireMissile) {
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
        w.missileCooldown = 2.8;
      }
    } else if (candidate) {
      w.lockTargetId = candidate.id;
      w.lockTargetKind = candidate.kind;
      w.lockTimer = Math.min(lockDuration, dt);
    } else {
      p.resetLock();
    }
  }

  /** Mech dual marking: two sticky slots filling in parallel from cone candidates. */
  private stepMechLockOn(p: PlayerSim, dt: number): void {
    const w = p.weapons;
    const mods = p.progression.modifiers;
    const lockDuration = 1.0 * mods.lockTimeMul;
    const candidates = findLockCandidates(p.state.position, p.state.yaw, p.state.pitch, this.collectLockTargets(p));
    interface Slot {
      id: EntityId;
      kind: LockTargetKind;
      timer: number;
    }
    const slots: Slot[] = [
      { id: w.lockTargetId, kind: w.lockTargetKind, timer: w.lockTimer },
      { id: w.lock2TargetId, kind: w.lock2TargetKind, timer: w.lock2Timer },
    ];
    const used = new Set<string>();
    for (const slot of slots) {
      if (slot.id < 0) continue;
      const hit = candidates.find((c) => c.id === slot.id && c.kind === slot.kind);
      if (hit) {
        slot.timer = Math.min(lockDuration, slot.timer + dt);
        used.add(`${slot.kind}:${slot.id}`);
      } else {
        slot.id = -1;
        slot.timer = 0;
      }
    }
    for (const slot of slots) {
      if (slot.id >= 0) continue;
      const c = candidates.find((cand) => !used.has(`${cand.kind}:${cand.id}`));
      if (c) {
        slot.id = c.id;
        slot.kind = c.kind;
        slot.timer = Math.min(lockDuration, dt);
        used.add(`${c.kind}:${c.id}`);
      }
    }
    w.lockTargetId = slots[0].id;
    w.lockTargetKind = slots[0].kind;
    w.lockTimer = slots[0].timer;
    w.lock2TargetId = slots[1].id;
    w.lock2TargetKind = slots[1].kind;
    w.lock2Timer = slots[1].timer;
  }

  /**
   * Mech missile hands: assign free hands to fully marked targets, aim each arm
   * with two-link IK, and launch from the hand when aim completes. Boost slows
   * the aim; a barrel roll freezes it (and blocks launching) until it ends.
   */
  private stepMechArms(p: PlayerSim, intent: InputIntent, dt: number): void {
    const w = p.weapons;
    const arms = w.mechArms;
    const sides: MechArmSide[] = ['left', 'right'];
    const signOf = (side: MechArmSide): -1 | 1 => (side === 'left' ? -1 : 1);
    for (const side of sides) arms[side].cooldown = Math.max(0, arms[side].cooldown - dt);

    const targetsByKey = new Map<string, LockTarget>();
    for (const t of this.collectLockTargets(p)) targetsByKey.set(mechTargetKey(t), t);

    const cancelAim = (side: MechArmSide): void => {
      arms[side].aimTimer = 0;
      arms[side].targetId = -1;
    };
    // fireMissile is an edge intent (one tick per F press, like the pilot's
    // instant launch), NOT held. So the edge starts an aim and the aim then
    // runs to completion on its own; cancelling when the intent goes false
    // would reset the aim every tick and the missile would never launch.

    const relOf = (t: LockTarget) => ({
      x: t.position.x - p.state.position.x,
      y: t.position.y - p.state.position.y,
      z: t.position.z - p.state.position.z,
    });

    // Cancel aims whose target died, left range, or went behind the mech.
    for (const side of sides) {
      const arm = arms[side];
      if (arm.targetId < 0) continue;
      const t = targetsByKey.get(`${arm.targetKind}:${arm.targetId}`);
      if (!t) {
        cancelAim(side);
        continue;
      }
      const rel = relOf(t);
      if (Math.hypot(rel.x, rel.y, rel.z) > 1150) {
        cancelAim(side);
        continue;
      }
      const body = worldVecToBody(rel, p.state.yaw, p.state.pitch, p.state.roll);
      if (body.f < -0.2) cancelAim(side);
    }

    // Assignment for idle hands on the F-press edge, when a slot is marked.
    const lockDuration = 1.0 * p.progression.modifiers.lockTimeMul;
    const marked: { id: EntityId; kind: LockTargetKind; pos: Vector3 }[] = [];
    for (const slot of [
      { id: w.lockTargetId, kind: w.lockTargetKind, timer: w.lockTimer },
      { id: w.lock2TargetId, kind: w.lock2TargetKind, timer: w.lock2Timer },
    ]) {
      if (slot.id < 0 || slot.timer < lockDuration) continue;
      const t = targetsByKey.get(`${slot.kind}:${slot.id}`);
      if (t) marked.push({ id: slot.id, kind: slot.kind, pos: t.position });
    }
    if (intent.fireMissile && marked.length > 0) {
      const hands = sides.map((side) => {
        const sign = signOf(side);
        const shoulderOff = bodyVecToWorld(
          { x: sign * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z },
          p.state.yaw,
          p.state.pitch,
          p.state.roll
        );
        const shoulderWorld = {
          x: p.state.position.x + shoulderOff.x,
          y: p.state.position.y + shoulderOff.y,
          z: p.state.position.z + shoulderOff.z,
        };
        const arm = arms[side];
        return {
          side,
          available: arm.cooldown <= 0 && arm.aimTimer <= 0 && arm.targetId < 0,
          aimingKey: arm.targetId >= 0 ? `${arm.targetKind}:${arm.targetId}` : null,
          costs: marked.map((m) => Math.hypot(m.pos.x - shoulderWorld.x, m.pos.y - shoulderWorld.y, m.pos.z - shoulderWorld.z)),
        };
      });
      const assignment = assignMechArmTargets(
        marked.map((m) => ({ id: m.id, kind: m.kind })),
        hands
      );
      for (const [side, idx] of assignment) {
        arms[side].targetId = marked[idx].id;
        arms[side].targetKind = marked[idx].kind;
      }
    }

    // Aim progress, IK solve, and launch from the hand.
    const rolling = p.state.barrelRollTimer > 0;
    for (const side of sides) {
      const arm = arms[side];
      if (arm.targetId < 0) continue;
      const t = targetsByKey.get(`${arm.targetKind}:${arm.targetId}`);
      if (!t) {
        cancelAim(side);
        continue;
      }
      const sign = signOf(side);
      const shoulder: LimbVec = { x: sign * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
      const targetBody = worldVecToBody(relOf(t), p.state.yaw, p.state.pitch, p.state.roll);
      const joints = solveArmAim(shoulder, targetBody, sign);
      arm.joints = joints;
      if (!rolling) {
        const rate = p.state.isBoosting ? 1 / MECH_BOOST_AIM_SLOWDOWN : 1;
        arm.aimTimer += dt * rate;
      }
      if (!rolling && arm.aimTimer >= MECH_AIM_TIME) {
        const handBody = armChain(shoulder, sign, joints.pitch, joints.abduct, joints.elbow).hand;
        const handOff = bodyVecToWorld(handBody, p.state.yaw, p.state.pitch, p.state.roll);
        // FK returns voxels; mech hull is 0.5 world units per voxel, so the
        // missile must leave from the rendered fist, not 2x farther out.
        const VOX = 0.5;
        const handWorld = {
          x: p.state.position.x + handOff.x * VOX,
          y: p.state.position.y + handOff.y * VOX,
          z: p.state.position.z + handOff.z * VOX,
        };
        const dx = t.position.x - handWorld.x;
        const dy = t.position.y - handWorld.y;
        const dz = t.position.z - handWorld.z;
        this.missiles.launchPlayerMissile(
          handWorld,
          Math.atan2(dx, dy),
          Math.atan2(dz, Math.max(1, Math.hypot(dx, dy))),
          arm.targetId,
          p.state.speed,
          { ownerId: p.id, ownerTeam: p.team, targetKind: arm.targetKind, fromHand: true }
        );
        this.events.push({ type: 'missileLaunched', ownerId: p.id, enemy: false, position: { ...handWorld } });
        arm.cooldown = MECH_HAND_COOLDOWN;
        cancelAim(side);
      }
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
      const hitR = ENEMY_CANNON_HIT_RADIUS * (e.hitScaleMul ?? e.renderScaleMul ?? 1);
      const hitRadiusSq = hitR * hitR;
      for (const b of bolts) {
        if (!b.active || b.ownerTeam < 0) continue;
        const dx = b.position.x - e.position.x;
        const dy = b.position.y - e.position.y;
        const dz = b.position.z - e.position.z;
        if (dx * dx + dy * dy + dz * dz <= hitRadiusSq) {
          b.active = false;
          if (e.isBoss && this.isBossShielded()) {
            this.events.push({ type: 'spark', position: { ...b.position }, count: 4 });
            continue;
          }
          const destroyed = this.enemies.damageEnemy(e.id, ENEMY_CANNON_DAMAGE, 'cannon');
          if (destroyed) {
            this.onEnemyKilled({ ...e.position }, e.id, b.ownerId);
            break;
          } else {
            if (e.isBoss) this.boss.onDamaged(e.health ?? 0);
            this.events.push({ type: 'spark', position: { ...b.position }, count: 6 });
          }
        }
      }
    }
  }

  isBossShielded(): boolean {
    const boss = this.boss.getState();
    const enemy = boss ? this.enemies.getEnemyById(boss.enemyId) : undefined;
    return this.boss.isInvulnerable() || Boolean(enemy?.protectedByEscort);
  }

  private refreshBossEscortShield(): void {
    const boss = this.boss.getState();
    if (!boss || boss.id !== 'carrier') return;
    const bossEnemy = this.enemies.getEnemyById(boss.enemyId);
    if (!bossEnemy) return;
    bossEnemy.protectedByEscort = this.enemies.getEnemies().some((e) => e.alive && e.bossEscort);
  }

  private resolveCannonHitsOnPlayers(): void {
    const bolts = this.projectiles.getActiveProjectiles();
    for (const target of this.players.values()) {
      if (target.phase !== 'alive') continue;
      for (const b of bolts) {
        if (!b.active) continue;
        const isEnemyBolt = b.ownerTeam < 0;
        if (!isEnemyBolt) {
          if (this.mode.cannonDamage <= 0 || (!this.mode.playersHostile && !this.mode.friendlyFire)) continue;
          if (b.ownerId === target.id) continue;
          if (b.ownerTeam === target.team && !this.mode.friendlyFire) continue;
        }
        const dx = b.position.x - target.state.position.x;
        const dy = b.position.y - target.state.position.y;
        const dz = b.position.z - target.state.position.z;
        if (dx * dx + dy * dy + dz * dz <= PLAYER_CANNON_HIT_RADIUS_SQ) {
          b.active = false;
          this.damagePlayer(
            target,
            isEnemyBolt ? 4 : this.mode.cannonDamage,
            b.ownerId,
            { ...b.position },
            'cannon'
          );
          if (target.phase !== 'alive') break;
        }
      }
    }
  }

  private damagePlayer(target: PlayerSim, damage: number, attackerId: PlayerId, pos: Vector3, weapon: 'cannon' | 'missile'): void {
    if (target.phase !== 'alive' || target.invulnerabilityTimer > 0) return;
    const armorReduction = target.progression.modifiers.reactiveArmorReduction;
    if (armorReduction > 0) {
      damage *= 1 - armorReduction;
      this.events.push({ type: 'reactiveArmor', position: { ...target.state.position } });
    }
    const fatal = target.state.health <= damage;
    this.events.push({
      type: 'playerHit',
      playerId: target.id,
      attackerId,
      damage,
      position: { ...pos },
      fatal,
      weapon,
    });
    if (!fatal) {
      target.state.health = Math.max(0, target.state.health - damage);
      target.regen.onDamage(target.progression.modifiers.regenDelay);
      this.events.push({ type: 'explosion', position: { ...target.state.position }, size: 18 });
      return;
    }
    const attacker = this.players.get(attackerId);
    if (attacker && attacker.id !== target.id && (this.mode.friendlyFire || attacker.team !== target.team)) {
      attacker.score += 1;
    }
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
    this.refreshBossEscortShield();

    const killer = this.players.get(killerId);
    if (!killer) return;
    killer.score += 1;
    if (this.levelDirector) {
      if (e?.isBoss) {
        this.boss.clear();
        this.coopGameOver = false;
    this.enemies.clearAllEnemies();
        this.missiles.clearAllIncomingEnemyMissiles(killer.id);
        this.lasers.clearAll();
        const { runComplete } = this.levelDirector.onBossDefeated();
        this.events.push({ type: 'explosion', position: { ...pos }, size: 46 });
        if (runComplete) {
          const totalDeaths = [...this.players.values()].reduce((sum, pl) => sum + pl.deaths, 0);
          this.events.push({
            type: 'runComplete',
            level: this.levelDirector.level,
            kills: this.levelDirector.totalKills,
            elapsedSec: this.levelDirector.elapsedSec,
            deaths: totalDeaths,
          });
        }
        this.events.push({
          type: 'levelPhase',
          phase: this.levelDirector.phase,
          level: this.levelDirector.level,
          levelName: this.levelDirector.levelDef.name,
          missionLabel: this.levelDirector.getMissionProgress().label,
        });
        return;
      }
      const { cleared, clearRemainingEnemies } = this.levelDirector.onEnemyKilled(e?.kind);
      if (clearRemainingEnemies) {
        this.coopGameOver = false;
    this.enemies.clearAllEnemies();
      }
      if (cleared) {
        this.missiles.clearAllIncomingEnemyMissiles(killer.id);
        this.lasers.clearAll();
        this.events.push({
          type: 'levelPhase',
          phase: this.levelDirector.phase,
          level: this.levelDirector.level,
          levelName: this.levelDirector.levelDef.name,
          missionLabel: this.levelDirector.getMissionProgress().label,
        });
      }
      return;
    }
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
    if (this.mode.kind === 'pvp') {
      p.deaths += 1;
      p.respawnTimer = 3;
      p.invulnerabilityTimer = 0;
      p.resetLock();
      this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
      this.events.push({ type: 'playerCrashed', playerId: p.id, position: { ...state.position }, yaw: state.yaw, byAttacker: attackerId });
      this.events.push({ type: 'spark', position: { x: state.position.x, y: state.position.y, z: state.position.z + 6 }, count: 16 });
      return;
    }
    if (this.levelDirector) {
      if (this.mode.noGameOver) {
        p.deaths += 1;
        this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
        const groundZ = this.terrain.getGroundHeightAt(state.position.x, state.position.y);
        if (state.position.z > groundZ + 4) {
          this.wrecks.spawn(state.position, state.velocity, state.yaw, state.pitch, state.roll, false, p.character);
        }
        this.events.push({
          type: 'playerCrashed',
          playerId: p.id,
          position: { ...state.position },
          yaw: state.yaw,
          byAttacker: attackerId,
        });
        p.weapons.cannonEnergy = 1;
        p.weapons.cannonOverheated = false;
        p.regen.reset();
        p.resetLock();
        p.ejection.start(state.position, state.yaw, { character: p.character });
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
        return;
      }
      this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
      this.events.push({
        type: 'playerCrashed',
        playerId: p.id,
        position: { ...state.position },
        yaw: state.yaw,
        byAttacker: attackerId,
      });
      this.events.push({
        type: 'spark',
        position: { x: state.position.x, y: state.position.y, z: state.position.z + 6 },
        count: 16,
      });
      p.resetLock();
      this.lasers.clearAll();
      this.boss.clear();
      this.levelDirector.triggerGameOver();
      const totalDeaths = [...this.players.values()].reduce((sum, pl) => sum + pl.deaths, 0);
      this.events.push({
        type: 'gameOver',
        level: this.levelDirector.level,
        kills: this.levelDirector.totalKills,
        elapsedSec: this.levelDirector.elapsedSec,
        deaths: totalDeaths,
      });
      return;
    }
    if (this.mode.kind === 'coop') {
      p.deaths += 1;
      this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
      const groundZ = this.terrain.getGroundHeightAt(state.position.x, state.position.y);
      if (state.position.z > groundZ + 4) {
        this.wrecks.spawn(state.position, state.velocity, state.yaw, state.pitch, state.roll, false, p.character);
      }
      this.events.push({
        type: 'playerCrashed',
        playerId: p.id,
        position: { ...state.position },
        yaw: state.yaw,
        byAttacker: attackerId,
      });
      p.weapons.cannonEnergy = 1;
      p.weapons.cannonOverheated = false;
      p.regen.reset();
      p.ejection.start(state.position, state.yaw, { totalDuration: 3.0, heightMul: 1.65, character: p.character });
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

      const anyAlive = [...this.players.values()].some((other) => other.phase === 'alive');
      if (this.players.size >= 2 && !anyAlive) {
        this.coopGameOver = true;
        this.enemies.clearAllEnemies();
        this.lasers.clearAll();
        this.boss.clear();
        const totalKills = [...this.players.values()].reduce((sum, pl) => sum + pl.score, 0);
        const totalDeaths = [...this.players.values()].reduce((sum, pl) => sum + pl.deaths, 0);
        this.events.push({
          type: 'gameOver',
          level: p.progression.level,
          kills: totalKills,
          elapsedSec: this.time,
          deaths: totalDeaths,
        });
      }
      return;
    }
    p.score = 0;
    p.progression.resetRun();
    p.pendingBuffs = null;
    this.refreshEnemyLevel();
    p.cooldowns.emp = 0;
    p.cooldowns.repair = 0;

    this.events.push({ type: 'explosion', position: { ...state.position }, size: 34 });
    const groundZ = this.terrain.getGroundHeightAt(state.position.x, state.position.y);
    if (state.position.z > groundZ + 4) {
      this.wrecks.spawn(state.position, state.velocity, state.yaw, state.pitch, state.roll, false, p.character);
    }
    this.events.push({
      type: 'playerCrashed',
      playerId: p.id,
      position: { ...state.position },
      yaw: state.yaw,
      byAttacker: attackerId,
    });

    p.weapons.cannonEnergy = 1;
    p.weapons.cannonOverheated = false;
    p.ejection.start(state.position, state.yaw, { character: p.character });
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

  /** Retries a finished single-player run by launching the pilot ejection & rescue sequence. */
  retryRun(playerId: PlayerId): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.score = 0;
    p.deaths = 0;
    p.progression.resetRun();
    p.pendingBuffs = null;
    p.cooldowns.emp = 0;
    p.cooldowns.repair = 0;
    p.cooldowns.evade = 0;
    p.weapons.cannonEnergy = 1;
    p.weapons.cannonOverheated = false;
    p.regen.reset();
    p.resetLock();

    this.coopGameOver = false;
    this.enemies.clearAllEnemies();
    this.enemies.setLevelScale(1);
    this.missiles.clearAllIncomingEnemyMissiles(p.id);
    this.lasers.clearAll();
    this.boss.clear();
    this.levelDirector?.startLevel(1);

    p.ejection.start(p.state.position, p.state.yaw, { character: p.character });
    this.events.push({
      type: 'ejectionStarted',
      playerId: p.id,
      position: { ...p.state.position },
      yaw: p.state.yaw,
    });
  }

  /** Debug helper: clears current combat and opens the buff pick offer for the current level. */
  debugSkipLevel(playerId: PlayerId): {
    level: number;
    cards: [BuffDefinition, BuffDefinition, BuffDefinition];
  } | null {
    const p = this.players.get(playerId);
    if (!p || !this.levelDirector) return null;
    this.enemies.clearAllEnemies();
    this.missiles.clearAllIncomingEnemyMissiles(p.id);
    this.lasers.clearAll();
    this.boss.clear();
    this.levelDirector.phase = 'buff_pick';
    this.levelDirector.phaseTimer = 0;
    const cards = p.progression.drawThreeBuffs(
      this.seed + p.score + this.levelDirector.level * 31
    );
    p.pendingBuffs = cards;
    return { level: this.levelDirector.level, cards };
  }

  /** Debug/test helper: start the rescue sequence without a crash (no score or progress loss). */
  forceEjection(playerId: PlayerId): void {
    const p = this.players.get(playerId);
    if (!p || p.ejection.isActive()) return;
    p.ejection.start(p.state.position, p.state.yaw, { character: p.character });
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
    if (this.levelDirector) {
      this.levelDirector.onBuffChosen();
      this.enemies.setLevelScale(this.levelDirector.level);
      this.events.push({
        type: 'levelPhase',
        phase: this.levelDirector.phase,
        level: this.levelDirector.level,
        levelName: this.levelDirector.levelDef.name,
        missionLabel: this.levelDirector.getMissionProgress().label,
      });
      return true;
    }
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

  /** Configures enemy count and firing permission for guided Practice steps. */
  configurePracticeEnemies(count: number, canFire: boolean, nearPos: Vector3, playerId: PlayerId): void {
    this.enemiesCanFire = canFire;
    if (count <= 0) {
      this.coopGameOver = false;
    this.enemies.clearAllEnemies();
      this.missiles.clearAllIncomingEnemyMissiles(playerId);
      return;
    }
    this.enemies.setTargetCount(count, nearPos);
    if (!canFire) {
      this.missiles.clearAllIncomingEnemyMissiles(playerId);
    }
  }

  /** Launches a practice incoming missile toward the player when practicing Barrel Roll Evade. */
  triggerPracticeIncomingMissile(playerId: PlayerId): void {
    const p = this.players.get(playerId);
    if (!p || p.phase !== 'alive') return;
    if (this.missiles.getActiveEnemyMissileCount(playerId) > 0) return;

    const enemies = this.enemies.getEnemies();
    const shooter = enemies.find((e) => e.alive);
    const sinY = Math.sin(p.state.yaw);
    const cosY = Math.cos(p.state.yaw);
    const origin = shooter
      ? { ...shooter.position }
      : {
          x: p.state.position.x - sinY * 520,
          y: p.state.position.y - cosY * 520,
          z: p.state.position.z + 15,
        };
    this.missiles.launchEnemyTwinSalvo(origin, p.state.position, playerId);
    this.events.push({
      type: 'missileLaunched',
      ownerId: NO_ID,
      enemy: true,
      position: origin,
    });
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
