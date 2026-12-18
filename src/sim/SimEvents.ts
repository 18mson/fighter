import type { BuffOfferCard } from '../core/RoguelikeManager';
import type { RunSummary } from './RunSummary';
import type { Vector3 } from '../types';
import type { EntityId, PlayerId } from './ids';
import type { LevelPhase } from './levels/MissionTypes';

/**
 * Things that happened during a simulation step. The simulation never plays sounds or spawns
 * particles itself; presentation (and later the network layer) reacts to these.
 */
export type SimEvent =
  | { type: 'cannonFired'; ownerId: PlayerId }
  | { type: 'missileLaunched'; ownerId: PlayerId; enemy: boolean; position: Vector3 }
  | { type: 'enemyDestroyed'; enemyId: EntityId; position: Vector3; killerId: PlayerId }
  | {
      type: 'playerHit';
      playerId: PlayerId;
      attackerId: PlayerId;
      damage: number;
      position: Vector3;
      fatal: boolean;
      weapon: 'cannon' | 'missile';
    }
  | { type: 'playerCrashed'; playerId: PlayerId; position: Vector3; yaw: number; byAttacker: PlayerId }
  | { type: 'playerRespawned'; playerId: PlayerId; position: Vector3 }
  | { type: 'matchEnded'; winnerIds: PlayerId[]; winnerTeam: number | null; reason: 'killLimit' | 'time' | 'forfeit' }
  | { type: 'ejectionStarted'; playerId: PlayerId; position: Vector3; yaw: number }
  | { type: 'ejectionFinished'; playerId: PlayerId }
  | { type: 'explosion'; position: Vector3; size: number }
  | { type: 'spark'; position: Vector3; count: number }
  | { type: 'wingmanShot'; from: Vector3; to: Vector3 }
  | { type: 'evade'; playerId: PlayerId; result: 'perfect' | 'evaded' | 'early' | 'none'; count: number }
  | {
      type: 'missilePass';
      playerId: PlayerId;
      position: Vector3;
      side: number;
      clearance: number;
      roll: number;
    }
  | { type: 'emp'; playerId: PlayerId; position: Vector3 }
  | { type: 'flareZone'; playerId: PlayerId; position: Vector3; radius: number; durationSec: number }
  | { type: 'perfectHeal'; playerId: PlayerId; amount: number; position: Vector3 }
  | { type: 'counterWindow'; playerId: PlayerId; duration: number }
  | { type: 'killHeal'; playerId: PlayerId; amount: number; position: Vector3 }
  | { type: 'secondWind'; playerId: PlayerId; position: Vector3 }
  | { type: 'repair'; playerId: PlayerId }
  | { type: 'reactiveArmor'; position: Vector3 }
  | { type: 'missileDodge'; position: Vector3 }
  | { type: 'missileDetonate'; position: Vector3; intercept?: boolean }
  | { type: 'missileGraze'; playerId: PlayerId; position: Vector3; clearance: number }
  | { type: 'wreckSmoke'; position: Vector3 }
  | { type: 'wreckImpact'; position: Vector3 }
  | { type: 'buffOffer'; playerId: PlayerId; level: number; cards: readonly BuffOfferCard[] }
  | { type: 'levelPhase'; phase: LevelPhase; level: number; levelName: string; missionLabel: string }
  | { type: 'gameOver'; level: number; kills: number; elapsedSec: number; deaths: number; summary?: RunSummary }
  | { type: 'runComplete'; level: number; kills: number; elapsedSec: number; deaths: number; summary?: RunSummary };
