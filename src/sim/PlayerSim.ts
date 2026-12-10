import { RoguelikeManager, type BuffDefinition } from '../core/RoguelikeManager';
import { Aircraft } from '../entities/Aircraft';
import { EjectionSequence } from '../entities/EjectionSequence';
import { EMPTY_INCOMING_STATUS, type IncomingMissileStatus } from '../entities/MissileSystem';
import type { AircraftState } from '../types';
import { HealthRegen } from './HealthRegen';
import type { EntityId, PlayerId } from './ids';
import type { LockTargetKind } from './LockOn';
import type { WingmanDroneState } from './WingmanDrone';

export type PlayerPhase = 'alive' | 'ejecting' | 'respawning';

export interface PlayerWeapons {
  cannonCooldown: number;
  cannonEnergy: number;
  cannonOverheated: boolean;
  missileCooldown: number;
  rearMissileCooldown: number;
  lockTargetId: EntityId;
  lockTargetKind: LockTargetKind;
  lockTimer: number;
}

export interface PlayerCooldowns {
  evade: number;
  emp: number;
  repair: number;
}

/**
 * Everything the simulation knows about one pilot. There is exactly one of these per human,
 * whether they are local or a remote peer.
 */
export class PlayerSim {
  readonly airframe = new Aircraft();
  readonly ejection = new EjectionSequence();
  readonly progression = new RoguelikeManager();
  readonly regen = new HealthRegen();

  readonly weapons: PlayerWeapons = {
    cannonCooldown: 0,
    cannonEnergy: 1,
    cannonOverheated: false,
    missileCooldown: 0,
    rearMissileCooldown: 0,
    lockTargetId: -1,
    lockTargetKind: 'enemy',
    lockTimer: 0,
  };

  readonly cooldowns: PlayerCooldowns = { evade: 0, emp: 0, repair: 0 };
  /** Escort drones (0-2), kept in sync with the wingman_drone buff by Simulation.stepWingmen. */
  wingmen: WingmanDroneState[] = [];

  score = 0;
  deaths = 0;
  respawnTimer = 0;
  invulnerabilityTimer = 0;
  /** Seconds added to this pilot's evade window to cover their network delay (set by the host). */
  lagCompensation = 0;
  /** HP granted by perfect evades, draining into health at a fast charge rate. */
  perfectHealPending = 0;
  incoming: IncomingMissileStatus = EMPTY_INCOMING_STATUS;
  /** Buff cards waiting for this player to pick one (null when none). */
  pendingBuffs: readonly BuffDefinition[] | null = null;

  constructor(
    readonly id: PlayerId,
    readonly name: string,
    readonly team: number
  ) {}

  get state(): AircraftState {
    return this.airframe.state;
  }

  get phase(): PlayerPhase {
    if (this.ejection.isActive()) return 'ejecting';
    return this.respawnTimer > 0 ? 'respawning' : 'alive';
  }

  resetLock(): void {
    this.weapons.lockTargetId = -1;
    this.weapons.lockTimer = 0;
  }
}
