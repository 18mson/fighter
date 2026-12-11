import type { BuffId } from '../core/RoguelikeManager';
import type { EnemyAircraft } from '../entities/EnemyManager';
import { EMPTY_INCOMING_STATUS, type IncomingMissileStatus, type MissileState } from '../entities/MissileSystem';
import type { ProjectileState } from '../entities/ProjectileSystem';
import type { WreckState } from '../entities/WreckSystem';
import type { AircraftState, Vector3 } from '../types';
import type { PlayerId } from './ids';
import { isCharacterId, PlayerSim, type CharacterId, type PlayerCooldowns, type PlayerWeapons } from './PlayerSim';
import type { Simulation } from './Simulation';
import type { MatchResult } from './GameMode';
import { syncWingmen, type WingmanDroneState } from './WingmanDrone';

/** Plain JSON-able description of the whole match. Cosmetic state (trails, particles) is excluded. */
export interface PlayerSnapshot {
  id: PlayerId;
  name: string;
  team: number;
  state: AircraftState;
  ejection: { active: boolean; elapsed: number; origin: Vector3; yaw: number; character?: CharacterId };
  weapons: PlayerWeapons;
  cooldowns: PlayerCooldowns;
  score: number;
  deaths: number;
  respawnTimer: number;
  invulnerabilityTimer: number;
  regenDelayTimer: number;
  /** Host-computed, so a client shows the same evade window the host will judge. */
  incoming: IncomingMissileStatus;
  progression: { level: number; killsInLevel: number; buffs: BuffId[] };
  /** Escort drones. Optional so snapshots from older peers still apply (formation is rebuilt). */
  wingmen?: WingmanDroneState[];
  /** Chosen character hull. Optional for old snapshots; defaults to the jet pilot. */
  character?: CharacterId;
}

export interface SimSnapshot {
  tick: number;
  time: number;
  rng: number;
  nextEntityId: number;
  players: PlayerSnapshot[];
  enemies: { enemies: EnemyAircraft[]; level: number; salvo: [number, number][] };
  projectiles: ProjectileState[];
  missiles: MissileState[];
  wrecks: WreckState[];
  matchElapsed: number;
  matchResult: MatchResult | null;
}

export function takeSnapshot(sim: Simulation): SimSnapshot {
  const snap: SimSnapshot = {
    tick: sim.tick,
    time: sim.time,
    rng: sim.rng.getState(),
    nextEntityId: sim.ids.peek(),
    players: [...sim.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      state: p.state,
      ejection: p.ejection.exportState(),
      weapons: p.weapons,
      cooldowns: p.cooldowns,
      score: p.score,
      deaths: p.deaths,
      respawnTimer: p.respawnTimer,
      invulnerabilityTimer: p.invulnerabilityTimer,
      regenDelayTimer: p.regen.delayTimer,
      // Infinity is not representable in JSON; 1e9 behaves the same for every comparison we make.
      incoming: {
        ...p.incoming,
        minDistance: Math.min(1e9, p.incoming.minDistance),
        minTti: Math.min(1e9, p.incoming.minTti),
      },
      progression: {
        level: p.progression.level,
        killsInLevel: p.progression.killsInLevel,
        buffs: [...p.progression.activeBuffs],
      },
      wingmen: p.wingmen.map((d) => ({ ...d, position: { ...d.position } })),
      character: p.character,
    })),
    enemies: sim.enemies.exportState(),
    projectiles: sim.projectiles.exportState(),
    missiles: sim.missiles.exportState(),
    wrecks: sim.wrecks.exportState(),
    matchElapsed: sim.matchElapsed,
    matchResult: sim.matchResult ? { ...sim.matchResult, winnerIds: [...sim.matchResult.winnerIds] } : null,
  };
  // Deep copy so the snapshot never aliases live state.
  return JSON.parse(JSON.stringify(snap)) as SimSnapshot;
}

export interface ApplyOptions {
  /** Players whose state is managed elsewhere (e.g. the locally predicted pilot on a client). */
  skipPlayerIds?: ReadonlySet<PlayerId>;
  /** Set false when the caller already owns a private copy and wants to skip the deep clone. */
  clone?: boolean;
}

/** Writes one pilot's authoritative state into the simulation, creating the pilot if needed. */
export function applyPlayerSnapshot(sim: Simulation, ps: PlayerSnapshot): PlayerSim {
  let p = sim.players.get(ps.id);
  if (!p) {
    p = new PlayerSim(ps.id, ps.name, ps.team);
    sim.players.set(ps.id, p);
  }
  Object.assign(p.state, ps.state);
  p.state.position = { ...ps.state.position };
  p.state.velocity = { ...ps.state.velocity };
  p.ejection.importState(ps.ejection);
  Object.assign(p.weapons, ps.weapons);
  Object.assign(p.cooldowns, ps.cooldowns);
  p.score = ps.score;
  p.deaths = ps.deaths;
  p.respawnTimer = ps.respawnTimer;
  p.invulnerabilityTimer = ps.invulnerabilityTimer;
  p.regen.delayTimer = ps.regenDelayTimer ?? 0;
  p.regen.active = false;
  p.incoming = ps.incoming ?? EMPTY_INCOMING_STATUS;
  p.progression.resetRun();
  for (const id of ps.progression.buffs) p.progression.applyBuff(id);
  p.progression.level = ps.progression.level;
  p.progression.killsInLevel = ps.progression.killsInLevel;
  p.character = isCharacterId(ps.character) ? ps.character : 'pilot';
  if (ps.wingmen) {
    p.wingmen = ps.wingmen.map((d) => ({ ...d, position: { ...d.position } }));
  } else {
    syncWingmen(p.wingmen, p.progression.modifiers.wingmanCount, p.state.position, p.state.yaw, 0);
  }
  return p;
}

export function applySnapshot(sim: Simulation, snapshot: SimSnapshot, opts: ApplyOptions = {}): void {
  const snap = opts.clone === false ? snapshot : (JSON.parse(JSON.stringify(snapshot)) as SimSnapshot);
  sim.tick = snap.tick;
  sim.time = snap.time;
  sim.matchElapsed = snap.matchElapsed;
  sim.matchResult = snap.matchResult ? { ...snap.matchResult, winnerIds: [...snap.matchResult.winnerIds] } : null;
  sim.rng.setState(snap.rng);
  sim.ids.restore(snap.nextEntityId);

  const seen = new Set<PlayerId>();
  for (const ps of snap.players) {
    seen.add(ps.id);
    if (opts.skipPlayerIds?.has(ps.id) && sim.players.has(ps.id)) continue;
    applyPlayerSnapshot(sim, ps);
  }
  for (const id of [...sim.players.keys()]) {
    if (!seen.has(id)) sim.players.delete(id);
  }

  sim.enemies.importState(snap.enemies);
  sim.projectiles.importState(snap.projectiles);
  sim.missiles.importState(snap.missiles);
  sim.wrecks.importState(snap.wrecks);
}
