import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME_MODES } from '../../sim/GameMode';
import { OnlineHostDriver } from '../OnlineHostDriver';
import { HostLobbyLink } from './HostLobbyLink';
import { InMemoryLobby } from './InMemoryLobby';
import { LobbyError, type NewRoom } from './LobbyService';
import { rowToRoomInfo, SupabaseLobby, type RoomRow } from './SupabaseLobby';

const room = (code: string, extra: Partial<NewRoom> = {}): NewRoom => ({
  code,
  peerId: 'fighter-' + code,
  hostName: 'Alice',
  mode: 'coop',
  seed: 1,
  maxPlayers: 4,
  ...extra,
});

afterEach(() => vi.useRealTimers());

describe('InMemoryLobby (same rules as the SQL migration)', () => {
  it('lists a new room to other users', async () => {
    const db = new InMemoryLobby('alice');
    await db.createRoom(room('ABCDE'));
    const list = await db.asUser('bob').listRooms();
    expect(list.map((r) => r.code)).toEqual(['ABCDE']);
    expect(await db.asUser('bob').findRoom('abcde')).not.toBeNull();
  });

  it('rejects a duplicate live code', async () => {
    const db = new InMemoryLobby('alice');
    await db.createRoom(room('ABCDE'));
    await expect(db.asUser('bob').createRoom(room('ABCDE'))).rejects.toMatchObject({ code: 'code_taken' });
  });

  it('hides a room whose host stopped sending heartbeats', async () => {
    let now = 1_000_000;
    const db = new InMemoryLobby('alice', () => now);
    const r = await db.createRoom(room('ABCDE'));
    now += 59_000;
    expect(await db.asUser('bob').listRooms()).toHaveLength(1);
    now += 2_000;
    expect(await db.asUser('bob').listRooms()).toHaveLength(0);
    await db.heartbeat(r.id, 2); // host comes back
    expect(await db.asUser('bob').listRooms()).toHaveLength(1);
  });

  it('one room per host, count capped at max players, only the host can close', async () => {
    const db = new InMemoryLobby('alice');
    const first = await db.createRoom(room('ABCDE'));
    const second = await db.createRoom(room('FGHJK'));
    expect((await db.asUser('bob').listRooms()).map((r) => r.code)).toEqual(['FGHJK']);
    await db.heartbeat(second.id, 99);
    expect((await db.asUser('bob').listRooms())[0].playerCount).toBe(4);
    await db.asUser('bob').closeRoom(second.id);
    expect(await db.asUser('bob').listRooms()).toHaveLength(1);
    await db.closeRoom(second.id);
    expect(await db.asUser('bob').listRooms()).toHaveLength(0);
    void first;
  });
});

describe('HostLobbyLink', () => {
  it('sends heartbeats on a timer and pushes player count changes immediately', async () => {
    vi.useFakeTimers();
    const db = new InMemoryLobby('alice');
    const link = new HostLobbyLink(db, { heartbeatMs: 15_000, onProblem: () => {} });
    await link.open(room('ABCDE'));
    expect(db.heartbeats).toBe(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(db.heartbeats).toBe(1);
    link.setPlayerCount(3);
    await vi.advanceTimersByTimeAsync(1);
    expect((await db.asUser('bob').listRooms())[0].playerCount).toBe(3);
    await link.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(db.heartbeats).toBe(2); // none after close
    expect(await db.asUser('bob').listRooms()).toHaveLength(0);
  });

  it('warns once after repeated heartbeat failures but keeps going', async () => {
    vi.useFakeTimers();
    const db = new InMemoryLobby('alice');
    const problems: string[] = [];
    const link = new HostLobbyLink(db, { heartbeatMs: 1000, onProblem: (m) => problems.push(m) });
    await link.open(room('ABCDE'));
    db.failAll = new LobbyError('offline', 'down');
    await vi.advanceTimersByTimeAsync(6000);
    expect(problems).toHaveLength(1);
    db.failAll = null;
    await vi.advanceTimersByTimeAsync(2000);
    await link.close();
  });
});

describe('SupabaseLobby (query shape, against a fake client)', () => {
  interface Call { table?: string; op: string; args: unknown[] }

  function fakeClient(script: { data?: unknown; error?: { code?: string; message: string } | null; session?: boolean }) {
    const calls: Call[] = [];
    const result = { data: script.data ?? null, error: script.error ?? null };
    const builder: Record<string, unknown> = {};
    for (const op of ['select', 'eq', 'order', 'limit', 'insert', 'delete']) {
      builder[op] = (...args: unknown[]) => (calls.push({ op, args }), builder);
    }
    builder.maybeSingle = () => (calls.push({ op: 'maybeSingle', args: [] }), Promise.resolve(result));
    builder.single = () => (calls.push({ op: 'single', args: [] }), Promise.resolve(result));
    builder.then = (resolve: (v: unknown) => unknown) => resolve(result);
    const client = {
      auth: {
        getSession: async () => ({ data: { session: script.session === false ? null : { user: { id: 'u1' } } } }),
        signInAnonymously: async () => ({ data: { user: { id: 'anon-1' } }, error: null }),
      },
      from: (table: string) => (calls.push({ table, op: 'from', args: [table] }), builder),
      rpc: async (fn: string, args: unknown) => (calls.push({ op: 'rpc', args: [fn, args] }), result),
    };
    return { client: client as never, calls };
  }

  const row: RoomRow = {
    id: 'r1', code: 'ABCDE', host_name: 'Alice', mode: 'pvp', seed: 7, max_players: 4, player_count: 2, created_at: '2026-12-05T00:00:00Z',
  };

  it('maps rows to RoomInfo', () => {
    expect(rowToRoomInfo(row)).toMatchObject({ code: 'ABCDE', hostName: 'Alice', mode: 'pvp', playerCount: 2, maxPlayers: 4 });
    expect(rowToRoomInfo({ ...row, mode: 'weird' }).mode).toBe('coop');
  });

  it('lists only open rooms, newest first, limited', async () => {
    const { client, calls } = fakeClient({ data: [row] });
    const rooms = await new SupabaseLobby(client).listRooms();
    expect(rooms).toHaveLength(1);
    const ops = calls.map((c) => c.op);
    expect(ops).toEqual(expect.arrayContaining(['from', 'select', 'eq', 'order', 'limit']));
    expect(calls.find((c) => c.op === 'eq')!.args).toEqual(['status', 'open']);
  });

  it('finds a room by upper-cased code', async () => {
    const { client, calls } = fakeClient({ data: row });
    await new SupabaseLobby(client).findRoom(' abcde ');
    expect(calls.filter((c) => c.op === 'eq').map((c) => c.args)).toContainEqual(['code', 'ABCDE']);
  });

  it('creates a room with the right columns and maps a unique violation to code_taken', async () => {
    const ok = fakeClient({ data: row });
    await new SupabaseLobby(ok.client).createRoom(room('ABCDE'));
    expect(ok.calls.find((c) => c.op === 'insert')!.args[0]).toEqual({
      code: 'ABCDE', host_peer: 'fighter-ABCDE', host_name: 'Alice', mode: 'coop', seed: 1, max_players: 4,
    });
    const dup = fakeClient({ error: { code: '23505', message: 'duplicate key' } });
    await expect(new SupabaseLobby(dup.client).createRoom(room('ABCDE'))).rejects.toMatchObject({ code: 'code_taken' });
  });

  it('heartbeat uses the server-side rpc', async () => {
    const { client, calls } = fakeClient({});
    await new SupabaseLobby(client).heartbeat('r1', 3);
    expect(calls.find((c) => c.op === 'rpc')!.args).toEqual(['room_heartbeat', { p_room: 'r1', p_count: 3 }]);
  });

  it('signs in anonymously when there is no session, and explains when that is disabled', async () => {
    const a = fakeClient({ session: false });
    expect(await new SupabaseLobby(a.client).ensureSignedIn()).toBe('anon-1');
    const bad = fakeClient({ session: false });
    (bad.client as unknown as { auth: { signInAnonymously: () => Promise<unknown> } }).auth.signInAnonymously = async () => ({
      data: { user: null },
      error: { message: 'Anonymous sign-ins are disabled' },
    });
    await expect(new SupabaseLobby(bad.client).ensureSignedIn()).rejects.toMatchObject({ code: 'auth_disabled' });
  });
});

describe('OnlineHostDriver with a lobby', () => {
  const FLAT = { getGroundHeightAt: () => 0 };
  const makeHost = (lobby: InMemoryLobby, overrides: Partial<ConstructorParameters<typeof OnlineHostDriver>[0]> = {}) => {
    const events: { ready: string[]; errors: string[] } = { ready: [], errors: [] };
    // A peer factory that opens instantly and accepts any id.
    const factory = ((id: string | undefined) => {
      const listeners = new Map<string, ((a?: unknown) => void)[]>();
      const peer = {
        id: id ?? 'x',
        on: (e: string, cb: (a?: unknown) => void) => (listeners.set(e, [...(listeners.get(e) ?? []), cb]), peer),
        connect: () => { throw new Error('unused'); },
        destroy: () => {},
      };
      setTimeout(() => listeners.get('open')?.forEach((cb) => cb()), 0);
      return peer;
    }) as never;
    const host = new OnlineHostDriver({
      seed: 5,
      mode: GAME_MODES.coop,
      terrain: FLAT,
      name: 'Alice',
      iceServers: [],
      peerFactory: factory,
      lobby,
      lobbyHeartbeatMs: 10_000,
      onRoomReady: (c) => events.ready.push(c),
      onError: (m) => events.errors.push(m),
      ...overrides,
    });
    return { host, events };
  };
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

  it('lists the room under the same code the peers use, and delists it on dispose', async () => {
    const lobby = new InMemoryLobby('alice');
    const { host, events } = makeHost(lobby);
    await settle();
    expect(events.ready).toHaveLength(1);
    const listed = await lobby.asUser('bob').listRooms();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ code: events.ready[0], hostName: 'Alice', mode: 'coop', maxPlayers: 4, seed: 5 });
    host.dispose();
    await settle();
    expect(await lobby.asUser('bob').listRooms()).toHaveLength(0);
  });

  it('picks another code when the lobby says it is taken', async () => {
    const lobby = new InMemoryLobby('alice');
    lobby.failNextCreateWith = new LobbyError('code_taken', 'taken');
    const { host, events } = makeHost(lobby);
    await settle();
    expect(events.errors).toEqual([]);
    expect(events.ready).toHaveLength(1);
    expect(await lobby.asUser('bob').listRooms()).toHaveLength(1);
    host.dispose();
  });

  it('keeps the match joinable by code when the lobby is down', async () => {
    const lobby = new InMemoryLobby('alice');
    lobby.failAll = new LobbyError('offline', 'Cannot reach the lobby server.');
    const { host, events } = makeHost(lobby);
    await settle();
    expect(events.ready).toHaveLength(1);
    expect(events.errors.join(' ')).toMatch(/Lobby unavailable/);
    host.dispose();
  });
});
