import type { BuffId } from '../core/RoguelikeManager';
import type { EnemyAircraft } from '../entities/EnemyManager';
import type { MissileOwner, MissileState, MissileTargetKind } from '../entities/MissileSystem';
import type { ProjectileState } from '../entities/ProjectileSystem';
import type { WreckState } from '../entities/WreckSystem';
import type { PlayerSnapshot, SimSnapshot } from '../sim/Snapshot';
import type { MatchResult } from '../sim/GameMode';
import type { AircraftState, Vector3 } from '../types';

/**
 * Compact wire form of a SimSnapshot: objects become fixed-order tuples, so the (very repetitive)
 * field names are not sent 20 times a second. `decodeSnapshot(encodeSnapshot(s))` equals `s`.
 * The order below IS the protocol: change it only together with PROTOCOL_VERSION.
 */
export const PROTOCOL_VERSION = 10;

type Num = number;
export interface CompactSnapshot {
  v: number;
  /** [tick, time, rng, nextEntityId] */
  k: [Num, Num, Num, Num];
  p: unknown[][];
  /** [level, salvoPairs, enemyTuples] */
  e: [Num, [Num, Num][], Num[][]];
  b: Num[][];
  m: Num[][];
  w: Num[][];
  g: [Num, MatchResult | null];
}

export type CompactSnapshotDelta = {
  v: number;
  baseTick: number;
  k: CompactSnapshot['k'];
} & Partial<Pick<CompactSnapshot, 'p' | 'e' | 'b' | 'm' | 'w' | 'g'>>;

export function encodeSnapshotDelta(previous: CompactSnapshot, current: CompactSnapshot): CompactSnapshotDelta {
  const delta: CompactSnapshotDelta = { v: current.v, baseTick: previous.k[0], k: current.k };
  for (const key of ['p', 'e', 'b', 'm', 'w', 'g'] as const) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(current[key])) delta[key] = current[key] as never;
  }
  return delta;
}

export function applySnapshotDelta(previous: CompactSnapshot, delta: CompactSnapshotDelta): CompactSnapshot {
  if (delta.v !== PROTOCOL_VERSION || previous.k[0] !== delta.baseTick) {
    throw new Error('Snapshot delta is missing its base state');
  }
  return { ...previous, ...delta, k: delta.k };
}

const bit = (b: boolean): number => (b ? 1 : 0);
const owners: MissileOwner[] = ['player', 'enemy'];
const kinds: MissileTargetKind[] = ['none', 'enemy', 'player'];

const vec = (v: Vector3): number[] => [v.x, v.y, v.z];

function encodePlayer(p: PlayerSnapshot): unknown[] {
  const s = p.state;
  const e = p.ejection;
  const w = p.weapons;
  const c = p.cooldowns;
  const i = p.incoming;
  return [
    p.id,
    p.name,
    p.team,
    [
      ...vec(s.position),
      ...vec(s.velocity),
      s.yaw,
      s.pitch,
      s.roll,
      s.speed,
      s.throttle,
      s.boost,
      bit(s.isBoosting),
      s.health,
      s.altitudeAboveGround,
      s.barrelRollTimer,
      s.barrelRollDuration,
      s.barrelRollDir,
      bit(s.boostLockedOut === true),
    ],
    [bit(e.active), e.elapsed, ...vec(e.origin), e.yaw, e.character === 'mech-trooper' ? 1 : 0],
    [
      w.cannonCooldown,
      w.missileCooldown,
      w.rearMissileCooldown,
      w.lockTargetId,
      bit(w.lockTargetKind === 'player'),
      w.lockTimer,
      w.cannonEnergy,
      bit(w.cannonOverheated),
    ],
    [c.evade, c.emp, c.repair],
    p.score,
    p.progression.level,
    p.progression.killsInLevel,
    p.progression.buffs,
    [i.count, i.minDistance, i.minTti, bit(i.inEvadeWindow), bit(i.ringVisible), i.ringProgress],
    p.deaths,
    p.respawnTimer,
    p.invulnerabilityTimer,
    p.regenDelayTimer,
    (p.wingmen ?? []).map((d) => [
      d.position.x, d.position.y, d.position.z,
      d.yaw, d.pitch, d.orbitAngle, d.orbitRadius, d.orbitSpeed,
      d.targetId, d.retargetTimer, d.shotTimer, d.interceptTimer,
    ]),
    p.character === 'mech-trooper' ? 1 : 0,
    // Mech dual-lock additions (appended at v10): second slot + both hands.
    w.lock2TargetId ?? -1,
    w.lock2Timer ?? 0,
    bit(w.lock2TargetKind === 'player'),
    w.mechArms?.left.cooldown ?? 0,
    w.mechArms?.left.aimTimer ?? 0,
    w.mechArms?.left.targetId ?? -1,
    bit(w.mechArms?.left.targetKind === 'player'),
    w.mechArms?.left.joints.pitch ?? 0,
    w.mechArms?.left.joints.abduct ?? 0,
    w.mechArms?.left.joints.elbow ?? 0,
    w.mechArms?.right.cooldown ?? 0,
    w.mechArms?.right.aimTimer ?? 0,
    w.mechArms?.right.targetId ?? -1,
    bit(w.mechArms?.right.targetKind === 'player'),
    w.mechArms?.right.joints.pitch ?? 0,
    w.mechArms?.right.joints.abduct ?? 0,
    w.mechArms?.right.joints.elbow ?? 0,
    // Salvo Lock third slot (appended; older peers decode defaults).
    w.lock3TargetId ?? -1,
    w.lock3Timer ?? 0,
    bit(w.lock3TargetKind === 'player'),
  ];
}

function decodePlayer(t: unknown[]): PlayerSnapshot {
  const s = t[3] as number[];
  const e = t[4] as number[];
  const w = t[5] as number[];
  const c = t[6] as number[];
  const i = t[11] as number[];
  const state: AircraftState = {
    position: { x: s[0], y: s[1], z: s[2] },
    velocity: { x: s[3], y: s[4], z: s[5] },
    yaw: s[6],
    pitch: s[7],
    roll: s[8],
    speed: s[9],
    throttle: s[10],
    boost: s[11],
    isBoosting: s[12] === 1,
    health: s[13],
    altitudeAboveGround: s[14],
    barrelRollTimer: s[15],
    barrelRollDuration: s[16],
    barrelRollDir: s[17] === -1 ? -1 : 1,
    boostLockedOut: s[18] === 1,
  };
  return {
    id: t[0] as number,
    name: t[1] as string,
    team: t[2] as number,
    state,
    ejection: {
      active: e[0] === 1,
      elapsed: e[1],
      origin: { x: e[2], y: e[3], z: e[4] },
      yaw: e[5],
      character: e[6] === 1 ? 'mech-trooper' : 'pilot',
    },
    weapons: {
      cannonCooldown: w[0],
      cannonEnergy: w[6] ?? 1,
      cannonOverheated: w[7] === 1,
      missileCooldown: w[1],
      rearMissileCooldown: w[2],
      lockTargetId: w[3],
      lockTargetKind: w[4] === 1 ? 'player' : 'enemy',
      lockTimer: w[5],
      lock2TargetId: (t[18] as number) ?? -1,
      lock2Timer: (t[19] as number) ?? 0,
      lock2TargetKind: t[20] === 1 ? 'player' : 'enemy',
      lock3TargetId: (t[35] as number) ?? -1,
      lock3Timer: (t[36] as number) ?? 0,
      lock3TargetKind: t[37] === 1 ? 'player' : 'enemy',
      mechArms: {
        left: {
          cooldown: (t[21] as number) ?? 0,
          aimTimer: (t[22] as number) ?? 0,
          targetId: (t[23] as number) ?? -1,
          targetKind: t[24] === 1 ? 'player' : 'enemy',
          joints: {
            pitch: (t[25] as number) ?? 0,
            abduct: (t[26] as number) ?? 0,
            elbow: (t[27] as number) ?? 0,
          },
        },
        right: {
          cooldown: (t[28] as number) ?? 0,
          aimTimer: (t[29] as number) ?? 0,
          targetId: (t[30] as number) ?? -1,
          targetKind: t[31] === 1 ? 'player' : 'enemy',
          joints: {
            pitch: (t[32] as number) ?? 0,
            abduct: (t[33] as number) ?? 0,
            elbow: (t[34] as number) ?? 0,
          },
        },
      },
    },
    cooldowns: { evade: c[0], emp: c[1], repair: c[2] },
    score: t[7] as number,
    deaths: t[12] as number,
    respawnTimer: t[13] as number,
    invulnerabilityTimer: t[14] as number,
    regenDelayTimer: (t[15] as number) ?? 0,
    progression: {
      level: t[8] as number,
      killsInLevel: t[9] as number,
      buffs: t[10] as BuffId[],
    },
    incoming: {
      count: i[0],
      minDistance: i[1],
      minTti: i[2],
      inEvadeWindow: i[3] === 1,
      inPerfectWindow: false,
      ringVisible: i[4] === 1,
      ringProgress: i[5],
    },
    wingmen: ((t[16] as Num[][] | undefined) ?? []).map((d) => ({
      position: { x: d[0], y: d[1], z: d[2] },
      yaw: d[3],
      pitch: d[4],
      orbitAngle: d[5],
      orbitRadius: d[6],
      orbitSpeed: d[7],
      targetId: d[8],
      retargetTimer: d[9],
      shotTimer: d[10],
      interceptTimer: d[11],
    })),
    character: t[17] === 1 ? 'mech-trooper' : 'pilot',
  };
}

export function encodeSnapshot(s: SimSnapshot): CompactSnapshot {
  return {
    v: PROTOCOL_VERSION,
    k: [s.tick, s.time, s.rng, s.nextEntityId],
    p: s.players.map(encodePlayer),
    e: [
      s.enemies.level,
      s.enemies.salvo,
      s.enemies.enemies.map((e) => [
        e.id, ...vec(e.position), e.yaw, e.pitch, e.roll, e.speed, e.turnRate,
        e.missileCooldown, e.respawnTimer, bit(e.alive),
      ]),
    ],
    b: s.projectiles.map((p) => [...vec(p.position), ...vec(p.velocity), p.life, p.ownerId, p.ownerTeam]),
    m: s.missiles.map((m) => [
      owners.indexOf(m.owner), ...vec(m.position), ...vec(m.velocity), m.speed, m.cruiseSpeed,
      m.launchSpeed, m.rampTime, m.turnRate, m.age, m.life, bit(m.evaded), m.targetId,
      kinds.indexOf(m.targetKind), m.ownerId, m.ownerTeam, m.lateralOffset,
    ]),
    w: s.wrecks.map((w) => [
      ...vec(w.position), ...vec(w.velocity), w.yaw, w.pitch, w.roll, w.spinRoll, w.spinPitch,
      w.smokeTimer, bit(w.isEnemy), w.canopyOpen, w.character === 'mech-trooper' ? 1 : 0, w.restTimer ?? 0,
    ]),
    g: [s.matchElapsed, s.matchResult],
  };
}

export function decodeSnapshot(c: CompactSnapshot): SimSnapshot {
  if (c.v !== PROTOCOL_VERSION) {
    throw new Error(`Protocol version mismatch: got ${c.v}, expected ${PROTOCOL_VERSION}`);
  }
  const enemies: EnemyAircraft[] = c.e[2].map((t) => ({
    id: t[0],
    position: { x: t[1], y: t[2], z: t[3] },
    yaw: t[4],
    pitch: t[5],
    roll: t[6],
    speed: t[7],
    turnRate: t[8],
    missileCooldown: t[9],
    respawnTimer: t[10],
    alive: t[11] === 1,
  }));
  const projectiles: ProjectileState[] = c.b.map((t) => ({
    position: { x: t[0], y: t[1], z: t[2] },
    velocity: { x: t[3], y: t[4], z: t[5] },
    life: t[6],
    ownerId: t[7],
    ownerTeam: t[8],
  }));
  const missiles: MissileState[] = c.m.map((t) => ({
    owner: owners[t[0]] ?? 'enemy',
    position: { x: t[1], y: t[2], z: t[3] },
    velocity: { x: t[4], y: t[5], z: t[6] },
    speed: t[7],
    cruiseSpeed: t[8],
    launchSpeed: t[9],
    rampTime: t[10],
    turnRate: t[11],
    age: t[12],
    life: t[13],
    evaded: t[14] === 1,
    targetId: t[15],
    targetKind: kinds[t[16]] ?? 'none',
    ownerId: t[17],
    ownerTeam: t[18],
    lateralOffset: t[19],
  }));
  const wrecks: WreckState[] = c.w.map((t) => ({
    position: { x: t[0], y: t[1], z: t[2] },
    velocity: { x: t[3], y: t[4], z: t[5] },
    yaw: t[6],
    pitch: t[7],
    roll: t[8],
    spinRoll: t[9],
    spinPitch: t[10],
    smokeTimer: t[11],
    isEnemy: t[12] === 1,
    canopyOpen: t[13] ?? 0,
    character: t[14] === 1 ? 'mech-trooper' : 'pilot',
    restTimer: t[15] ?? 0,
  }));
  return {
    tick: c.k[0],
    time: c.k[1],
    rng: c.k[2],
    nextEntityId: c.k[3],
    players: c.p.map(decodePlayer),
    enemies: { level: c.e[0], salvo: c.e[1], enemies },
    projectiles,
    missiles,
    wrecks,
    matchElapsed: c.g[0],
    matchResult: c.g[1],
  };
}
