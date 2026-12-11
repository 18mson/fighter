import type { MatchDriver } from '../core/MatchDriver';
import type { NetworkQuality } from '../core/MatchDriver';
import type { BuffId } from '../core/RoguelikeManager';
import type { GameMode } from '../sim/GameMode';
import type { InputIntent } from '../sim/InputIntent';
import type { CharacterId } from '../sim/PlayerSim';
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
  character?: CharacterId;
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
  private hiddenSince = 0;
  private backgroundWarningUntil = 0;
  private readonly resumeSlots = new Map<string, { playerId: number; active: boolean; expiresAt: number; timer?: ReturnType<typeof setTimeout> }>();
  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.hiddenSince = Date.now();
    } else if (this.hiddenSince > 0) {
      if (Date.now() - this.hiddenSince > 2500) this.backgroundWarningUntil = Date.now() + 10_000;
      this.hiddenSince = 0;
    }
  };

  constructor(private readonly opts: OnlineHostOptions) {
    this.sim = new Simulation({ seed: opts.seed, mode: opts.mode, terrain: opts.terrain });
    this.sim.addPlayer(opts.name, undefined, this.localPlayerId, opts.character ?? 'pilot');
    this.host = new HostSession(this.sim, { reconnectGraceMs: 15_000 });
    if (typeof document !== 'undefined') {
      if (document.hidden) this.hiddenSince = Date.now();
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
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
            onClient: (endpoint, info) => this.admit(endpoint, info.name, info.resumeToken, info.character),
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

  private admit(endpoint: PeerEndpoint, name: string, suppliedToken?: string, character?: CharacterId): void {
    const resumeToken = suppliedToken ?? this.newResumeToken();
    const slot = this.resumeSlots.get(resumeToken);
    const canResume = !!slot && !slot.active && slot.expiresAt >= Date.now();
    if (slot?.active) {
      endpoint.send({ t: 'rejected', reason: 'This reconnect token is already active.' });
      setTimeout(() => endpoint.close(), 300);
      return;
    }
    if (!canResume && this.sim.players.size >= this.sim.mode.maxPlayers) {
      endpoint.send({ t: 'rejected', reason: 'The match is full.' });
      setTimeout(() => endpoint.close(), 300);
      return;
    }
    let id = canResume ? slot!.playerId : 2;
    if (!canResume) while (this.sim.players.has(id)) id++;
    if (slot?.timer) clearTimeout(slot.timer);
    this.resumeSlots.set(resumeToken, { playerId: id, active: true, expiresAt: Number.POSITIVE_INFINITY });
    this.endpoints.add(endpoint);
    this.host.acceptPeer(id, name, endpoint, resumeToken, character ?? 'pilot');
    // Registered after acceptPeer so the pilot is already removed when we recount.
    endpoint.onClose(() => {
      this.endpoints.delete(endpoint);
      const current = this.resumeSlots.get(resumeToken);
      if (current?.playerId === id) {
        current.active = false;
        current.expiresAt = Date.now() + 15_000;
        current.timer = setTimeout(() => {
          if (current.active) return;
          this.resumeSlots.delete(resumeToken);
        }, 15_000);
        (current.timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
      }
      this.lobbyLink?.setPlayerCount(this.endpoints.size + 1);
    });
    this.lobbyLink?.setPlayerCount(this.endpoints.size + 1);
  }

  private newResumeToken(): string {
    try {
      return crypto.randomUUID().replace(/-/g, '');
    } catch {
      return Array.from({ length: 48 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    }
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
    const background = typeof document !== 'undefined' && document.hidden;
    const recentlyBackgrounded = Date.now() < this.backgroundWarningUntil;
    return `HOST room ${this.roomCode} | ${this.endpoints.size} client(s) | up ${kbps.toFixed(0)} KB/s total${background || recentlyBackgrounded ? ' | BACKGROUND TAB: host may slow' : ''}`;
  }

  getNetworkQuality(): NetworkQuality {
    const background = (typeof document !== 'undefined' && document.hidden) || Date.now() < this.backgroundWarningUntil;
    return { rttMs: 0, jitterMs: 0, clockOffsetMs: null, quality: background ? 'background' : 'host' };
  }

  dispose(): void {
    this.disposed = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibilityChange);
    for (const e of this.endpoints) e.close();
    this.room?.destroy();
    void this.lobbyLink?.close();
    this.host.dispose();
    for (const slot of this.resumeSlots.values()) if (slot.timer) clearTimeout(slot.timer);
    this.resumeSlots.clear();
  }
}
