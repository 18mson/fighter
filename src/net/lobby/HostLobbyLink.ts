import type { LobbyService, NewRoom, RoomInfo } from './LobbyService';

export interface HostLobbyLinkOptions {
  heartbeatMs?: number;
  /** Called when the lobby keeps failing. The match itself keeps running and is still joinable by code. */
  onProblem(message: string): void;
}

const MAX_FAILURES_BEFORE_WARNING = 3;

/** Keeps one room listed in the lobby while the host is alive. */
export class HostLobbyLink {
  private room: RoomInfo | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private playerCount = 1;
  private failures = 0;
  private closed = false;

  constructor(
    private readonly lobby: LobbyService,
    private readonly opts: HostLobbyLinkOptions
  ) {}

  async open(room: NewRoom): Promise<RoomInfo> {
    const info = await this.lobby.createRoom(room);
    this.room = info;
    this.playerCount = info.playerCount;
    this.timer = setInterval(() => void this.beat(), this.opts.heartbeatMs ?? 15_000);
    return info;
  }

  setPlayerCount(count: number): void {
    this.playerCount = count;
    // Push it now so the list shows 2/4 right away instead of up to 15 s later.
    void this.beat();
  }

  private async beat(): Promise<void> {
    if (!this.room || this.closed) return;
    try {
      await this.lobby.heartbeat(this.room.id, this.playerCount);
      this.failures = 0;
    } catch {
      this.failures += 1;
      if (this.failures === MAX_FAILURES_BEFORE_WARNING) {
        this.opts.onProblem('Lobby connection lost: your room may disappear from the list. Players can still join by code.');
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.room) {
      try {
        await this.lobby.closeRoom(this.room.id);
      } catch {
        // Not fatal: the room expires on its own when the heartbeat stops.
      }
    }
  }
}
