import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import { encodeSnapshot, PROTOCOL_VERSION } from './codec';
import type { NetEndpoint } from './NetTransport';
import { SNAPSHOT_EVERY_TICKS, type ClientMessage, type HostMessage } from './protocol';

interface Peer {
  playerId: PlayerId;
  endpoint: NetEndpoint;
  /** Inputs that arrived but are not consumed yet, by sequence number. */
  inbox: Map<number, InputIntent>;
  /** False until the jitter buffer has filled; the pilot flies hands-off until then. */
  started: boolean;
  /** Highest client input sequence consumed by the host. */
  ack: number;
  lastIntent: InputIntent;
  /** One-shot actions (evade, EMP...) from inputs that arrived too late to be simulated. */
  carryEdges: Pick<InputIntent, 'evade' | 'rearMissile' | 'emp' | 'repair'>;
}

export interface HostOptions {
  snapshotEveryTicks?: number;
  /** Inputs buffered before a new client starts being simulated; absorbs network jitter (ticks). */
  jitterBufferTicks?: number;
}

/**
 * Authoritative side of a match. Owns the Simulation and consumes each client's latest input,
 * and streams snapshots + events back. Each tick uses the newest available client input, so
 * independent host and client clocks cannot make a pilot's input permanently fall behind.
 */
export class HostSession {
  private readonly peers = new Map<PlayerId, Peer>();
  private readonly localIntents = new Map<PlayerId, InputIntent>();
  private pendingEvents: SimEvent[] = [];
  private readonly snapshotEvery: number;
  private readonly jitterBuffer: number;

  constructor(readonly sim: Simulation, opts: HostOptions = {}) {
    this.snapshotEvery = opts.snapshotEveryTicks ?? SNAPSHOT_EVERY_TICKS;
    this.jitterBuffer = opts.jitterBufferTicks ?? 4;
  }

  /**
   * Registers a remote pilot. In production the lobby (Supabase) decides `playerId`, seed and mode
   * before the WebRTC link even exists; the welcome message just confirms it.
   */
  acceptPeer(playerId: PlayerId, name: string, endpoint: NetEndpoint): void {
    if (!this.sim.players.has(playerId)) this.sim.addPlayer(name, undefined, playerId);
    const peer: Peer = {
      playerId,
      endpoint,
      inbox: new Map(),
      started: false,
      ack: 0,
      lastIntent: createNeutralIntent(),
      carryEdges: { evade: false, rearMissile: false, emp: false, repair: false },
    };
    this.peers.set(playerId, peer);
    endpoint.onMessage((raw) => this.onClientMessage(peer, raw as ClientMessage));
    endpoint.onClose(() => this.dropPeer(playerId));
    endpoint.send({
      t: 'welcome',
      playerId,
      seed: this.sim.seed,
      mode: this.sim.mode.kind,
      protocol: PROTOCOL_VERSION,
    } satisfies HostMessage);
  }

  private dropPeer(playerId: PlayerId): void {
    this.peers.delete(playerId);
    this.sim.removePlayer(playerId);
  }

  setLocalIntent(playerId: PlayerId, intent: InputIntent): void {
    this.localIntents.set(playerId, intent);
  }

  private onClientMessage(peer: Peer, msg: ClientMessage): void {
    switch (msg.t) {
      case 'input':
        this.onInput(peer, msg.seq, msg.intent);
        break;
      case 'chooseBuff':
        this.sim.chooseBuff(peer.playerId, msg.buffId);
        break;
      case 'ping': {
        // One-way latency (capped) widens this pilot's evade window, because the dodge key press
        // reaches the host that much later than the pilot saw the warning.
        const pilot = this.sim.getPlayer(peer.playerId);
        if (pilot) pilot.lagCompensation = Math.min(0.15, Math.max(0, msg.rttMs / 2000));
        peer.endpoint.send({ t: 'pong', sentAt: msg.sentAt } satisfies HostMessage);
        break;
      }
    }
  }

  private onInput(peer: Peer, seq: number, intent: InputIntent): void {
    if (peer.started && seq <= peer.ack) {
      // Too late: that tick was already simulated with a held input. Keep its one-shot actions.
      peer.carryEdges.evade ||= intent.evade;
      peer.carryEdges.rearMissile ||= intent.rearMissile;
      peer.carryEdges.emp ||= intent.emp;
      peer.carryEdges.repair ||= intent.repair;
      return;
    }
    peer.inbox.set(seq, intent);
  }

  private nextIntent(peer: Peer): InputIntent {
    if (!peer.started) {
      if (peer.inbox.size <= this.jitterBuffer) return peer.lastIntent;
      peer.started = true;
    }
    const newestSeq = peer.inbox.size > 0 ? Math.max(...peer.inbox.keys()) : peer.ack;
    const base = newestSeq > peer.ack ? peer.inbox.get(newestSeq)! : peer.lastIntent;
    for (const [seq, intent] of peer.inbox) {
      if (seq > peer.ack && seq < newestSeq) {
        peer.carryEdges.evade ||= intent.evade;
        peer.carryEdges.rearMissile ||= intent.rearMissile;
        peer.carryEdges.emp ||= intent.emp;
        peer.carryEdges.repair ||= intent.repair;
      }
      if (seq <= newestSeq) peer.inbox.delete(seq);
    }
    if (newestSeq > peer.ack) peer.ack = newestSeq;

    const intent = {
      ...base,
      evade: base.evade || peer.carryEdges.evade,
      rearMissile: base.rearMissile || peer.carryEdges.rearMissile,
      emp: base.emp || peer.carryEdges.emp,
      repair: base.repair || peer.carryEdges.repair,
    };
    peer.carryEdges = { evade: false, rearMissile: false, emp: false, repair: false };
    peer.lastIntent = { ...intent, evade: false, rearMissile: false, emp: false, repair: false };
    return intent;
  }

  /** Runs one authoritative tick and, every Nth tick, broadcasts the new state. */
  tick(dt: number): SimEvent[] {
    const intents = new Map<PlayerId, InputIntent>(this.localIntents);

    for (const peer of this.peers.values()) {
      intents.set(peer.playerId, this.nextIntent(peer));
    }

    const events = this.sim.step(dt, intents);
    this.pendingEvents.push(...events);

    if (this.sim.tick % this.snapshotEvery === 0 && this.peers.size > 0) {
      const snap = encodeSnapshot(this.sim.getSnapshot());
      for (const peer of this.peers.values()) {
        peer.endpoint.send({
          t: 'snapshot',
          ack: peer.ack,
          snap,
          events: this.pendingEvents,
        } satisfies HostMessage);
      }
      this.pendingEvents = [];
    }
    return events;
  }
}
