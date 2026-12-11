import type { MatchDriver } from '../core/MatchDriver';
import type { NetworkQuality } from '../core/MatchDriver';
import type { BuffId } from '../core/RoguelikeManager';
import { GAME_MODES, type GameMode, type GameModeKind, type PvpRules } from '../sim/GameMode';
import type { InputIntent } from '../sim/InputIntent';
import type { CharacterId } from '../sim/PlayerSim';
import type { Simulation, TerrainQuery } from '../sim/Simulation';
import type { SimEvent } from '../sim/SimEvents';
import { PROTOCOL_VERSION } from './codec';
import { ClientSession } from './ClientSession';
import type { JoinedRoom } from './PeerRoom';

const STALL_TICKS = 90; // 1.5 s without a snapshot

export function modeFromWelcome(kind: string, pvpRules?: PvpRules): GameMode {
  const mode = GAME_MODES[kind as GameModeKind];
  if (!mode || mode.kind === 'single') throw new Error(`Host sent an unknown game mode: ${kind}`);
  return kind === 'pvp' && pvpRules ? { ...mode, pvpRules } : mode;
}

export function assertCompatible(welcome: JoinedRoom['welcome']): void {
  if (welcome.protocol !== PROTOCOL_VERSION) {
    throw new Error(
      `Version mismatch: host uses protocol ${welcome.protocol}, you use ${PROTOCOL_VERSION}. Reload both pages.`
    );
  }
}

export class OnlineClientDriver implements MatchDriver {
  readonly kind = 'online' as const;
  readonly localPlayerId: number;

  private readonly client: ClientSession;
  private lastSnapshotCount = 0;
  private ticksSinceSnapshot = 0;
  private closed = false;
  private elapsed = 0;

  constructor(
    private readonly joined: JoinedRoom,
    opts: { name: string; terrain: TerrainQuery; onDisconnect(reason: string): void; character?: CharacterId }
  ) {
    assertCompatible(joined.welcome);
    this.localPlayerId = joined.welcome.playerId;
    this.client = new ClientSession({
      playerId: joined.welcome.playerId,
      name: opts.name,
      seed: joined.welcome.seed,
      mode: modeFromWelcome(joined.welcome.mode, joined.welcome.pvpRules),
      terrain: opts.terrain,
      endpoint: joined.endpoint,
      character: opts.character ?? 'pilot',
    });
    joined.endpoint.onClose(() => {
      if (this.closed) return;
      this.closed = true;
      opts.onDisconnect('The host left or the connection was lost.');
    });
  }

  get sim(): Simulation {
    return this.client.sim;
  }

  step(dt: number, localIntent: InputIntent): SimEvent[] {
    this.elapsed += dt;
    const events = this.client.step(dt, localIntent);
    if (this.client.stats.snapshotsReceived !== this.lastSnapshotCount) {
      this.lastSnapshotCount = this.client.stats.snapshotsReceived;
      this.ticksSinceSnapshot = 0;
    } else {
      this.ticksSinceSnapshot += 1;
    }
    return events;
  }

  chooseBuff(id: BuffId): void {
    this.client.chooseBuff(id);
  }

  netStatus(): string {
    const s = this.client.stats;
    const stalled = this.ticksSinceSnapshot > STALL_TICKS ? ' | STALLED (host not responding)' : '';
    const kbps = this.elapsed > 0 ? this.joined.endpoint.bytesReceived / this.elapsed / 1024 : 0;
    return (
      `CLIENT rtt ${s.rttMs.toFixed(0)}ms | corr ${s.lastCorrection.toFixed(1)} (max ${s.maxCorrection.toFixed(1)}) | ` +
      `pending ${s.pendingInputs} | down ${kbps.toFixed(0)} KB/s${stalled}`
    );
  }

  getNetworkQuality(): NetworkQuality {
    return this.client.getNetworkQuality();
  }

  dispose(): void {
    this.closed = true;
    this.joined.endpoint.close();
    this.joined.destroy();
  }
}
