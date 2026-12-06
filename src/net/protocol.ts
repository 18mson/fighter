import type { BuffId } from '../core/RoguelikeManager';
import type { InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { CompactSnapshot, CompactSnapshotDelta } from './codec';
import type { PvpRules } from '../sim/GameMode';

/** Client -> host. */
export type ClientMessage =
  | { t: 'input'; seq: number; intent: InputIntent }
  | { t: 'chooseBuff'; buffId: BuffId }
  | { t: 'ping'; sentAt: number; /** Our last measured round trip, so the host can compensate for lag. */ rttMs: number }
  | { t: 'resync' };

/** Host -> client. */
export type HostMessage =
  | { t: 'welcome'; playerId: PlayerId; seed: number; mode: string; protocol: number; pvpRules?: PvpRules; resumeToken?: string }
  | {
      t: 'snapshot';
      /** Last input sequence number from this client that the host has simulated. */
      ack: number;
      snap: CompactSnapshot;
      /** Everything that happened since the previous snapshot (sounds, particles, buff offers...). */
      events: SimEvent[];
    }
  | { t: 'delta'; ack: number; snap: CompactSnapshotDelta; events: SimEvent[] }
  | { t: 'pong'; sentAt: number; hostTime: number }
  | { t: 'rejected'; reason: string };

/** Snapshot rate: every Nth simulation tick (60 Hz / 3 = 20 Hz). */
export const SNAPSHOT_EVERY_TICKS = 3;
