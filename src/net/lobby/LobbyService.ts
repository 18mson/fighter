export type RoomMode = 'coop' | 'pvp';

/** A room as shown in the lobby list. */
export interface RoomInfo {
  id: string;
  /** Short join code, also the suffix of the host's PeerJS id. */
  code: string;
  hostName: string;
  mode: RoomMode;
  seed: number;
  playerCount: number;
  maxPlayers: number;
  createdAt: string;
}

export interface NewRoom {
  code: string;
  /** PeerJS id of the host (`fighter-<code>`). */
  peerId: string;
  hostName: string;
  mode: RoomMode;
  seed: number;
  maxPlayers: number;
}

export type LobbyErrorCode = 'code_taken' | 'auth_disabled' | 'offline' | 'unknown';

export class LobbyError extends Error {
  constructor(
    readonly code: LobbyErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'LobbyError';
  }
}

/**
 * Matchmaking only. Gameplay never touches this: once a player has a room code they connect
 * to the host over WebRTC (PeerJS) and the lobby is no longer involved.
 */
export interface LobbyService {
  /** Anonymous sign-in. Returns the user id. Safe to call repeatedly. */
  ensureSignedIn(): Promise<string>;
  /** Open rooms whose host is still alive, newest first. */
  listRooms(): Promise<RoomInfo[]>;
  findRoom(code: string): Promise<RoomInfo | null>;
  /** Throws LobbyError('code_taken') if another live room already uses the code. */
  createRoom(room: NewRoom): Promise<RoomInfo>;
  /** Tells the lobby the host is alive and how many pilots are in the match. */
  heartbeat(roomId: string, playerCount: number): Promise<void>;
  closeRoom(roomId: string): Promise<void>;
}
