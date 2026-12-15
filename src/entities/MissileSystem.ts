import { projectPoint } from '../engine/Projection';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { clamp, lerp } from '../utils/MathUtils';
import { NO_ID, type EntityId, type PlayerId } from '../sim/ids';
import type { EnemyAircraft } from './EnemyManager';

export type MissileOwner = 'player' | 'enemy';
export type MissileTargetKind = 'none' | 'enemy' | 'player';

/** A player as seen by missile guidance and hit detection. */
export interface MissileTargetPlayer {
  id: PlayerId;
  position: Vector3;
  velocity: Vector3;
  /** Aircraft roll (radians), so a pass can be graded against the knife-edge moment. */
  roll?: number;
}

export interface MissileUpdateContext {
  players: readonly MissileTargetPlayer[];
  enemies: readonly EnemyAircraft[];
  getGroundHeight: (x: number, y: number) => number;
  onEnemyHit: (enemyId: EntityId, pos: Vector3, ownerId: PlayerId) => void;
  onPlayerHit: (playerId: PlayerId, ownerId: PlayerId, pos: Vector3) => void;
}

export interface MissileOwnerInfo {
  ownerId: PlayerId;
  ownerTeam: number;
}

export interface MissileEvent {
  type: 'dodge' | 'detonate' | 'pass' | 'graze';
  position: Vector3;
  /** Present on 'detonate' when a friendly missile intercepted this one mid-air. */
  intercept?: boolean;
  /** Present on 'pass': the player the evaded missile just streaked past. */
  playerId?: PlayerId;
  /** Present on 'pass': which side of the aircraft the missile passed (+1 right, -1 left). */
  side?: number;
  /** Present on 'pass': closest distance (world units) to the aircraft during the flypast. */
  clearance?: number;
  /** Present on 'pass': aircraft roll (radians) at the moment of passing. */
  roll?: number;
}

export interface EvasionOutcome {
  count: number;
  /** TTI of the most urgent missile at the moment evade was pressed (Infinity if none dodged). */
  minTti: number;
}

/**
 * Perfect band: press evade with this much time-to-impact left (seconds).
 * Tuned so the dodged missiles reach the aircraft's plane as the barrel roll
 * passes its second knife-edge attitude (~270°): travel time from press to
 * crossing is roughly TTI + HIT_RADIUS/closing, i.e. ~0.49s into the 0.65s roll.
 */
export const PERFECT_TTI_MIN = 0.3;
export const PERFECT_TTI_MAX = 0.42;

/** Closest pass distance (world units) that still counts as a graze near-miss. */
export const GRAZE_MAX_CLEARANCE = 70;
/** Stagger between successive EMP-cleared missile detonations (seconds). */
export const EMP_STAGGER_SEC = 0.08;

/** True when an evade pressed at `tti` seconds-to-impact earns the perfect grade. */
export function isPerfectTti(tti: number): boolean {
  return tti >= PERFECT_TTI_MIN && tti <= PERFECT_TTI_MAX;
}

/**
 * Lateral distance (world units) an evaded missile aims to pass from the aircraft.
 * Sized for the knife-edge moment: narrow enough to read as "between the missiles",
 * wider than the thin profile of a banked-90 aircraft.
 */
export const EVADED_PASS_OFFSET = 32;

export interface IncomingMissileStatus {
  count: number;
  /** Distance of the closest incoming missile (world units). */
  minDistance: number;
  /** Time-to-impact (seconds) of the most urgent incoming missile, from real closing speed. */
  minTti: number;
  /** True once the most urgent missile is inside the evade window. */
  inEvadeWindow: boolean;
  /** True while the timing ring should be on screen (TTI <= RING_SHOW_TTI). */
  ringVisible: boolean;
  /** 0 = ring at full size, 1 = ring exactly on the target ring (window open). Never exceeds 1. */
  ringProgress: number;
}

/**
 * Narrow QTE evade window: only succeeds when the missile is visible on screen
 * and very close (~0.48s before impact). Pressing earlier triggers TOO EARLY.
 */
export const EVADE_TTI_MAX = 0.48;
/** The timing ring appears at this TTI and converges to the target ring at EVADE_TTI_MAX. */
export const RING_SHOW_TTI = 1.9;

export const EMPTY_INCOMING_STATUS: IncomingMissileStatus = {
  count: 0,
  minDistance: Infinity,
  minTti: Infinity,
  inEvadeWindow: false,
  ringVisible: false,
  ringProgress: 0,
};

export interface MissileState {
  owner: MissileOwner;
  position: Vector3;
  velocity: Vector3;
  speed: number;
  cruiseSpeed: number;
  launchSpeed: number;
  rampTime: number;
  turnRate: number;
  age: number;
  life: number;
  evaded: boolean;
  targetId: EntityId;
  targetKind: MissileTargetKind;
  ownerId: PlayerId;
  ownerTeam: number;
  lateralOffset: number;
}

const MAX_MISSILES = 24;
const HIT_RADIUS = 24;
const PLAYER_HIT_RADIUS = 32;
const MISSILE_LENGTH = 26;

const TRAIL_POINTS = 28;
const TRAIL_STRIDE = 5; // x, y, z, age, seed
const TRAIL_INTERVAL = 0.022;
const TRAIL_LIFE = 0.95;

interface Missile {
  active: boolean; // slot in use (flight or trail still fading)
  alive: boolean; // still flying
  owner: MissileOwner;
  position: Vector3;
  velocity: Vector3;
  speed: number;
  cruiseSpeed: number;
  launchSpeed: number;
  rampTime: number;
  turnRate: number;
  age: number;
  life: number;
  evaded: boolean;
  targetId: EntityId;
  targetKind: MissileTargetKind;
  ownerId: PlayerId;
  ownerTeam: number;
  lateralOffset: number;
  trail: Float32Array;
  trailHead: number;
  trailCount: number;
  trailTimer: number;
  trailSeed: number;
  /** Closest distance to the target player seen while evaded (for pass grading). */
  closestDistance: number;
  /** True once this missile's flypast has been reported. */
  passReported: boolean;
  /** True once a graze (unguided near-miss) has been reported for this missile. */
  grazeReported: boolean;
  /** EMP detonation fuse in seconds; negative = not fused. */
  fuseTimer: number;
}

interface SpawnParams {
  owner: MissileOwner;
  position: Vector3;
  direction: Vector3;
  launchSpeed: number;
  cruiseSpeed: number;
  rampTime: number;
  turnRate: number;
  life: number;
  targetId: EntityId;
  targetKind?: MissileTargetKind;
  ownerId?: PlayerId;
  ownerTeam?: number;
  lateralOffset: number;
}

/** True while a missile is homing on `playerId` (or on any player when omitted, enemy-owned only) and can still be dodged. */
function isIncoming(m: Missile, playerId?: PlayerId): boolean {
  if (!m.alive || m.evaded || m.targetKind !== 'player') return false;
  return playerId === undefined ? m.owner === 'enemy' : m.targetId === playerId;
}

/** Seconds until a missile reaches the player, using the real closing speed along the line of sight. */
function timeToImpact(m: Missile, playerPos: Vector3, playerVel: Vector3): number {
  const rx = m.position.x - playerPos.x;
  const ry = m.position.y - playerPos.y;
  const rz = m.position.z - playerPos.z;
  const dist = Math.hypot(rx, ry, rz) || 1;
  const vx = m.velocity.x - playerVel.x;
  const vy = m.velocity.y - playerVel.y;
  const vz = m.velocity.z - playerVel.z;
  const closing = -(rx * vx + ry * vy + rz * vz) / dist;
  if (closing <= 1) return Infinity;
  return Math.max(0, (dist - HIT_RADIUS) / closing);
}

function enemyVelocity(e: EnemyAircraft): Vector3 {
  const cp = Math.cos(e.pitch);
  return {
    x: Math.sin(e.yaw) * cp * e.speed,
    y: Math.cos(e.yaw) * cp * e.speed,
    z: Math.sin(e.pitch) * e.speed,
  };
}

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export class MissileSystem {
  private trailSeedCounter = 1;
  private readonly pool: Missile[] = [];
  private events: MissileEvent[] = [];
  private pylonSide = 1;

  constructor() {
    for (let i = 0; i < MAX_MISSILES; i++) {
      this.pool.push({
        active: false,
        alive: false,
        owner: 'player',
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        speed: 0,
        cruiseSpeed: 0,
        launchSpeed: 0,
        rampTime: 0.5,
        turnRate: 3,
        age: 0,
        life: 0,
        evaded: false,
        targetId: -1,
        targetKind: 'none',
        ownerId: NO_ID,
        ownerTeam: -1,
        lateralOffset: 0,
        trail: new Float32Array(TRAIL_POINTS * TRAIL_STRIDE),
        trailHead: 0,
        trailCount: 0,
        trailTimer: 0,
        trailSeed: 0,
        closestDistance: Infinity,
        passReported: false,
        grazeReported: false,
        fuseTimer: -1,
      });
    }
  }

  /** Flying missiles only. Smoke trails are cosmetic and are rebuilt locally. */
  exportState(): MissileState[] {
    return this.pool
      .filter((m) => m.alive)
      .map((m) => ({
        owner: m.owner,
        position: { ...m.position },
        velocity: { ...m.velocity },
        speed: m.speed,
        cruiseSpeed: m.cruiseSpeed,
        launchSpeed: m.launchSpeed,
        rampTime: m.rampTime,
        turnRate: m.turnRate,
        age: m.age,
        life: m.life,
        evaded: m.evaded,
        targetId: m.targetId,
        targetKind: m.targetKind,
        ownerId: m.ownerId,
        ownerTeam: m.ownerTeam,
        lateralOffset: m.lateralOffset,
      }));
  }

  importState(list: readonly MissileState[]): void {
    for (const m of this.pool) {
      m.active = false;
      m.alive = false;
      m.trailCount = 0;
      m.passReported = false;
      m.closestDistance = Infinity;
      m.grazeReported = false;
      m.fuseTimer = -1;
    }
    list.slice(0, this.pool.length).forEach((st, i) => {
      const m = this.pool[i];
      Object.assign(m, st, { active: true, alive: true });
      m.position = { ...st.position };
      m.velocity = { ...st.velocity };
      m.trailHead = 0;
      m.trailCount = 0;
      m.trailTimer = TRAIL_INTERVAL;
    });
  }

  /** Events (near-miss, detonation) produced since the last call, for particles/sound. */
  drainEvents(): MissileEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  launchPlayerMissile(
    origin: Vector3,
    yaw: number,
    pitch: number,
    targetId: EntityId,
    inheritSpeed = 160,
    opts: Partial<MissileOwnerInfo> & { targetKind?: MissileTargetKind; fromHand?: boolean } = {}
  ): void {
    // Alternate under-wing pylons; missile drops slightly, then ignites and curves onto the target.
    // Mech hand launches spawn exactly at the hand along the aim direction instead.
    this.pylonSide = -this.pylonSide;
    const launchPitch = opts.fromHand ? pitch : pitch - 0.16;
    const cp = Math.cos(launchPitch);
    this.spawn({
      owner: 'player',
      position: opts.fromHand
        ? { ...origin }
        : {
            x: origin.x + Math.cos(yaw) * this.pylonSide * 9 + Math.sin(yaw) * 8,
            y: origin.y - Math.sin(yaw) * this.pylonSide * 9 + Math.cos(yaw) * 8,
            z: origin.z - 5,
          },
      direction: {
        x: Math.sin(yaw) * cp,
        y: Math.cos(yaw) * cp,
        z: Math.sin(launchPitch),
      },
      launchSpeed: Math.max(120, inheritSpeed),
      cruiseSpeed: 330,
      rampTime: 0.5,
      turnRate: 4.2,
      life: 4.5,
      targetId,
      targetKind: opts.targetKind,
      ownerId: opts.ownerId,
      ownerTeam: opts.ownerTeam,
      lateralOffset: 0,
    });
  }

  /**
   * Fires an unguided rear counter-missile straight behind the aircraft.
   * Does not home on enemies (easy for flanking enemies to dodge),
   * while able to intercept incoming enemy missiles tailing the player.
   */
  launchPlayerRearMissile(
    origin: Vector3,
    yaw: number,
    pitch: number,
    opts: Partial<MissileOwnerInfo> = {}
  ): void {
    const backYaw = yaw + Math.PI;
    const cp = Math.cos(-pitch);
    const speed = 285;
    this.spawn({
      owner: 'player',
      position: {
        x: origin.x + Math.sin(backYaw) * 14,
        y: origin.y + Math.cos(backYaw) * 14,
        z: origin.z,
      },
      direction: {
        x: Math.sin(backYaw) * cp,
        y: Math.cos(backYaw) * cp,
        z: Math.sin(-pitch),
      },
      launchSpeed: speed,
      cruiseSpeed: speed,
      rampTime: 0.1,
      turnRate: 0,
      life: 2.6,
      targetId: -1,
      targetKind: 'none',
      ownerId: opts.ownerId,
      ownerTeam: opts.ownerTeam,
      lateralOffset: 0,
    });
  }

  /**
   * Launches one enemy homing missile offset to one flank of the aim line.
   * Defaults reproduce the legacy twin-salvo missile exactly.
   */
  launchEnemyMissile(
    origin: Vector3,
    targetPos: Vector3,
    targetPlayerId: PlayerId = 0,
    opts: { lateralOffset?: number; turnRate?: number; cruiseSpeed?: number } = {}
  ): void {
    const dx = targetPos.x - origin.x;
    const dy = targetPos.y - origin.y;
    const dz = targetPos.z - origin.z;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const fx = dx / dist;
    const fy = dy / dist;
    const fz = dz / dist;

    // Wing offset so the missile stays visibly separate from its salvo mates
    const lateral = opts.lateralOffset ?? 16;
    const lenXY = Math.hypot(fx, fy) || 1;
    const rx = fy / lenXY;
    const ry = -fx / lenXY;
    const side = lateral < 0 ? -1 : 1;

    this.spawn({
      owner: 'enemy',
      position: {
        x: origin.x + rx * side * Math.abs(lateral),
        y: origin.y + ry * side * Math.abs(lateral),
        z: origin.z - 2,
      },
      direction: { x: fx, y: fy, z: fz },
      launchSpeed: 130,
      cruiseSpeed: opts.cruiseSpeed ?? 235,
      rampTime: 0.55,
      turnRate: opts.turnRate ?? 2.6,
      life: 5.5,
      targetId: targetPlayerId,
      targetKind: 'player',
      lateralOffset: lateral,
    });
  }

  launchEnemyTwinSalvo(origin: Vector3, targetPos: Vector3, targetPlayerId: PlayerId = 0): void {
    for (const side of [-1, 1]) {
      this.launchEnemyMissile(origin, targetPos, targetPlayerId, { lateralOffset: side * 16 });
    }
  }

  private spawn(p: SpawnParams): void {
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (m.active) continue;
      const len = Math.hypot(p.direction.x, p.direction.y, p.direction.z) || 1;
      m.active = true;
      m.alive = true;
      m.owner = p.owner;
      m.position = { ...p.position };
      m.speed = p.launchSpeed;
      m.launchSpeed = p.launchSpeed;
      m.cruiseSpeed = p.cruiseSpeed;
      m.rampTime = p.rampTime;
      m.turnRate = p.turnRate;
      m.velocity = {
        x: (p.direction.x / len) * p.launchSpeed,
        y: (p.direction.y / len) * p.launchSpeed,
        z: (p.direction.z / len) * p.launchSpeed,
      };
      m.age = 0;
      m.life = p.life;
      m.evaded = false;
      m.targetId = p.targetId;
      m.targetKind = p.targetKind ?? (p.owner === 'enemy' ? 'player' : p.targetId >= 0 ? 'enemy' : 'none');
      m.ownerId = p.ownerId ?? NO_ID;
      m.ownerTeam = p.ownerTeam ?? (p.owner === 'enemy' ? -1 : 0);
      m.lateralOffset = p.lateralOffset;
      m.trailHead = 0;
      m.trailCount = 0;
      m.trailTimer = TRAIL_INTERVAL; // first puff right at the rail
      m.trailSeed = (this.trailSeedCounter = (this.trailSeedCounter * 7 + 13) % 1000);
      m.closestDistance = Infinity;
      m.passReported = false;
      m.grazeReported = false;
      m.fuseTimer = -1;
      return;
    }
  }

  /**
   * Dodges every incoming missile that is inside the evade window (TTI <= EVADE_TTI_MAX).
   * Dodged missiles lose guidance, veer off sideways and fly past the aircraft.
   * Returns how many were dodged (0 = pressed too early).
   */
  triggerEvasion(
    playerPos: Vector3,
    playerVel: Vector3,
    evadeBonus = 0,
    playerId?: PlayerId
  ): number {
    return this.triggerEvasionDetailed(playerPos, playerVel, evadeBonus, playerId).count;
  }

  /**
   * Like {@link triggerEvasion}, but also reports the TTI at press time so callers
   * can grade a perfect evade. Each dodged missile is aimed at a point beside the
   * aircraft (its salvo side), so a twin pair streaks past on opposite flanks of
   * the rolling airframe instead of converging through it.
   */
  triggerEvasionDetailed(
    playerPos: Vector3,
    playerVel: Vector3,
    evadeBonus = 0,
    playerId?: PlayerId
  ): EvasionOutcome {
    let evadedCount = 0;
    let minTti = Infinity;
    const maxTti = EVADE_TTI_MAX + evadeBonus;

    // Aircraft right vector (ahead is +Y at yaw 0, so right is +X): (vy, -vx).
    const velLen = Math.hypot(playerVel.x, playerVel.y);
    const rightX = velLen > 1 ? playerVel.y / velLen : 1;
    const rightY = velLen > 1 ? -playerVel.x / velLen : 0;

    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!isIncoming(m, playerId)) continue;
      const tti = timeToImpact(m, playerPos, playerVel);
      if (tti > maxTti) continue;
      if (tti < minTti) minTti = tti;

      m.evaded = true;
      // Keep evaded missile alive long enough to fly past and fall all the way to the ocean/ground.
      m.life = Math.max(m.life, 12.0);
      m.closestDistance = Infinity;
      m.passReported = false;

      const side = m.lateralOffset < 0 ? -1 : 1;
      // Aim at where the aircraft will be, offset to this missile's flank.
      const lead = clamp(tti, 0, 0.6);
      const aim = {
        x: playerPos.x + playerVel.x * lead + rightX * side * EVADED_PASS_OFFSET,
        y: playerPos.y + playerVel.y * lead + rightY * side * EVADED_PASS_OFFSET,
        z: playerPos.z,
      };
      const dx = aim.x - m.position.x;
      const dy = aim.y - m.position.y;
      const dz = aim.z - m.position.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      m.velocity.x = (dx / len) * m.speed;
      m.velocity.y = (dy / len) * m.speed;
      m.velocity.z = (dz / len) * m.speed;

      this.events.push({ type: 'dodge', position: { ...m.position } });
      evadedCount++;
    }
    return { count: evadedCount, minTti };
  }

  /**
   * Neutralizes all active incoming enemy missiles (used by [Q] EMP Flare).
   * Missiles lose guidance immediately (evaded, so they cannot hit) and then
   * detonate on a short staggered fuse instead of all at once.
   */
  clearAllIncomingEnemyMissiles(playerId?: PlayerId): number {
    let cleared = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!isIncoming(m, playerId)) continue;
      m.evaded = true;
      m.fuseTimer = cleared * EMP_STAGGER_SEC;
      m.velocity.x *= 0.4;
      m.velocity.y *= 0.4;
      m.velocity.z *= 0.4;
      m.life = Math.max(m.life, m.fuseTimer + 2);
      cleared++;
    }
    return cleared;
  }

  getIncomingStatus(
    playerPos: Vector3,
    playerVel: Vector3,
    evadeBonus = 0,
    playerId?: PlayerId
  ): IncomingMissileStatus {
    let count = 0;
    let minDistance = Infinity;
    let minTti = Infinity;
    const maxTti = EVADE_TTI_MAX + evadeBonus;

    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!isIncoming(m, playerId)) continue;
      count++;
      const dist = Math.hypot(
        m.position.x - playerPos.x,
        m.position.y - playerPos.y,
        m.position.z - playerPos.z
      );
      if (dist < minDistance) minDistance = dist;
      const tti = timeToImpact(m, playerPos, playerVel);
      if (tti < minTti) minTti = tti;
    }

    const ringVisible = count > 0 && minTti <= RING_SHOW_TTI;
    const ringProgress = ringVisible
      ? clamp((RING_SHOW_TTI - minTti) / Math.max(0.1, RING_SHOW_TTI - maxTti), 0, 1)
      : 0;

    return {
      count,
      minDistance,
      minTti,
      inEvadeWindow: count > 0 && minTti <= maxTti,
      ringVisible,
      ringProgress,
    };
  }

  getActiveEnemyMissileCount(targetPlayerId?: PlayerId): number {
    let count = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (
        m.alive &&
        m.owner === 'enemy' &&
        !m.evaded &&
        (targetPlayerId === undefined || m.targetId === targetPlayerId)
      ) {
        count++;
      }
    }
    return count;
  }

  getEnemyMissilePositions(): Vector3[] {
    const out: Vector3[] = [];
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (m.alive && m.owner === 'enemy' && !m.evaded) {
        out.push(m.position);
      }
    }
    return out;
  }

  interceptNearestIncoming(playerId: PlayerId, position: Vector3, range: number): Vector3 | null {
    let target: Missile | null = null;
    let bestDistanceSq = range * range;
    for (const missile of this.pool) {
      if (!isIncoming(missile, playerId)) continue;
      const dx = missile.position.x - position.x;
      const dy = missile.position.y - position.y;
      const dz = missile.position.z - position.z;
      const distanceSq = dx * dx + dy * dy + dz * dz;
      if (distanceSq < bestDistanceSq) {
        target = missile;
        bestDistanceSq = distanceSq;
      }
    }
    if (!target) return null;
    target.alive = false;
    target.active = false;
    target.trailCount = 0;
    return { ...target.position };
  }

  /** Single-player convenience wrapper (player id 0). Kept for tests and simple callers. */
  update(
    dt: number,
    playerPos: Vector3,
    enemies: readonly EnemyAircraft[],
    onEnemyHit: (enemyId: EntityId, pos: Vector3) => void,
    onPlayerHit: () => void,
    getGroundHeight: (x: number, y: number) => number = () => 0
  ): void {
    this.step(dt, {
      players: [{ id: 0, position: playerPos, velocity: { x: 0, y: 0, z: 0 } }],
      enemies,
      getGroundHeight,
      onEnemyHit: (id, pos) => onEnemyHit(id, pos),
      onPlayerHit: () => onPlayerHit(),
    });
  }

  step(dt: number, ctx: MissileUpdateContext): void {
    const { players, enemies, getGroundHeight } = ctx;
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!m.active) continue;

      this.ageTrail(m, dt);

      if (!m.alive) {
        if (m.trailCount === 0) m.active = false;
        continue;
      }

      m.age += dt;
      m.life -= dt;
      if (m.life <= 0) {
        this.events.push({ type: 'detonate', position: { ...m.position } });
        m.alive = false;
        continue;
      }

      // Motor ramp: slides off the rail, then accelerates to cruise speed.
      m.speed = lerp(m.launchSpeed, m.cruiseSpeed, smoothstep01(m.age / m.rampTime));

      if (m.fuseTimer >= 0) {
        m.fuseTimer -= dt;
        if (m.fuseTimer <= 0) {
          this.events.push({ type: 'detonate', position: { ...m.position } });
          m.alive = false;
          continue;
        }
      }

      if (m.targetKind !== 'player') {
        // Player-fired missile that hunts an enemy aircraft (or flies unguided).
        const target =
          m.targetId >= 0 ? enemies.find((en) => en.id === m.targetId) : undefined;
        if (target && target.alive && m.turnRate > 0) {
          // Lead pursuit: aim where the target will be, not where it is.
          const dist = Math.hypot(
            target.position.x - m.position.x,
            target.position.y - m.position.y,
            target.position.z - m.position.z
          );
          const tgo = Math.min(1.4, dist / Math.max(1, m.speed));
          const tv = enemyVelocity(target);
          this.steer(
            m,
            {
              x: target.position.x + tv.x * tgo,
              y: target.position.y + tv.y * tgo,
              z: target.position.z + tv.z * tgo,
            },
            m.turnRate,
            dt
          );
        } else {
          this.holdSpeed(m);
        }
        this.advance(m, dt);

        // Mid-air interception against hostile incoming missiles
        for (let j = 0; j < this.pool.length; j++) {
          const em = this.pool[j];
          if (em === m || !em.alive || em.evaded || em.targetKind !== 'player') continue;
          const hostile = em.owner === 'enemy' || em.ownerTeam !== m.ownerTeam;
          if (!hostile) continue;
          const mDist = Math.hypot(
            m.position.x - em.position.x,
            m.position.y - em.position.y,
            m.position.z - em.position.z
          );
          if (mDist <= 28) {
            m.alive = false;
            em.alive = false;
            this.events.push({ type: 'detonate', position: { ...m.position }, intercept: true });
            break;
          }
        }
        if (!m.alive) continue;

        if (m.targetId >= 0) {
          if (target && target.alive) {
            const dist = Math.hypot(
              m.position.x - target.position.x,
              m.position.y - target.position.y,
              m.position.z - target.position.z
            );
            if (dist <= PLAYER_HIT_RADIUS) {
              m.alive = false;
              ctx.onEnemyHit(m.targetId, { ...target.position }, m.ownerId);
            }
          }
        } else {
          for (let ei = 0; ei < enemies.length; ei++) {
            const e = enemies[ei];
            if (!e.alive) continue;
            const dist = Math.hypot(
              m.position.x - e.position.x,
              m.position.y - e.position.y,
              m.position.z - e.position.z
            );
            if (dist <= PLAYER_HIT_RADIUS) {
              m.alive = false;
              ctx.onEnemyHit(e.id, { ...e.position }, m.ownerId);
              break;
            }
          }
        }
      } else {
        // Missile homing on a player aircraft (enemy salvo, or a PvP lock-on).
        const tp = players.find((pl) => pl.id === m.targetId);
        const playerPos = tp ? tp.position : undefined;
        if (!tp) {
          // The pilot it was chasing left the match: do not leave an orphan flying around.
          this.events.push({ type: 'detonate', position: { ...m.position } });
          m.alive = false;
          continue;
        }
        if (!m.evaded) {
          if (playerPos) {
            const lx = playerPos.x - m.position.x;
            const ly = playerPos.y - m.position.y;
            const lz = playerPos.z - m.position.z;
            const distToPlayer = Math.hypot(lx, ly, lz);
            // Twin formation offset, measured from the line of sight so it never feeds back
            // into the heading. Fades out so both missiles converge on the aircraft.
            const lenXY = Math.hypot(lx, ly) || 1;
            // Floor keeps the salvo visibly separated on final approach; still well
            // inside HIT_RADIUS, so an undodged pair converges and hits as before.
            const offsetScale = 0.35 + 0.65 * clamp((distToPlayer - 60) / 160, 0, 1);
            this.steer(
              m,
              {
                x: playerPos.x + (ly / lenXY) * m.lateralOffset * offsetScale,
                y: playerPos.y - (lx / lenXY) * m.lateralOffset * offsetScale,
                z: playerPos.z,
              },
              m.turnRate,
              dt
            );
          } else {
            this.holdSpeed(m);
          }
        } else {
          // Once the evaded missile has passed ahead of the aircraft, drop it downward
          const ref = playerPos ?? m.position;
          const relX = m.position.x - ref.x;
          const relY = m.position.y - ref.y;
          const relZ = m.position.z - ref.z;
          const passedAircraft =
            !playerPos || relX * m.velocity.x + relY * m.velocity.y + relZ * m.velocity.z > 0;
          if (passedAircraft) {
            m.velocity.z -= 95 * dt;
            m.velocity.x *= Math.max(0, 1 - 0.12 * dt);
            m.velocity.y *= Math.max(0, 1 - 0.12 * dt);
          } else {
            this.holdSpeed(m);
          }
        }
        this.advance(m, dt);

        if (m.evaded) {
          if (playerPos) {
            const rx = m.position.x - playerPos.x;
            const ry = m.position.y - playerPos.y;
            const rz = m.position.z - playerPos.z;
            const distNow = Math.hypot(rx, ry, rz);
            if (distNow < m.closestDistance) m.closestDistance = distNow;
            const along = rx * m.velocity.x + ry * m.velocity.y + rz * m.velocity.z;
            if (!m.passReported && along > 0) {
              m.passReported = true;
              this.events.push({
                type: 'pass',
                position: { ...m.position },
                playerId: m.targetId,
                side: m.lateralOffset < 0 ? -1 : 1,
                clearance: Number.isFinite(m.closestDistance) ? m.closestDistance : distNow,
                roll: tp.roll ?? 0,
              });
            }
          }
          const groundZ = getGroundHeight(m.position.x, m.position.y);
          if (m.position.z <= groundZ) {
            this.events.push({ type: 'detonate', position: { ...m.position, z: groundZ } });
            m.alive = false;
          }
        }

        if (!m.evaded && playerPos) {
          const dx = m.position.x - playerPos.x;
          const dy = m.position.y - playerPos.y;
          const dz = m.position.z - playerPos.z;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < m.closestDistance) m.closestDistance = dist;
          if (dist <= HIT_RADIUS) {
            m.alive = false;
            ctx.onPlayerHit(m.targetId, m.ownerId, { ...m.position });
          } else if (
            !m.grazeReported &&
            m.closestDistance > HIT_RADIUS &&
            m.closestDistance <= GRAZE_MAX_CLEARANCE &&
            dx * m.velocity.x + dy * m.velocity.y + dz * m.velocity.z > 0
          ) {
            // Unguided near-miss: the missile crossed the aircraft's plane
            // within graze band without ever touching it.
            m.grazeReported = true;
            this.events.push({
              type: 'graze',
              position: { ...m.position },
              playerId: m.targetId,
              clearance: m.closestDistance,
            });
          }
        }
      }

      if (m.alive) this.emitTrail(m, dt);
    }
  }

  private advance(m: Missile, dt: number): void {
    m.position.x += m.velocity.x * dt;
    m.position.y += m.velocity.y * dt;
    m.position.z += m.velocity.z * dt;
  }

  /** Keeps the current heading but applies the ramped speed. */
  private holdSpeed(m: Missile): void {
    const len = Math.hypot(m.velocity.x, m.velocity.y, m.velocity.z) || 1;
    m.velocity.x = (m.velocity.x / len) * m.speed;
    m.velocity.y = (m.velocity.y / len) * m.speed;
    m.velocity.z = (m.velocity.z / len) * m.speed;
  }

  /** Rotates the heading toward `aim` with a hard angular-rate limit (constant turn radius). */
  private steer(m: Missile, aim: Vector3, turnRate: number, dt: number): void {
    const vlen = Math.hypot(m.velocity.x, m.velocity.y, m.velocity.z) || 1;
    const dx = m.velocity.x / vlen;
    const dy = m.velocity.y / vlen;
    const dz = m.velocity.z / vlen;

    const tx0 = aim.x - m.position.x;
    const ty0 = aim.y - m.position.y;
    const tz0 = aim.z - m.position.z;
    const tlen = Math.hypot(tx0, ty0, tz0) || 1;
    const tx = tx0 / tlen;
    const ty = ty0 / tlen;
    const tz = tz0 / tlen;

    const cosA = clamp(dx * tx + dy * ty + dz * tz, -1, 1);
    const angle = Math.acos(cosA);
    const step = Math.min(angle, turnRate * dt);

    let nx = dx;
    let ny = dy;
    let nz = dz;
    if (step > 1e-5) {
      // Unit vector perpendicular to heading, in the plane of heading+target
      let px = tx - dx * cosA;
      let py = ty - dy * cosA;
      let pz = tz - dz * cosA;
      let plen = Math.hypot(px, py, pz);
      if (plen < 1e-6) {
        // Target dead behind: turn about the vertical axis
        px = -dy;
        py = dx;
        pz = 0;
        plen = Math.hypot(px, py) || 1;
      }
      px /= plen;
      py /= plen;
      pz /= plen;
      const c = Math.cos(step);
      const s = Math.sin(step);
      nx = dx * c + px * s;
      ny = dy * c + py * s;
      nz = dz * c + pz * s;
    }

    m.velocity.x = nx * m.speed;
    m.velocity.y = ny * m.speed;
    m.velocity.z = nz * m.speed;
  }

  // ───────────────────────── smoke trail (world space ring buffer) ─────────────────────────

  private emitTrail(m: Missile, dt: number): void {
    m.trailTimer += dt;
    while (m.trailTimer >= TRAIL_INTERVAL) {
      m.trailTimer -= TRAIL_INTERVAL;
      m.trailHead = (m.trailHead + 1) % TRAIL_POINTS;
      const o = m.trailHead * TRAIL_STRIDE;
      // Back-date along the path so spacing stays even regardless of frame step
      m.trail[o] = m.position.x - m.velocity.x * m.trailTimer;
      m.trail[o + 1] = m.position.y - m.velocity.y * m.trailTimer;
      m.trail[o + 2] = m.position.z - m.velocity.z * m.trailTimer;
      m.trail[o + 3] = m.trailTimer;
      m.trail[o + 4] = (m.trailSeed++ * 0.6180339) % 1;
      if (m.trailCount < TRAIL_POINTS) m.trailCount++;
    }
  }

  private ageTrail(m: Missile, dt: number): void {
    if (m.trailCount === 0) return;
    for (let k = 0; k < m.trailCount; k++) {
      const idx = (m.trailHead - k + TRAIL_POINTS) % TRAIL_POINTS;
      m.trail[idx * TRAIL_STRIDE + 3] += dt;
    }
    while (m.trailCount > 0) {
      const oldest = (m.trailHead - m.trailCount + 1 + TRAIL_POINTS) % TRAIL_POINTS;
      if (m.trail[oldest * TRAIL_STRIDE + 3] > TRAIL_LIFE) m.trailCount--;
      else break;
    }
  }

  // ───────────────────────────────────── rendering ─────────────────────────────────────

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    const opts = { width, height };

    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!m.active) continue;

      const isEnemy = m.owner === 'enemy';
      const pal = isEnemy ? ENEMY_STYLE : PLAYER_STYLE;

      // ── Smoke trail: project every node once, draw as sleek 1-2px Bayer-dithered trail ──
      // One renderable per segment, ordered by that segment's own depth, so a
      // segment passing behind the firing aircraft (or any sprite) is occluded
      // by it instead of painting over it — a single trail-wide depth (from the
      // nearest node) drew the whole trail over the mech when the launch point
      // sat camera-side of the hull centre.
      if (m.trailCount > 0) {
        const nodes: TrailNode[] = [];
        for (let k = 0; k < m.trailCount; k++) {
          const idx = (m.trailHead - k + TRAIL_POINTS) % TRAIL_POINTS;
          const o = idx * TRAIL_STRIDE;
          const age = m.trail[o + 3];
          const u = clamp(age / TRAIL_LIFE, 0, 1);
          const p = projectPoint(
            { x: m.trail[o], y: m.trail[o + 1], z: m.trail[o + 2] + age * 4 },
            camera,
            opts
          );
          if (!p.visible) {
            nodes.push({ visible: false, x: 0, y: 0, d: 0, u, scale: 0, seed: 0 });
            continue;
          }
          if (depthBuffer) {
            const px = Math.min(width - 1, Math.max(0, Math.round(p.screenX)));
            const py = Math.min(height - 1, Math.max(0, Math.round(p.screenY)));
            if (p.depth > depthBuffer[py * width + px] + 12) {
              nodes.push({ visible: false, x: 0, y: 0, d: 0, u, scale: 0, seed: 0 });
              continue;
            }
          }
          nodes.push({ visible: true, x: p.screenX, y: p.screenY, d: p.depth, u, scale: p.scale, seed: m.trail[o + 4] });
        }
        if (nodes.some((n) => n.visible)) {
          let headNode: { x: number; y: number; d: number } | null = null;
          if (m.alive) {
            const hp = projectPoint(m.position, camera, opts);
            if (hp.visible) headNode = { x: hp.screenX, y: hp.screenY, d: hp.depth };
          }
          for (let k = nodes.length - 1; k >= 0; k--) {
            const a = nodes[k];
            if (!a.visible) continue;
            const b = k > 0 ? nodes[k - 1] : null;
            const next =
              b && b.visible ? { x: b.x, y: b.y, d: b.d } : k === 0 && headNode ? headNode : null;
            out.push({
              depth: next ? (a.d + next.d) / 2 : a.d,
              draw: (ctx) => drawTrailSegment(ctx, a, next, k, pal),
            });
          }
        }
      }

      if (!m.alive) continue;

      // ── Missile body ──
      const proj = projectPoint(m.position, camera, opts);
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 12) continue;
      }

      const vlen = Math.hypot(m.velocity.x, m.velocity.y, m.velocity.z) || 1;
      const dirX = m.velocity.x / vlen;
      const dirY = m.velocity.y / vlen;
      const dirZ = m.velocity.z / vlen;
      const half = MISSILE_LENGTH * 0.5;
      const nose = projectPoint(
        { x: m.position.x + dirX * half, y: m.position.y + dirY * half, z: m.position.z + dirZ * half },
        camera,
        opts
      );
      const tail = projectPoint(
        { x: m.position.x - dirX * half, y: m.position.y - dirY * half, z: m.position.z - dirZ * half },
        camera,
        opts
      );

      const snapshot: BodyDraw = {
        cx: proj.screenX,
        cy: proj.screenY,
        scale: proj.scale,
        age: m.age,
        evaded: m.evaded,
        enemy: isEnemy,
        hasAxis: nose.visible && tail.visible,
        axisX: nose.screenX - tail.screenX,
        axisY: nose.screenY - tail.screenY,
        approaching: nose.visible && tail.visible ? nose.depth < tail.depth : isEnemy,
        style: pal,
      };

      out.push({ depth: proj.depth, draw: (ctx) => drawMissileBody(ctx, snapshot) });
    }
  }
}

// ═════════════════════════════════ pixel-art drawing helpers ═════════════════════════════════

interface MissileStyle {
  nose: string;
  noseShade: string;
  band: string;
  fin: string;
  trailHot: string;
  trailWarm: string;
  trailSmoke: string;
  trailFade: string;
}

const ENEMY_STYLE: MissileStyle = {
  nose: '#ef4444',
  noseShade: '#991b1b',
  band: '#facc15',
  fin: '#475569',
  trailHot: '#fff3b0',
  trailWarm: '#fdba74',
  trailSmoke: '#cbd5e1',
  trailFade: '#94a3b8',
};

const PLAYER_STYLE: MissileStyle = {
  nose: '#38bdf8',
  noseShade: '#0369a1',
  band: '#f8fafc',
  fin: '#334155',
  trailHot: '#e0f7ff',
  trailWarm: '#bae6fd',
  trailSmoke: '#f1f5f9',
  trailFade: '#cbd5e1',
};

const BODY_LIGHT = '#f8fafc';
const BODY_MID = '#cbd5e1';
const BODY_SHADE = '#7b8aa0';
const NOZZLE = '#475569';

interface TrailNode {
  visible: boolean;
  x: number;
  y: number;
  /** Camera depth of this node (for per-segment draw ordering). */
  d: number;
  u: number;
  scale: number;
  seed: number;
}

interface BodyDraw {
  cx: number;
  cy: number;
  scale: number;
  age: number;
  evaded: boolean;
  enemy: boolean;
  hasAxis: boolean;
  axisX: number;
  axisY: number;
  approaching: boolean;
  style: MissileStyle;
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, w = 1, h = w): void {
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

/** Crisp (no antialiasing) thick line made of integer-aligned squares. */
function plotLine(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thick: number
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.min(90, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const off = thick * 0.5;
  if (steps <= 0) {
    ctx.fillRect(Math.round(x0 - off), Math.round(y0 - off), thick, thick);
    return;
  }
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    ctx.fillRect(Math.round(x0 + dx * t - off), Math.round(y0 + dy * t - off), thick, thick);
  }
}

function fillDisc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  const rr = r * r + r * 0.6;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= rr) ctx.fillRect(ix + x, iy + y, 1, 1);
    }
  }
}

function trailColor(u: number, s: MissileStyle): string {
  if (u < 0.1) return s.trailHot;
  if (u < 0.24) return s.trailWarm;
  if (u < 0.55) return s.trailSmoke;
  return s.trailFade;
}

/** One trail segment (node `a` toward the next node/head), depth-ordered by the caller. */
function drawTrailSegment(
  ctx: CanvasRenderingContext2D,
  a: TrailNode,
  next: { x: number; y: number } | null,
  k: number,
  s: MissileStyle
): void {
  // Crisp 1-2px ordered-stipple smoke trail without blurry globalAlpha overlap
  if (a.u > 0.55 && ((k + Math.round(a.seed * 7)) & 1) === 1) return;
  if (a.u > 0.78 && ((k + Math.round(a.seed * 13)) % 3) !== 0) return;
  const thick = a.u < 0.25 ? (a.scale > 0.5 ? 2 : 1) : 1;
  ctx.fillStyle = trailColor(a.u, s);
  if (next && a.u < 0.6) plotLine(ctx, a.x, a.y, next.x, next.y, thick);
  else dot(ctx, a.x - thick * 0.5, a.y - thick * 0.5, thick);
}

function drawMissileBody(ctx: CanvasRenderingContext2D, d: BodyDraw): void {
  const { cx, cy, scale, age, style } = d;
  const ignition = clamp((age - 0.08) / 0.18, 0, 1); // motor lights shortly after leaving the rail
  const flick = ((((Math.floor(age * 55) * 2654435761) >>> 0) % 100) / 100);
  void style;

  ctx.save();

  // Launch flash
  if (age < 0.16) {
    ctx.globalAlpha = 1 - age / 0.16;
    ctx.fillStyle = '#fff7c2';
    fillDisc(ctx, cx, cy, Math.round((2 + age * 55) * Math.max(0.8, scale)));
  }

  // Enemy missiles pulse red so they're easy to spot at range
  if (d.enemy && !d.evaded) {
    const pulse = 0.5 + 0.5 * Math.sin(age * 16);
    const farFactor = clamp(1.5 - scale, 0, 1); // only needed while the missile is small on screen
    ctx.globalAlpha = (0.22 + 0.28 * pulse) * farFactor;
    ctx.fillStyle = '#ef4444';
    if (farFactor > 0.02) fillDisc(ctx, cx, cy, Math.max(3, Math.round(2.5 * scale + 2 + pulse)));
  }
  ctx.globalAlpha = 1;

  const axisLen = Math.hypot(d.axisX, d.axisY);
  const sideView = d.hasAxis && axisLen >= 3.5;

  if (sideView) {
    drawSideView(ctx, d, axisLen, ignition, flick);
  } else {
    drawEndOn(ctx, d, scale, ignition, flick);
  }

  // Enemy missile target brackets (corner ticks, same visual language as the lock reticle)
  if (d.enemy && !d.evaded) {
    const r = Math.max(6, Math.round(axisLen * 0.5) + 4) + (Math.floor(age * 5) % 2);
    const arm = 3;
    ctx.fillStyle = '#f87171';
    const x0 = Math.round(cx) - r;
    const x1 = Math.round(cx) + r;
    const y0 = Math.round(cy) - r;
    const y1 = Math.round(cy) + r;
    ctx.fillRect(x0, y0, arm, 1);
    ctx.fillRect(x0, y0, 1, arm);
    ctx.fillRect(x1 - arm + 1, y0, arm, 1);
    ctx.fillRect(x1, y0, 1, arm);
    ctx.fillRect(x0, y1, arm, 1);
    ctx.fillRect(x0, y1 - arm + 1, 1, arm);
    ctx.fillRect(x1 - arm + 1, y1, arm, 1);
    ctx.fillRect(x1, y1 - arm + 1, 1, arm);
  }

  ctx.restore();
}

function drawSideView(
  ctx: CanvasRenderingContext2D,
  d: BodyDraw,
  axisLen: number,
  ignition: number,
  flick: number
): void {
  const s = d.style;
  const L = clamp(axisLen, 6, 46);
  const ux = d.axisX / axisLen;
  const uy = d.axisY / axisLen;
  const px = -uy;
  const py = ux;
  const thick = clamp(Math.round(L * 0.15), 1, 4);

  const tailX = d.cx - ux * L * 0.5;
  const tailY = d.cy - uy * L * 0.5;
  const n = Math.ceil(L);

  // Exhaust flame first (behind the body)
  if (ignition > 0) {
    const flameLen = Math.max(2, Math.round(ignition * (L * 0.28 + flick * L * 0.18)));
    for (let j = 1; j <= flameLen; j++) {
      const f = j / flameLen;
      const w = Math.max(1, Math.round(thick * (1 - f * 0.75)));
      ctx.fillStyle = f < 0.35 ? '#fef9c3' : f < 0.7 ? '#fb923c' : '#ef4444';
      ctx.globalAlpha = f > 0.7 ? 0.8 : 1;
      for (let k = 0; k < w; k++) {
        const off = k - (w - 1) * 0.5;
        dot(ctx, tailX - ux * j + px * off, tailY - uy * j + py * off);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Body cross-sections, tail → nose
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const bx = tailX + ux * i;
    const by = tailY + uy * i;

    let w = thick;
    if (t < 0.1) w = Math.max(1, thick - 1);
    else if (t > 0.8) w = Math.max(1, Math.round(thick * (1 - ((t - 0.8) / 0.2) * 0.85)));

    for (let k = 0; k < w; k++) {
      const off = k - (w - 1) * 0.5;
      let color: string;
      if (t < 0.1) color = NOZZLE;
      else if (t > 0.8) color = off > 0 ? s.noseShade : s.nose;
      else if (t > 0.44 && t < 0.54) color = s.band;
      else color = w === 1 ? BODY_MID : off < -0.01 ? BODY_LIGHT : off > 0.01 ? BODY_SHADE : BODY_MID;
      ctx.fillStyle = color;
      dot(ctx, bx + px * off, by + py * off);
    }
  }

  // Tail fins (swept back) and small nose canards
  ctx.fillStyle = s.fin;
  const finLen = clamp(Math.round(L * 0.11), 1, 5);
  const finBase = tailX + ux * L * 0.14;
  const finBaseY = tailY + uy * L * 0.14;
  for (let j = 1; j <= finLen; j++) {
    for (const sign of [-1, 1]) {
      const o = (thick * 0.5 + j) * sign;
      dot(ctx, finBase - ux * j * 0.9 + px * o, finBaseY - uy * j * 0.9 + py * o);
      dot(ctx, finBase + ux * 1 - ux * j * 0.9 + px * o, finBaseY + uy * 1 - uy * j * 0.9 + py * o);
    }
  }
  const canardLen = Math.max(1, Math.round(finLen * 0.6));
  const cBase = tailX + ux * L * 0.68;
  const cBaseY = tailY + uy * L * 0.68;
  for (let j = 1; j <= canardLen; j++) {
    for (const sign of [-1, 1]) {
      const o = (thick * 0.5 + j) * sign;
      dot(ctx, cBase - ux * j * 0.5 + px * o, cBaseY - uy * j * 0.5 + py * o);
    }
  }
}

function drawEndOn(
  ctx: CanvasRenderingContext2D,
  d: BodyDraw,
  scale: number,
  ignition: number,
  flick: number
): void {
  const s = d.style;
  const r = Math.max(2, Math.round(3.4 * scale + 0.5));
  const cx = Math.round(d.cx);
  const cy = Math.round(d.cy);

  // Fins as an X, behind the body
  ctx.fillStyle = s.fin;
  const arm = r + 2;
  for (let j = 1; j <= arm; j++) {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        dot(ctx, cx + sx * j, cy + sy * j);
      }
    }
  }

  if (d.approaching) {
    // Nose-on: outline, body, warhead
    ctx.fillStyle = NOZZLE;
    fillDisc(ctx, cx, cy, r + 1);
    ctx.fillStyle = BODY_MID;
    fillDisc(ctx, cx, cy, r);
    ctx.fillStyle = s.nose;
    fillDisc(ctx, cx, cy, Math.max(1, Math.round(r * 0.62)));
    ctx.fillStyle = BODY_LIGHT;
    dot(ctx, cx - 1, cy - 1);
  } else {
    // Tail-on: hot exhaust disc
    const fr = r + Math.round(ignition * (1 + flick * 1.5));
    ctx.fillStyle = NOZZLE;
    fillDisc(ctx, cx, cy, r + 1);
    ctx.fillStyle = '#ef4444';
    fillDisc(ctx, cx, cy, fr);
    ctx.fillStyle = '#fb923c';
    fillDisc(ctx, cx, cy, Math.max(1, fr - 1));
    ctx.fillStyle = '#fef9c3';
    fillDisc(ctx, cx, cy, Math.max(1, Math.round(fr * 0.5)));
  }
}
