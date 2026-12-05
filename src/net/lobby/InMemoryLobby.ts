import { LobbyError, type LobbyService, type NewRoom, type RoomInfo } from './LobbyService';

interface StoredRoom extends RoomInfo {
  hostUser: string;
  peerId: string;
  heartbeatAt: number;
}

const LIVE_MS = 60_000;

/** Same rules as the SQL migration, in memory: for tests and for developing without Supabase. */
export class InMemoryLobby implements LobbyService {
  private rooms: StoredRoom[] = [];
  private nextId = 1;
  /** Test hook: make the next createRoom fail with this code. */
  failNextCreateWith: LobbyError | null = null;
  failAll: LobbyError | null = null;
  heartbeats = 0;

  constructor(
    private readonly userId = 'user-1',
    private readonly clock: () => number = () => Date.now(),
    private readonly shared?: InMemoryLobby
  ) {}

  /** A second user talking to the same "database". */
  asUser(userId: string): InMemoryLobby {
    return new InMemoryLobby(userId, this.clock, this.root);
  }

  private get root(): InMemoryLobby {
    return this.shared ?? this;
  }

  private get table(): StoredRoom[] {
    return this.root.rooms;
  }

  private set table(v: StoredRoom[]) {
    this.root.rooms = v;
  }

  async ensureSignedIn(): Promise<string> {
    if (this.failAll) throw this.failAll;
    return this.userId;
  }

  private live(): StoredRoom[] {
    const now = this.clock();
    return this.table.filter((r) => now - r.heartbeatAt < LIVE_MS);
  }

  async listRooms(): Promise<RoomInfo[]> {
    await this.ensureSignedIn();
    return this.live()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ hostUser: _h, peerId: _p, heartbeatAt: _t, ...info }) => info);
  }

  async findRoom(code: string): Promise<RoomInfo | null> {
    return (await this.listRooms()).find((r) => r.code === code.trim().toUpperCase()) ?? null;
  }

  async createRoom(room: NewRoom): Promise<RoomInfo> {
    await this.ensureSignedIn();
    if (this.root.failNextCreateWith) {
      const e = this.root.failNextCreateWith;
      this.root.failNextCreateWith = null;
      throw e;
    }
    // One room per host; stale rooms of others are removed (mirrors the insert trigger).
    const now = this.clock();
    this.table = this.table.filter((r) => r.hostUser !== this.userId && now - r.heartbeatAt < 2 * LIVE_MS);
    if (this.table.some((r) => r.code === room.code)) {
      throw new LobbyError('code_taken', 'That room code is already in use.');
    }
    const stored: StoredRoom = {
      id: `room-${this.root.nextId++}`,
      code: room.code,
      hostName: room.hostName,
      mode: room.mode,
      seed: room.seed,
      playerCount: 1,
      maxPlayers: room.maxPlayers,
      createdAt: new Date(now).toISOString(),
      hostUser: this.userId,
      peerId: room.peerId,
      heartbeatAt: now,
    };
    this.table.push(stored);
    const { hostUser: _h, peerId: _p, heartbeatAt: _t, ...info } = stored;
    return info;
  }

  async heartbeat(roomId: string, playerCount: number): Promise<void> {
    if (this.failAll) throw this.failAll;
    this.root.heartbeats++;
    const r = this.table.find((x) => x.id === roomId && x.hostUser === this.userId);
    if (!r) return;
    r.heartbeatAt = this.clock();
    r.playerCount = Math.min(Math.max(playerCount, 0), r.maxPlayers);
  }

  async closeRoom(roomId: string): Promise<void> {
    this.table = this.table.filter((r) => !(r.id === roomId && r.hostUser === this.userId));
  }
}
