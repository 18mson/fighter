import { RoguelikeManager, type BuffOfferCard } from '../core/RoguelikeManager';
import { Aircraft } from '../entities/Aircraft';
import { EjectionSequence } from '../entities/EjectionSequence';
import { EMPTY_INCOMING_STATUS, type IncomingMissileStatus } from '../entities/MissileSystem';
import type { AircraftState } from '../types';
import { HealthRegen } from './HealthRegen';
import type { EntityId, PlayerId } from './ids';
import type { LockTargetKind } from './LockOn';
import { createMechArmState, type MechArmState } from './MechArms';
import type { WingmanDroneState } from './WingmanDrone';

export type PlayerPhase = 'alive' | 'ejecting' | 'respawning';

/** Playable characters. The mech is a cosmetic hull over the same flight model (see MechTrooperModel). */
export type CharacterId = 'pilot' | 'mech-trooper';

export const CHARACTER_IDS: readonly CharacterId[] = ['pilot', 'mech-trooper'];

export function isCharacterId(value: unknown): value is CharacterId {
  return value === 'pilot' || value === 'mech-trooper';
}

/**
 * Mech Trooper hull tradeoff vs the jet: +40% hull, −15% top speed (cruise and
 * boost scale together through speedMul). Its dual missile hands are the
 * offensive edge; the jet keeps the speed advantage for evasion/positioning.
 */
export const MECH_HEALTH_MUL = 1.4;
export const MECH_SPEED_MUL = 0.85;

export interface PlayerWeapons {
  cannonCooldown: number;
  cannonEnergy: number;
  cannonOverheated: boolean;
  missileCooldown: number;
  rearMissileCooldown: number;
  lockTargetId: EntityId;
  lockTargetKind: LockTargetKind;
  lockTimer: number;
  /** Second marking slot (mech dual lock); unused by the jet pilot. */
  lock2TargetId: EntityId;
  lock2TargetKind: LockTargetKind;
  lock2Timer: number;
  /** Third marking slot (Salvo Lock, director only); unused by jet/mech otherwise. */
  lock3TargetId: EntityId;
  lock3TargetKind: LockTargetKind;
  lock3Timer: number;
  /** Per-hand aim/cooldown state for the Mech Trooper's missile hands. */
  mechArms: { left: MechArmState; right: MechArmState };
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
    lock2TargetId: -1,
    lock2TargetKind: 'enemy',
    lock2Timer: 0,
    lock3TargetId: -1,
    lock3TargetKind: 'enemy',
    lock3Timer: 0,
    mechArms: { left: createMechArmState(), right: createMechArmState() },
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
  /** Seconds left of the Perfect Dodger damage bonus (0 = inactive). */
  perfectDodgerTimer = 0;
  /** Seconds left of the Perfect Evade counter window (0 = inactive). */
  counterWindowTimer = 0;
  /** Launched missiles still owed a synergy crit on their first hit. */
  nextMissileCritCount = 0;
  incoming: IncomingMissileStatus = EMPTY_INCOMING_STATUS;
  /** Offer cards waiting for this player to pick one (null when none). 1-4 cards. */
  pendingBuffs: readonly BuffOfferCard[] | null = null;
  /** Chosen character hull (jet pilot or Mech Trooper). Cosmetic: shared flight model and weapons. */
  character: CharacterId = 'pilot';

  constructor(
    readonly id: PlayerId,
    readonly name: string,
    readonly team: number,
    character: CharacterId = 'pilot'
  ) {
    this.character = character;
  }

  get state(): AircraftState {
    return this.airframe.state;
  }

  /** Effective hull pool: progression maxHealth scaled by the character hull. */
  get maxHealth(): number {
    return Math.round(
      this.progression.modifiers.maxHealth * (this.character === 'mech-trooper' ? MECH_HEALTH_MUL : 1)
    );
  }

  /** Effective speed multiplier: progression speedMul scaled by the character hull. */
  get speedMul(): number {
    return this.progression.modifiers.speedMul * (this.character === 'mech-trooper' ? MECH_SPEED_MUL : 1);
  }

  get phase(): PlayerPhase {
    if (this.ejection.isActive()) return 'ejecting';
    return this.respawnTimer > 0 ? 'respawning' : 'alive';
  }

  resetLock(): void {
    this.weapons.lockTargetId = -1;
    this.weapons.lockTimer = 0;
    this.weapons.lock2TargetId = -1;
    this.weapons.lock2Timer = 0;
    this.weapons.lock3TargetId = -1;
    this.weapons.lock3TargetKind = 'enemy';
    this.weapons.lock3Timer = 0;
    for (const arm of [this.weapons.mechArms.left, this.weapons.mechArms.right]) {
      arm.aimTimer = 0;
      arm.targetId = -1;
    }
  }
}
