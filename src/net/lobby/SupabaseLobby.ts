import type { SupabaseClient } from '@supabase/supabase-js';
import { LobbyError, type LobbyService, type NewRoom, type RoomInfo, type RoomMode } from './LobbyService';

const COLUMNS = 'id, code, host_name, mode, seed, max_players, player_count, created_at';

export interface RoomRow {
  id: string;
  code: string;
  host_name: string;
  mode: string;
  seed: number;
  max_players: number;
  player_count: number;
  created_at: string;
}

export function rowToRoomInfo(row: RoomRow): RoomInfo {
  return {
    id: row.id,
    code: row.code,
    hostName: row.host_name,
    mode: row.mode === 'pvp' ? 'pvp' : ('coop' as RoomMode),
    seed: row.seed,
    playerCount: row.player_count,
    maxPlayers: row.max_players,
    createdAt: row.created_at,
  };
}

interface SupabaseError {
  code?: string;
  message: string;
}

function toLobbyError(err: SupabaseError): LobbyError {
  if (err.code === '23505') return new LobbyError('code_taken', 'That room code is already in use.');
  if (/anonymous sign-ins are disabled/i.test(err.message)) {
    return new LobbyError(
      'auth_disabled',
      'Anonymous sign-ins are disabled in your Supabase project (Authentication > Providers).'
    );
  }
  if (/fetch|network/i.test(err.message)) return new LobbyError('offline', 'Cannot reach the lobby server.');
  return new LobbyError('unknown', err.message);
}

/** Lobby backed by a Supabase `rooms` table (see supabase/migrations/0001_rooms.sql). */
export class SupabaseLobby implements LobbyService {
  private userId: string | null = null;

  constructor(private readonly client: SupabaseClient) {}

  async ensureSignedIn(): Promise<string> {
    if (this.userId) return this.userId;
    const existing = await this.client.auth.getSession();
    const current = existing.data.session?.user.id;
    if (current) {
      this.userId = current;
      return current;
    }
    const { data, error } = await this.client.auth.signInAnonymously();
    if (error) throw toLobbyError(error);
    const id = data.user?.id;
    if (!id) throw new LobbyError('unknown', 'Anonymous sign-in returned no user.');
    this.userId = id;
    return id;
  }

  async listRooms(): Promise<RoomInfo[]> {
    await this.ensureSignedIn();
    // Freshness (heartbeat < 60 s) is enforced by the row level security policy, not by the client.
    const { data, error } = await this.client
      .from('rooms')
      .select(COLUMNS)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw toLobbyError(error);
    return ((data ?? []) as RoomRow[]).map(rowToRoomInfo);
  }

  async findRoom(code: string): Promise<RoomInfo | null> {
    await this.ensureSignedIn();
    const { data, error } = await this.client
      .from('rooms')
      .select(COLUMNS)
      .eq('code', code.trim().toUpperCase())
      .eq('status', 'open')
      .maybeSingle();
    if (error) throw toLobbyError(error);
    return data ? rowToRoomInfo(data as RoomRow) : null;
  }

  async createRoom(room: NewRoom): Promise<RoomInfo> {
    await this.ensureSignedIn();
    const { data, error } = await this.client
      .from('rooms')
      .insert({
        code: room.code,
        host_peer: room.peerId,
        host_name: room.hostName,
        mode: room.mode,
        seed: room.seed,
        max_players: room.maxPlayers,
      })
      .select(COLUMNS)
      .single();
    if (error) throw toLobbyError(error);
    return rowToRoomInfo(data as RoomRow);
  }

  async heartbeat(roomId: string, playerCount: number): Promise<void> {
    const { error } = await this.client.rpc('room_heartbeat', { p_room: roomId, p_count: playerCount });
    if (error) throw toLobbyError(error);
  }

  async closeRoom(roomId: string): Promise<void> {
    const { error } = await this.client.from('rooms').delete().eq('id', roomId);
    if (error) throw toLobbyError(error);
  }
}

/** Loads supabase-js on demand so offline play does not pay for it. */
export async function createSupabaseLobby(url: string, anonKey: string): Promise<SupabaseLobby> {
  const { createClient } = await import('@supabase/supabase-js');
  return new SupabaseLobby(createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } }));
}
