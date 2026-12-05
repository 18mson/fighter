import { describe, expect, it } from 'vitest';
import { GAME_MODES } from '../sim/GameMode';
import { createNeutralIntent } from '../sim/InputIntent';
import { buildIceServers } from './iceConfig';
import { assertCompatible, OnlineClientDriver } from './OnlineClientDriver';
import { OnlineHostDriver } from './OnlineHostDriver';
import { PeerEndpoint, type DataConnectionLike } from './PeerEndpoint';
import { InMemoryLobby } from './lobby/InMemoryLobby';
import { createHostRoom, joinRoom, type IncomingConnection, type PeerFactory, type PeerLike } from './PeerRoom';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

type Listener = (arg?: unknown) => void;
class Emitter {
  private listeners = new Map<string, Listener[]>();
  on(event: string, cb: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    return this;
  }
  emit(event: string, arg?: unknown): void {
    for (const cb of this.listeners.get(event) ?? []) cb(arg);
  }
}

class FakeConn extends Emitter implements IncomingConnection {
  open = false;
  other!: FakeConn;
  metadata?: unknown;
  send(data: unknown): void {
    setTimeout(() => this.other.open && this.other.emit('data', data), 0);
  }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.other.open = false;
    setTimeout(() => {
      this.emit('close');
      this.other.emit('close');
    }, 0);
  }
}

class FakeHub {
  peers = new Map<string, FakePeer>();
  factory: PeerFactory = (id) => new FakePeer(this, id) as unknown as PeerLike;
}

class FakePeer extends Emitter {
  id: string;
  constructor(private readonly hub: FakeHub, id?: string) {
    super();
    this.id = id ?? 'anon-' + Math.random().toString(36).slice(2);
    setTimeout(() => {
      if (hub.peers.has(this.id)) this.emit('error', Object.assign(new Error('taken'), { type: 'unavailable-id' }));
      else {
        hub.peers.set(this.id, this);
        this.emit('open');
      }
    }, 0);
  }
  connect(target: string, opts?: { metadata?: unknown }): FakeConn {
    const mine = new FakeConn();
    const theirs = new FakeConn();
    mine.other = theirs;
    theirs.other = mine;
    mine.metadata = opts?.metadata;
    theirs.metadata = opts?.metadata;
    setTimeout(() => {
      const t = this.hub.peers.get(target);
      if (!t) {
        this.emit('error', Object.assign(new Error('no such peer'), { type: 'peer-unavailable' }));
        return;
      }
      mine.open = theirs.open = true;
      t.emit('connection', theirs);
      mine.emit('open');
      theirs.emit('open');
    }, 0);
    return mine;
  }
  destroy(): void {
    this.hub.peers.delete(this.id);
  }
}

function fakeConnPair(): { a: FakeConn; b: FakeConn } {
  const a = new FakeConn();
  const b = new FakeConn();
  a.other = b;
  b.other = a;
  return { a, b };
}

describe('PeerEndpoint', () => {
  it('keeps messages that arrive before a handler is attached', async () => {
    const { a, b } = fakeConnPair();
    a.open = b.open = true;
    const ea = new PeerEndpoint(a as DataConnectionLike);
    const eb = new PeerEndpoint(b as DataConnectionLike);
    ea.send({ n: 1 });
    ea.send({ n: 2 });
    await tick();
    const got: unknown[] = [];
    eb.onMessage((m) => got.push(m));
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('queues sends until the channel opens, then flushes in order', async () => {
    const { a, b } = fakeConnPair();
    const ea = new PeerEndpoint(a as DataConnectionLike);
    const eb = new PeerEndpoint(b as DataConnectionLike);
    const got: unknown[] = [];
    eb.onMessage((m) => got.push(m));
    ea.send({ n: 1 });
    ea.send({ n: 2 });
    a.open = b.open = true;
    a.emit('open');
    await tick();
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it('ignores malformed and non-string data, and reports close once', () => {
    const { a, b } = fakeConnPair();
    a.open = b.open = true;
    const ea = new PeerEndpoint(a as DataConnectionLike);
    const got: unknown[] = [];
    ea.onMessage((m) => got.push(m));
    a.emit('data', '{not json');
    a.emit('data', 42);
    a.emit('data', '{"ok":true}');
    expect(got).toEqual([{ ok: true }]);
    let closes = 0;
    ea.onClose(() => closes++);
    a.emit('close');
    a.emit('close');
    expect(closes).toBe(1);
    expect(ea.isOpen()).toBe(false);
  });
});

describe('Rooms', () => {
  it('retries when a room code is already taken', async () => {
    const hub = new FakeHub();
    const base = hub.factory;
    let attempts = 0;
    // The first two codes the host tries are already in use by someone else.
    const factory: PeerFactory = (id, o) => {
      attempts++;
      if (attempts <= 2 && id) hub.peers.set(id, new FakePeer(hub, 'occupied-' + attempts));
      return base(id, o);
    };
    const room = await createHostRoom({ iceServers: [], peerFactory: factory }, { onClient: () => {}, onError: () => {} });
    expect(room.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(attempts).toBe(3);
  });

  it('joining an unknown code fails with a clear message', async () => {
    const hub = new FakeHub();
    await expect(joinRoom({ code: 'NOPE1', name: 'x', iceServers: [], peerFactory: hub.factory })).rejects.toThrow(/Room not found/);
  });

  it('times out if the host never answers', async () => {
    const hub = new FakeHub();
    const silent = hub.factory('fighter-SILNT', {}) as unknown as FakePeer;
    silent.on('connection', () => {});
    await tick();
    await expect(
      joinRoom({ code: 'SILNT', name: 'x', iceServers: [], peerFactory: hub.factory, timeoutMs: 50 })
    ).rejects.toThrow(/timed out/);
  });
});

describe('Online host + client over (fake) PeerJS', () => {
  async function startHost(mode = GAME_MODES.coop) {
    const hub = new FakeHub();
    let code = '';
    const host = new OnlineHostDriver({
      seed: 33,
      mode,
      terrain: FLAT,
      name: 'Host',
      iceServers: [],
      peerFactory: hub.factory,
      onRoomReady: (c) => (code = c),
      onError: (m) => {
        throw new Error(m);
      },
    });
    for (let i = 0; i < 20 && !code; i++) await tick();
    expect(code).not.toBe('');
    return { hub, host, code };
  }

  async function join(hub: FakeHub, code: string, name: string, onDisconnect = (_r: string) => {}) {
    const joined = await joinRoom({ code, name, iceServers: [], peerFactory: hub.factory });
    return new OnlineClientDriver(joined, { name, terrain: FLAT, onDisconnect });
  }

  it('full handshake: client gets seed/mode/player id, then snapshots and the host pilot', async () => {
    const { hub, host, code } = await startHost();
    const client = await join(hub, code, 'Wingman');
    expect(client.localPlayerId).toBe(2);
    for (let i = 0; i < 150; i++) {
      host.step(DT, { ...createNeutralIntent(), yaw: 0.3 });
      client.step(DT, createNeutralIntent());
      await tick();
    }
    expect(client.sim.getPlayer(1)).toBeDefined();
    expect(host.sim.players.size).toBe(2);
    expect(client.netStatus()).toMatch(/CLIENT rtt/);
    expect(host.netStatus()).toMatch(/1 client/);
  });

  it('rejects joiners once the match is full', async () => {
    const { hub, host, code } = await startHost(GAME_MODES.coop); // max 4 players
    for (const n of ['b', 'c', 'd']) await join(hub, code, n);
    expect(host.sim.players.size).toBe(4);
    await expect(join(hub, code, 'e')).rejects.toThrow(/full/i);
  });

  it('tells the client when the host goes away', async () => {
    const { hub, host, code } = await startHost();
    let reason = '';
    await join(hub, code, 'Wingman', (r) => (reason = r));
    host.dispose();
    for (let i = 0; i < 5; i++) await tick();
    expect(reason).toMatch(/host left/i);
  });

  it('removes a client from the match when it disconnects', async () => {
    const { hub, host, code } = await startHost();
    const c = await join(hub, code, 'Wingman');
    expect(host.sim.players.size).toBe(2);
    c.dispose();
    for (let i = 0; i < 5; i++) await tick();
    expect(host.sim.players.size).toBe(1);
  });

  it('refuses a host speaking another protocol version', () => {
    expect(() => assertCompatible({ t: 'welcome', playerId: 2, seed: 1, mode: 'coop', protocol: 999 })).toThrow(/Version mismatch/);
  });
});

describe('ICE servers', () => {
  it('defaults to public STUN only', () => {
    const s = buildIceServers({});
    expect(s).toHaveLength(1);
  });
  it('adds a TURN relay from env', () => {
    const s = buildIceServers({ VITE_TURN_URL: 'turn:t.example.com:3478', VITE_TURN_USERNAME: 'u', VITE_TURN_CREDENTIAL: 'c' });
    expect(s).toHaveLength(2);
    expect(s[1]).toMatchObject({ urls: 'turn:t.example.com:3478', username: 'u', credential: 'c' });
  });
});

describe('Lobby listing follows who is in the match', () => {
  it('shows 2/4 after a client joins and 1/4 after it leaves; joining works from the listed code', async () => {
    const hub = new FakeHub();
    const lobby = new InMemoryLobby('host-user');
    let code = '';
    const host = new OnlineHostDriver({
      seed: 9, mode: GAME_MODES.coop, terrain: FLAT, name: 'Host', iceServers: [], peerFactory: hub.factory,
      lobby, lobbyHeartbeatMs: 60_000,
      onRoomReady: (c) => (code = c), onError: (m) => { throw new Error(m); },
    });
    for (let i = 0; i < 20 && !code; i++) await tick();

    const bob = lobby.asUser('bob');
    const [listed] = await bob.listRooms();
    expect(listed.code).toBe(code);
    expect(listed.playerCount).toBe(1);

    const joined = await joinRoom({ code: listed.code, name: 'Wingman', iceServers: [], peerFactory: hub.factory });
    const client = new OnlineClientDriver(joined, { name: 'Wingman', terrain: FLAT, onDisconnect: () => {} });
    for (let i = 0; i < 5; i++) await tick();
    expect((await bob.listRooms())[0].playerCount).toBe(2);

    client.dispose();
    for (let i = 0; i < 5; i++) await tick();
    expect((await bob.listRooms())[0].playerCount).toBe(1);
    host.dispose();
  });
});
