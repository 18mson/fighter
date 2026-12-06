import type { BuffId } from './RoguelikeManager';
import type { InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';

export interface NetworkQuality {
  rttMs: number;
  jitterMs: number;
  clockOffsetMs: number | null;
  quality: 'good' | 'fair' | 'poor' | 'host' | 'background';
}

/**
 * Where the match state comes from. The Game only talks to this interface, so offline play,
 * the in-tab loopback demo and (later) a real PeerJS client all plug in the same way.
 */
export interface MatchDriver {
  readonly kind: 'offline' | 'loopback' | 'online';
  /** The simulation the Presenter reads (authoritative offline, a replica when networked). */
  readonly sim: Simulation;
  readonly localPlayerId: PlayerId;
  /** Advances one fixed tick and returns the events to present. */
  step(dt: number, localIntent: InputIntent): SimEvent[];
  chooseBuff(id: BuffId): void;
  /** One-line status for the debug panel, or null when offline. */
  netStatus(): string | null;
  getNetworkQuality?(): NetworkQuality | null;
  /** Release sockets/peers. Called when the game is destroyed. */
  dispose?(): void;
}

export class OfflineDriver implements MatchDriver {
  readonly kind = 'offline' as const;

  constructor(
    readonly sim: Simulation,
    readonly localPlayerId: PlayerId
  ) {}

  step(dt: number, localIntent: InputIntent): SimEvent[] {
    return this.sim.step(dt, new Map([[this.localPlayerId, localIntent]]));
  }

  chooseBuff(id: BuffId): void {
    this.sim.chooseBuff(this.localPlayerId, id);
  }

  netStatus(): string | null {
    return null;
  }
}
