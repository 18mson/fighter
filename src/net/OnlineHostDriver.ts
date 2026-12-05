import type { MatchDriver } from '../core/MatchDriver';
import type { BuffId } from '../core/RoguelikeManager';
import type { GameMode } from '../sim/GameMode';
import type { InputIntent } from '../sim/InputIntent';
import { Simulation, type TerrainQuery } from '../sim/Simulation';
import type { SimEvent } from '../sim/SimEvents';
import { HostSession } from './HostSession';
import type { PeerEndpoint } from './PeerEndpoint';
import { HostLobbyLink } from './lobby/HostLobbyLink';
import { LobbyError, type LobbyService } from './lobby/LobbyService';
import { createHostRoom, type HostRoom, type PeerFactory } from './PeerRoom';

export interface OnlineHostOptions {
  seed: number;
  mode: GameMode;
  terrain: TerrainQuery;
  name: string;
  iceServers: RTCIceServer[];
  peerFactory?: PeerFactory;
  onRoomReady(code: string): void;
  onError(message: string): void;
  /** Optional matchmaking list. Without it the room is only joinable by sharing its code. */
  lobby?: LobbyService;
  /** Heartbeat interval for the lobby listing. */
  lobbyHeartbeatMs?: number;
}

/** The host plays too: its own pilot is player 1, everyone else joins through a room code. */
export class OnlineHostDriver implements MatchDriver {
  readonly kind = 'online' as const;
  readonly localPlayerId = 1;
  readonly sim: Simulation;

  private readonly host: HostSession;
  private readonly endpoints = new Set<PeerEndpoint>();
  private room: HostRoom | null = null;
  private lobbyLink: HostLobbyLink | null = null;
  private roomCode = '…';
  private disposed = false;
  private elapsed = 0;

  constructor(private readonly opts: OnlineHostOptions) {
    this.sim = new Simulation({ seed: opts.seed, mode: opts.mode, terrain: opts.terrain });
    this.sim.addPlayer(opts.name, undefined, this.localPlayerId);
    this.host = new HostSession(this.sim);
    void this.openRoom();
  }

  private async openRoom(): Promise<void> {
    try {
      const link = this.opts.lobby
        ? new HostLobbyLink(this.opts.lobby, {
            heartbeatMs: this.opts.lobbyHeartbeatMs,
            onProblem: (m) => this.opts.onError(m),
          })
        : null;

      for (let attempt = 0; attempt < 3; attempt++) {
        const room = await createHostRoom(
          { iceServers: this.opts.iceServers, peerFactory: this.opts.peerFactory },
          {
            onClient: (endpoint, info) => this.admit(endpoint, info.name),
            onError: (err) => this.opts.onError(err.message),
          }
        );
        if (this.disposed) {
          room.destroy();
          return;
        }

        if (link) {
          try {
            await link.open({
              code: room.code,
              peerId: room.peerId,
              hostName: this.opts.name.slice(0, 16),
              mode: this.sim.mode.kind === 'pvp' ? 'pvp' : 'coop',
              seed: this.opts.seed,
              maxPlayers: this.sim.mode.maxPlayers,
            });
            this.lobbyLink = link;
          } catch (e) {
            if (e instanceof LobbyError && e.code === 'code_taken') {
              room.destroy(); // someone else listed this code: pick another one
              continue;
            }
            // Lobby trouble must not stop the match: it is still joinable by code.
            this.opts.onError(`Lobby unavailable (${e instanceof Error ? e.message : String(e)}). Share the code directly.`);
          }
        }

        this.room = room;
        this.roomCode = room.code;
        this.opts.onRoomReady(room.code);
        return;
      }
      this.opts.onError('Could not reserve a free room code, please try again.');
    } catch (e) {
      this.opts.onError(e instanceof Error ? e.message : String(e));
    }
  }

  private admit(endpoint: PeerEndpoint, name: string): void {
    if (this.sim.players.size >= this.sim.mode.maxPlayers) {
      endpoint.send({ t: 'rejected', reason: 'The match is full.' });
      setTimeout(() => endpoint.close(), 300);
      return;
    }
    let id = 2;
    while (this.sim.players.has(id)) id++;
    this.endpoints.add(endpoint);
    this.host.acceptPeer(id, name, endpoint);
    // Registered after acceptPeer so the pilot is already removed when we recount.
    endpoint.onClose(() => {
      this.endpoints.delete(endpoint);
      this.lobbyLink?.setPlayerCount(this.sim.players.size);
    });
    this.lobbyLink?.setPlayerCount(this.sim.players.size);
  }

  step(dt: number, localIntent: InputIntent): SimEvent[] {
    this.elapsed += dt;
    this.host.setLocalIntent(this.localPlayerId, localIntent);
    return this.host.tick(dt);
  }

  chooseBuff(id: BuffId): void {
    this.sim.chooseBuff(this.localPlayerId, id);
  }

  netStatus(): string {
    let bytes = 0;
    for (const e of this.endpoints) bytes += e.bytesSent;
    const kbps = this.elapsed > 0 ? bytes / this.elapsed / 1024 : 0;
    return `HOST room ${this.roomCode} | ${this.endpoints.size} client(s) | up ${kbps.toFixed(0)} KB/s total`;
  }

  dispose(): void {
    this.disposed = true;
    for (const e of this.endpoints) e.close();
    this.room?.destroy();
    void this.lobbyLink?.close();
  }
}
