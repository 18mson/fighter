import type { BuffId } from '../core/RoguelikeManager';
import type { InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { SimSnapshot } from '../sim/Snapshot';

/** Client -> host. */
export type ClientMessage =
  | { t: 'input'; seq: number; intent: InputIntent }
  | { t: 'chooseBuff'; buffId: BuffId }
  | { t: 'ping'; sentAt: number };

/** Host -> client. */
export type HostMessage =
  | { t: 'welcome'; playerId: PlayerId; seed: number; mode: string }
  | {
      t: 'snapshot';
      /** Last input sequence number from this client that the host has simulated. */
      ack: number;
      snap: SimSnapshot;
      /** Everything that happened since the previous snapshot (sounds, particles, buff offers...). */
      events: SimEvent[];
    }
  | { t: 'pong'; sentAt: number };

/** Snapshot rate: every Nth simulation tick (60 Hz / 3 = 20 Hz). */
export const SNAPSHOT_EVERY_TICKS = 3;
