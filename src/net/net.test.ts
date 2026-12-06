import { describe, expect, it } from 'vitest';
import { GAME_MODES, type GameMode } from '../sim/GameMode';
import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { Simulation } from '../sim/Simulation';
import type { SimEvent } from '../sim/SimEvents';
import { ClientSession } from './ClientSession';
import { applySnapshotDelta, decodeSnapshot, encodeSnapshot, encodeSnapshotDelta } from './codec';
import { HostSession, sanitizeInputIntent } from './HostSession';
import { encodeWire } from './wire';
import { LoopbackNetwork, PERFECT_LINK, type LinkConditions } from './LoopbackNetwork';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

describe('Host input validation', () => {
  it('clamps axes and rejects malformed button values', () => {
    expect(sanitizeInputIntent({ yaw: 8, pitch: -4, boost: 1, fireCannon: true })).toEqual({
      ...createNeutralIntent(), yaw: 1, pitch: -1, fireCannon: true,
    });
  });

  it('limits each peer to eight input messages per host tick', () => {
    const net = new LoopbackNetwork(2);
    const link = net.createLink(PERFECT_LINK);
    const sim = new Simulation({ seed: 2, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Host', undefined, 1);
    const host = new HostSession(sim, { snapshotEveryTicks: 1, jitterBufferTicks: 0 });
    host.acceptPeer(2, 'Wingman', link.a);
    let ack = 0;
    link.b.onMessage((raw) => {
      const msg = raw as { t: string; ack?: number };
      if (msg.t === 'snapshot') ack = msg.ack ?? ack;
    });
    for (let seq = 1; seq <= 9; seq++) {
      link.b.send({ t: 'input', seq, intent: { ...createNeutralIntent(), yaw: seq === 9 ? -1 : 1 } });
    }
    net.advance(0);
    host.tick(DT);
    net.advance(0);

    expect(ack).toBe(8);
  });
});

function weave(tick: number, phase: number): InputIntent {
  const i = createNeutralIntent();
  i.yaw = Math.sin((tick + phase) / 40);
  i.pitch = Math.cos((tick + phase) / 90) * 0.25;
  i.boost = tick % 240 > 200;
  return i;
}

interface Rig {
  net: LoopbackNetwork;
  host: HostSession;
  clients: ClientSession[];
  links: ReturnType<LoopbackNetwork['createLink']>[];
  clientEvents: SimEvent[][];
  tick(n: number, clientIntent?: (clientIdx: number, t: number) => InputIntent, hostIntent?: InputIntent): void;
}

function makeRig(cond: LinkConditions, nClients = 1, mode: GameMode = GAME_MODES.coop, enemies: number | 'auto' = 0): Rig {
  const net = new LoopbackNetwork(7);
  const sim = new Simulation({ seed: 11, mode, terrain: FLAT, enemyCount: enemies === 'auto' ? undefined : enemies });
  const host = new HostSession(sim);
  sim.addPlayer('Host', undefined, 1);
  const clients: ClientSession[] = [];
  const links: Rig['links'] = [];
  for (let i = 0; i < nClients; i++) {
    const link = net.createLink(cond);
    host.acceptPeer(2 + i, `C${i}`, link.a);
    clients.push(
      new ClientSession({
        playerId: 2 + i,
        name: `C${i}`,
        seed: 11,
        mode,
        terrain: FLAT,
        endpoint: link.b,
        now: () => net.now / 1000,
        enemyCount: enemies === 'auto' ? 0 : enemies,
      })
    );
    links.push(link);
  }
  const clientEvents: SimEvent[][] = clients.map(() => []);
  let t = 0;
  return {
    net,
    host,
    clients,
    links,
    clientEvents,
    tick(n, clientIntent = (i, tt) => weave(tt, i * 50), hostIntent = createNeutralIntent()) {
      for (let k = 0; k < n; k++, t++) {
        net.advance(1000 * DT);
        host.setLocalIntent(1, hostIntent);
        clients.forEach((c, i) => clientEvents[i].push(...c.step(DT, clientIntent(i, t))));
        host.tick(DT);
      }
    },
  };
}

describe('LoopbackNetwork', () => {
  it('delivers after the configured latency and keeps order with jitter', () => {
    const net = new LoopbackNetwork(3);
    const link = net.createLink({ latencyMs: 100, jitterMs: 40, loss: 0, reliable: true });
    const got: number[] = [];
    link.b.onMessage((m) => got.push((m as { n: number }).n));
    for (let n = 0; n < 50; n++) {
      link.a.send({ n });
      net.advance(5);
    }
    expect(got.length).toBeLessThan(50); // latency means not everything has arrived yet
    net.advance(500);
    expect(got).toEqual([...Array(50).keys()]);
  });

  it('is not delivered before its latency has elapsed', () => {
    const net = new LoopbackNetwork(1);
    const link = net.createLink({ latencyMs: 100, jitterMs: 0, loss: 0, reliable: true });
    let received = 0;
    link.b.onMessage(() => received++);
    link.a.send({});
    net.advance(99);
    expect(received).toBe(0);
    net.advance(1);
    expect(received).toBe(1);
  });

  it('reliable links only delay lost packets; unreliable links drop them', () => {
    const run = (reliable: boolean) => {
      const net = new LoopbackNetwork(5);
      const link = net.createLink({ latencyMs: 20, jitterMs: 0, loss: 0.3, reliable });
      let n = 0;
      link.b.onMessage(() => n++);
      for (let i = 0; i < 400; i++) link.a.send({ i });
      net.advance(2000);
      return n;
    };
    expect(run(true)).toBe(400);
    const unreliable = run(false);
    expect(unreliable).toBeLessThan(340);
    expect(unreliable).toBeGreaterThan(220);
  });
});

describe('Host + client over a simulated network', () => {
  it('sends deltas between periodic full snapshots', () => {
    const net = new LoopbackNetwork(1);
    const link = net.createLink(PERFECT_LINK);
    const sim = new Simulation({ seed: 5, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Host', undefined, 1);
    const host = new HostSession(sim);
    host.acceptPeer(2, 'Wingman', link.a);
    const received: string[] = [];
    link.b.onMessage((raw) => {
      const message = raw as { t: string };
      received.push(message.t);
    });
    for (let i = 0; i < 6; i++) {
      net.advance(1000 * DT);
      host.tick(DT);
      net.advance(0);
    }
    expect(received).toContain('snapshot');
    expect(received).toContain('delta');
    host.dispose();
  });

  it('client receives the host pilot through snapshots', () => {
    const rig = makeRig({ latencyMs: 60, jitterMs: 10, loss: 0, reliable: true });
    rig.tick(120, undefined, { ...createNeutralIntent(), yaw: 0.5 });
    const replicaHost = rig.clients[0].sim.getPlayer(1);
    expect(replicaHost).toBeDefined();
    const truth = rig.host.sim.getPlayer(1)!;
    const d = Math.hypot(
      replicaHost!.state.position.x - truth.state.position.x,
      replicaHost!.state.position.y - truth.state.position.y
    );
    // The replica shows the past (latency + interpolation delay), so allow ~0.35 s of travel.
    expect(d).toBeLessThan(truth.state.speed * 0.35);
    expect(d).toBeGreaterThan(0);
  });

  it('prediction matches authority on a clean link (only wire rounding remains, no rubber-banding)', () => {
    const rig = makeRig(PERFECT_LINK);
    rig.tick(40);
    rig.clients[0].stats.maxCorrection = 0;
    rig.tick(600);
    expect(rig.clients[0].stats.snapshotsReceived).toBeGreaterThan(100);
    // The wire rounds to 3 decimals, which leaves about 0.15 units of drift: far below one pixel.
    expect(rig.clients[0].stats.maxCorrection).toBeLessThan(0.5);
  });

  it('on a bad link (120 ms, jitter 40, 5% loss) corrections stay small', () => {
    const rig = makeRig({ latencyMs: 120, jitterMs: 40, loss: 0.05, reliable: true });
    rig.tick(60);
    rig.clients[0].stats.maxCorrection = 0;
    rig.tick(900);
    console.log(`[net] bad link max correction: ${rig.clients[0].stats.maxCorrection.toFixed(1)} units`);
    expect(rig.clients[0].stats.maxCorrection).toBeLessThan(40);
    expect(rig.clients[0].stats.rttMs).toBeGreaterThan(150);
  });

  it('keeps prediction stable at 80-150 ms round-trip latency', () => {
    const rig = makeRig({ latencyMs: 50, jitterMs: 10, loss: 0, reliable: true });
    rig.tick(60);
    rig.clients[0].stats.maxCorrection = 0;
    rig.tick(900);
    expect(rig.clients[0].stats.rttMs).toBeGreaterThanOrEqual(80);
    expect(rig.clients[0].stats.rttMs).toBeLessThanOrEqual(150);
    expect(rig.clients[0].stats.maxCorrection).toBeLessThan(40);
  });

  it('host events (e.g. cannon fire) reach the client', () => {
    const rig = makeRig({ latencyMs: 50, jitterMs: 0, loss: 0, reliable: true });
    rig.tick(90, undefined, { ...createNeutralIntent(), fireCannon: true });
    expect(rig.clientEvents[0].some((e) => e.type === 'cannonFired' && e.ownerId === 1)).toBe(true);
  });

  it('PvP: client A shoots client B through the host and B sees the damage', () => {
    const rig = makeRig({ latencyMs: 60, jitterMs: 10, loss: 0, reliable: true }, 2, GAME_MODES.pvp);
    const [a, b] = [rig.host.sim.getPlayer(2)!, rig.host.sim.getPlayer(3)!];
    for (const [p, y] of [[a, 0], [b, 300]] as const) {
      p.state.position = { x: 0, y, z: 150 };
      p.state.yaw = 0;
      p.state.pitch = 0;
      p.state.velocity = { x: 0, y: p.state.speed, z: 0 };
    }
    const fire = (i: number): InputIntent => ({ ...createNeutralIntent(), fireCannon: i === 0 });
    rig.tick(150, (i) => fire(i));
    expect(rig.host.sim.getPlayer(3)!.state.health).toBeLessThan(100);
    const bOnB = rig.clients[1].sim.getPlayer(3)!;
    expect(bOnB.state.health).toBeLessThan(100);
    expect(rig.clientEvents[1].some((e) => e.type === 'playerHit' && e.playerId === 3)).toBe(true);
  });

  it('disconnecting removes the pilot from the match', () => {
    const rig = makeRig(PERFECT_LINK, 2);
    rig.tick(10);
    expect(rig.host.sim.players.size).toBe(3);
    rig.links[0].a.close();
    expect(rig.host.sim.players.size).toBe(2);
  });

  it('snapshot traffic stays reasonable (reports bytes/second per client)', () => {
    const rig = makeRig({ latencyMs: 40, jitterMs: 5, loss: 0, reliable: true }, 2, GAME_MODES.coop, 5);
    rig.tick(600);
    const bytesPerSec = rig.links[0].a.stats.bytesSent / 10;
    console.log(`[net] host -> client: ${(bytesPerSec / 1024).toFixed(1)} KB/s (2 clients, 5 enemies)`);
    expect(bytesPerSec).toBeLessThan(25 * 1024);
  });
});

describe('Snapshot codec (phase 3.1)', () => {
  function busySim(): Simulation {
    const sim = new Simulation({ seed: 21, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 5 });
    sim.addPlayer('A', undefined, 1);
    sim.addPlayer('B', undefined, 2);
    for (let t = 0; t < 900; t++) {
      const a = createNeutralIntent();
      a.fireCannon = t % 40 < 20;
      a.yaw = Math.sin(t / 50);
      a.rearMissile = t % 300 === 299;
      sim.step(DT, new Map([[1, a], [2, weave(t, 30)]]));
    }
    return sim;
  }

  it('is lossless: decode(encode(s)) deep-equals s', () => {
    const sim = busySim();
    const snap = sim.getSnapshot();
    expect(snap.missiles.length + snap.projectiles.length).toBeGreaterThan(0); // test is meaningful
    expect(decodeSnapshot(encodeSnapshot(snap))).toEqual(snap);
  });

  it('survives the wire (rounded to 3 decimals) and a client can apply it', () => {
    const sim = busySim();
    const wire = JSON.parse(encodeWire(encodeSnapshot(sim.getSnapshot())));
    const replica = new Simulation({ seed: 21, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 5 });
    replica.applySnapshot(decodeSnapshot(wire));
    const a = sim.getPlayer(1)!.state.position;
    const b = replica.getPlayer(1)!.state.position;
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.001);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.001);
  });

  it('preserves PvP deaths, respawn protection, and match results on the wire', () => {
    const sim = new Simulation({ seed: 8, mode: GAME_MODES.pvp, terrain: FLAT, enemyCount: 0 });
    const p = sim.addPlayer('Pilot');
    p.deaths = 2;
    p.respawnTimer = 1.25;
    p.invulnerabilityTimer = 0.75;
    sim.matchElapsed = 12;
    sim.matchResult = { winnerIds: [p.id], winnerTeam: null, reason: 'killLimit' };
    expect(decodeSnapshot(encodeSnapshot(sim.getSnapshot()))).toEqual(sim.getSnapshot());
  });

  it('is much smaller than the old object-shaped JSON', () => {
    const snap = busySim().getSnapshot();
    const oldSize = JSON.stringify(snap).length;
    const newSize = encodeWire(encodeSnapshot(snap)).length;
    console.log(`[net] snapshot bytes: old ${oldSize} -> new ${newSize} (${((newSize / oldSize) * 100).toFixed(0)}%)`);
    expect(newSize).toBeLessThan(oldSize * 0.5);
  });

  it('reconstructs delta snapshots from their previous full state', () => {
    const sim = new Simulation({ seed: 14, mode: GAME_MODES.coop, terrain: FLAT, enemyCount: 0 });
    sim.addPlayer('Pilot');
    const previous = encodeSnapshot(sim.getSnapshot());
    sim.step(DT, new Map());
    const current = encodeSnapshot(sim.getSnapshot());
    const delta = encodeSnapshotDelta(previous, current);
    expect(decodeSnapshot(applySnapshotDelta(previous, delta))).toEqual(decodeSnapshot(current));
  });

  it('rejects a snapshot from an incompatible protocol version', () => {
    const c = encodeSnapshot(busySim().getSnapshot());
    expect(() => decodeSnapshot({ ...c, v: 999 })).toThrow(/version/i);
  });
});

describe('Host-computed incoming status and lag compensation (phase 3.2)', () => {
  it('a client shows the incoming-missile status the host computed', () => {
    const rig = makeRig({ latencyMs: 40, jitterMs: 0, loss: 0, reliable: true }, 1, GAME_MODES.coop, 5);
    let seen = false;
    for (let i = 0; i < 1800 && !seen; i++) {
      rig.tick(1);
      const hostP = rig.host.sim.getPlayer(2)!;
      const clientP = rig.clients[0].sim.getPlayer(2)!;
      if (hostP.incoming.count > 0 && clientP.incoming.count > 0) seen = true;
    }
    expect(seen).toBe(true);
  });

  it('the host widens a pilot\'s evade window by their measured one-way latency (capped)', () => {
    const rig = makeRig({ latencyMs: 100, jitterMs: 0, loss: 0, reliable: true });
    rig.tick(240); // a few pings (1 per second) so rtt is measured
    const lag = rig.host.sim.getPlayer(2)!.lagCompensation;
    expect(lag).toBeGreaterThan(0.05);
    expect(lag).toBeLessThanOrEqual(0.15);
  });
});

describe('Late join and enemy scaling over the network (phase 5)', () => {
  it('a pilot who joins 10 s into the match spawns beside the host and sees the same enemies', () => {
    const rig = makeRig({ latencyMs: 50, jitterMs: 10, loss: 0, reliable: true }, 1, GAME_MODES.coop, 'auto');
    rig.tick(600);

    const link = rig.net.createLink({ latencyMs: 50, jitterMs: 10, loss: 0, reliable: true });
    rig.host.acceptPeer(3, 'Late', link.a);
    // Measured at the moment of joining (afterwards the pilots fly their own courses).
    const spawn = rig.host.sim.getPlayer(3)!.state.position;
    const leader = rig.host.sim.getPlayer(1)!.state.position;
    expect(Math.hypot(spawn.x - leader.x, spawn.y - leader.y)).toBeLessThan(160);
    const late = new ClientSession({
      playerId: 3, name: 'Late', seed: 11, mode: GAME_MODES.coop, terrain: FLAT, endpoint: link.b,
      now: () => rig.net.now / 1000,
    });
    rig.clients.push(late);
    rig.clientEvents.push([]);
    rig.tick(180);

    expect(late.sim.players.size).toBe(3);
    expect(late.sim.getPlayer(1)).toBeDefined();
    // Three pilots means 9 enemies, and the late joiner sees exactly the host's enemies.
    const hostEnemies = rig.host.sim.enemies.getEnemies();
    expect(hostEnemies.length).toBe(9);
    expect(late.sim.enemies.getEnemies().length).toBe(9);
  });
});
